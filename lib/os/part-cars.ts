// Which cars a filter goes on, edited from Stock. A car's spec row holds its main filter per kind (oil, cabin, engine air),
// which is the one jobs use. Other filters that also fit the car (another brand's number) are kept in app_secrets as
// carfilter:SPECID:COL = {parts: [...]}, so adding one never replaces the main filter.
import { sbGet, sbInsert, sbDelete, sbPatch, sbPatchRows, enc } from "@/lib/os/db";
import { loadLinks, sameParts } from "@/lib/os/part-alias";
import type { FitRow } from "@/lib/os/filter-guess";

export type CarCol = "oil_filter_part" | "cabin_filter_part" | "air_filter_part";
export const carColFor = (category: string | null | undefined): CarCol | null =>
  category === "oil_filter" ? "oil_filter_part" : category === "cabin_filter" ? "cabin_filter_part" : category === "engine_filter" ? "air_filter_part" : null;
const COLS_OK: CarCol[] = ["oil_filter_part", "cabin_filter_part", "air_filter_part"];

export type CarSpec = { id: string; year_from: number | null; year_to: number | null; make: string | null; model: string | null; engine: string | null;
  oil_filter_part: string | null; cabin_filter_part: string | null; air_filter_part: string | null };
const COLS = "id,year_from,year_to,make,model,engine,oil_filter_part,cabin_filter_part,air_filter_part";

export function carLabel(s: CarSpec) {
  const yrs = s.year_from == null ? "" : s.year_to && s.year_to !== s.year_from ? `${s.year_from}-${s.year_to} ` : `${s.year_from} `;
  return `${yrs}${s.make ?? ""} ${s.model ?? ""}${s.engine ? ` (${s.engine})` : ""}`.trim();
}

const norm = (x: string | null | undefined) => (x ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const inGroup = (pn: string | null | undefined, group: string[]) => !!pn && group.includes(norm(pn));
const KEY_PREFIX = "carfilter:";

type Extra = { specId: string; col: CarCol; parts: string[] };

/** The extra filters saved on cars (optionally only one kind). */
async function loadExtras(col?: CarCol): Promise<Extra[]> {
  const pattern = col ? `${KEY_PREFIX}*:${col}` : `${KEY_PREFIX}*`;
  const rows = await sbGet<{ key: string; value: { parts?: string[] } | null }>(`app_secrets?select=key,value&key=like.${enc(pattern)}`).catch(() => []);
  return rows.flatMap((r) => {
    const body = r.key.slice(KEY_PREFIX.length);
    const at = body.lastIndexOf(":");
    const c = body.slice(at + 1) as CarCol;
    if (at < 0 || !COLS_OK.includes(c)) return [];
    const parts = (r.value?.parts ?? []).filter((p): p is string => typeof p === "string" && p.length > 0);
    return parts.length ? [{ specId: body.slice(0, at), col: c, parts }] : [];
  });
}

async function saveExtras(specId: string, col: CarCol, parts: string[]): Promise<boolean> {
  const key = `${KEY_PREFIX}${specId}:${col}`;
  if (parts.length === 0) return sbDelete("app_secrets", `key=eq.${enc(key)}`);
  const r = await sbInsert("app_secrets", { key, value: { parts } }, { upsertOn: "key" });
  return r.ok;
}

/** The cars that take this filter: their main filter, or one saved next to it. */
export async function carsUsing(partNumber: string, col: CarCol) {
  const links = await loadLinks();
  const group = sameParts(partNumber, links).map(norm);
  const mains = await sbGet<CarSpec>(`vehicle_specs?select=${COLS}&${col}=not.is.null&limit=5000`).catch(() => []);
  const extras = (await loadExtras(col)).filter((e) => e.parts.some((p) => group.includes(norm(p))));
  const out: { id: string; label: string; main: string | null; extra: boolean }[] = [];
  const seen = new Set<string>();
  for (const s of mains) if (inGroup(s[col], group)) { seen.add(s.id); out.push({ id: s.id, label: carLabel(s), main: s[col], extra: false }); }
  const more = extras.map((e) => e.specId).filter((id) => !seen.has(id));
  if (more.length) {
    const specs = await sbGet<CarSpec>(`vehicle_specs?select=${COLS}&id=in.(${more.map((id) => enc(id)).join(",")})`).catch(() => []);
    for (const s of specs) out.push({ id: s.id, label: carLabel(s), main: s[col], extra: true });
  }
  return out.sort((a, b) => a.label.localeCompare(b.label));
}

/** Find cars to add: every word has to match the make, model, engine or a year in the car's range. Shows the main filter and any others. */
export async function findCars(q: string, col: CarCol) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  // every word must match in the database too, so a common make (Hyundai) can't push the right car past the row limit
  const names = words.filter((w) => !/^\d{4}$/.test(w));
  const years = words.filter((w) => /^\d{4}$/.test(w)).map(Number);
  const clauses = [
    ...names.map((w) => `or(make.ilike.*${enc(w)}*,model.ilike.*${enc(w)}*,engine.ilike.*${enc(w)}*)`),
    ...years.map((y) => `year_from.lte.${y}`),
  ];
  const rows = await sbGet<CarSpec>(`vehicle_specs?select=${COLS}&and=(${clauses.join(",")})&limit=400`).catch(() => []);
  const also = new Map((await loadExtras(col)).map((e) => [e.specId, e.parts]));
  return rows
    .filter((s) => words.every((w) => {
      if (/^\d{4}$/.test(w)) { const y = Number(w); return (s.year_from ?? 0) <= y && (s.year_to ?? s.year_from ?? 9999) >= y; }
      return carLabel(s).toLowerCase().includes(w);
    }))
    .slice(0, 25)
    .map((s) => ({ id: s.id, label: carLabel(s), current: s[col] ?? null, also: also.get(s.id) ?? [] }));
}

type SetResult = { ok: boolean; error?: string; value?: string | null; kept?: string | null };

/**
 * Put this filter on a car (on) or take it off (off). Only the filter's own column or its saved extras change.
 * mode "add" keeps the car's main filter and lists this one as another that fits; "replace" makes it the main one.
 */
export async function setCarPart(specId: string, col: CarCol, partNumber: string, on: boolean, mode: "add" | "replace" = "add"): Promise<SetResult> {
  // the car columns keep the filter number without its store prefix (NAPA, PPF, PFG), like the spec backfill does
  const clean = partNumber.toUpperCase().trim().replace(/^(PPF|NAPA|PFG)\s*/, "").replace(/\s+/g, "") || partNumber;
  const { canonicalPart } = await import("@/lib/os/part-alias");
  const value = (await canonicalPart(clean)) ?? clean;
  const links = await loadLinks();
  const group = sameParts(value, links).map(norm);
  const [spec] = await sbGet<CarSpec>(`vehicle_specs?select=${COLS}&id=eq.${enc(specId)}`).catch(() => []);
  if (!spec) return { ok: false, error: "Couldn't find that car" };
  const main = spec[col];
  const extras = (await loadExtras(col)).find((e) => e.specId === specId)?.parts ?? [];
  const rest = extras.filter((p) => !group.includes(norm(p)));
  const fail: SetResult = { ok: false, error: "Couldn't save the car" };

  if (!on) {
    if (inGroup(main, group)) {
      // taking off the main filter: the next saved filter becomes the main one
      const [next, ...others] = rest;
      const ok = await sbPatch("vehicle_specs", `id=eq.${enc(specId)}`, { [col]: next ?? null });
      if (!ok) return fail;
      if (next) await saveExtras(specId, col, others);
      return { ok: true, value: next ?? null };
    }
    if (rest.length !== extras.length) await saveExtras(specId, col, rest);
    return { ok: true, value: null };
  }

  if (mode === "replace" || !main) {
    const ok = await sbPatch("vehicle_specs", `id=eq.${enc(specId)}`, { [col]: value });
    if (!ok) return fail;
    if (rest.length !== extras.length) await saveExtras(specId, col, rest);
    return { ok: true, value };
  }

  // add: the main filter stays; this one is saved as another that fits
  if (inGroup(main, group)) return { ok: true, value, kept: null };
  if (!extras.some((p) => group.includes(norm(p)))) await saveExtras(specId, col, [...extras, value]);
  return { ok: true, value, kept: main };
}

/** Put this filter on every spec row of the same make and model that takes the same main filter now. Only those rows change. */
export async function setModelCarPart(specId: string, col: CarCol, partNumber: string) {
  const [s] = await sbGet<CarSpec>(`vehicle_specs?select=${COLS}&id=eq.${enc(specId)}`).catch(() => []);
  if (!s || !s.make || !s.model || !s[col]) return { ok: false as const, error: "That car doesn't take a filter number yet" };
  const { canonicalPart } = await import("@/lib/os/part-alias");
  const clean = (await canonicalPart(partNumber.toUpperCase().trim().replace(/^(PPF|NAPA|PFG)\s*/, "").replace(/\s+/g, "") || partNumber.toUpperCase())) ?? partNumber;
  const rows = await sbPatchRows<{ id: string }>("vehicle_specs",
    `make=ilike.${enc(s.make)}&model=ilike.${enc(s.model)}&${col}=eq.${enc(s[col]!)}`, { [col]: clean });
  return { ok: true as const, changed: rows.length, from: s[col], value: clean, label: carLabel(s) };
}

/** Every saved extra filter as a car row, so a part's "Fits" list includes them too. */
export async function extraFitRows(): Promise<{ col: CarCol; part: string; row: FitRow }[]> {
  const extras = await loadExtras();
  const ids = [...new Set(extras.map((e) => e.specId))];
  if (!ids.length) return [];
  const specs = await sbGet<CarSpec>(`vehicle_specs?select=${COLS}&id=in.(${ids.map((i) => enc(i)).join(",")})`).catch(() => []);
  const byId = new Map(specs.map((s) => [s.id, s]));
  return extras.flatMap((e) => {
    const s = byId.get(e.specId);
    if (!s) return [];
    return e.parts.map((part) => ({ col: e.col, part, row: { year_from: s.year_from, year_to: s.year_to, make: s.make ?? "", model: s.model ?? "", engine: s.engine, [e.col]: part } as FitRow }));
  });
}
