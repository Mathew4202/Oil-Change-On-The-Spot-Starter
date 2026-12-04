// Which cars a filter goes on, edited from Stock. A filter lives on the car's spec row (oil, cabin or engine air filter column).
import { sbGet, sbPatch, sbPatchRows, enc } from "@/lib/os/db";
import { loadLinks, sameParts } from "@/lib/os/part-alias";

export type CarCol = "oil_filter_part" | "cabin_filter_part" | "air_filter_part";
export const carColFor = (category: string | null | undefined): CarCol | null =>
  category === "oil_filter" ? "oil_filter_part" : category === "cabin_filter" ? "cabin_filter_part" : category === "engine_filter" ? "air_filter_part" : null;

export type CarSpec = { id: string; year_from: number | null; year_to: number | null; make: string | null; model: string | null; engine: string | null;
  oil_filter_part: string | null; cabin_filter_part: string | null; air_filter_part: string | null };
const COLS = "id,year_from,year_to,make,model,engine,oil_filter_part,cabin_filter_part,air_filter_part";

export function carLabel(s: CarSpec) {
  const yrs = s.year_from == null ? "" : s.year_to && s.year_to !== s.year_from ? `${s.year_from}-${s.year_to} ` : `${s.year_from} `;
  return `${yrs}${s.make ?? ""} ${s.model ?? ""}${s.engine ? ` (${s.engine})` : ""}`.trim();
}

const norm = (x: string | null | undefined) => (x ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** The cars whose spec row takes this filter (or a part linked to it as the same). */
export async function carsUsing(partNumber: string, col: CarCol) {
  const links = await loadLinks();
  const group = sameParts(partNumber, links).map(norm);
  const rows = await sbGet<CarSpec>(`vehicle_specs?select=${COLS}&${col}=not.is.null&limit=5000`).catch(() => []);
  return rows.filter((s) => group.includes(norm(s[col]))).map((s) => ({ id: s.id, label: carLabel(s) })).sort((a, b) => a.label.localeCompare(b.label));
}

/** Find cars to add: every word has to match the make, model, engine or a year in the car's range. Shows what each already takes. */
export async function findCars(q: string, col: CarCol) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const first = words.find((w) => !/^\d{4}$/.test(w)) ?? words[0];
  const rows = await sbGet<CarSpec>(`vehicle_specs?select=${COLS}&or=(make.ilike.*${enc(first)}*,model.ilike.*${enc(first)}*)&limit=400`).catch(() => []);
  return rows
    .filter((s) => words.every((w) => {
      if (/^\d{4}$/.test(w)) { const y = Number(w); return (s.year_from ?? 0) <= y && (s.year_to ?? s.year_from ?? 9999) >= y; }
      return carLabel(s).toLowerCase().includes(w);
    }))
    .slice(0, 25)
    .map((s) => ({ id: s.id, label: carLabel(s), current: s[col] ?? null }));
}

/** Put this filter on a car's spec row (on), or take it off (off). Only the filter column changes. */
export async function setCarPart(specId: string, col: CarCol, partNumber: string, on: boolean) {
  // the car columns keep the filter number without its store prefix (NAPA, PPF, PFG), like the spec backfill does
  const clean = partNumber.toUpperCase().trim().replace(/^(PPF|NAPA|PFG)\s*/, "").replace(/\s+/g, "");
  const { canonicalPart } = await import("@/lib/os/part-alias");
  const value = on ? (await canonicalPart(clean || partNumber)) : null;
  const ok = await sbPatch("vehicle_specs", `id=eq.${enc(specId)}`, { [col]: value });
  return ok ? { ok: true as const, value } : { ok: false as const, error: "Couldn't save the car" };
}

/** Put this filter on every spec row of the same make and model that takes the same filter now (e.g. all 2016-2021 Civic
 *  rows on 27356). Only rows that have the same current number change. Returns how many rows changed. */
export async function setModelCarPart(specId: string, col: CarCol, partNumber: string) {
  const [s] = await sbGet<CarSpec>(`vehicle_specs?select=${COLS}&id=eq.${enc(specId)}`).catch(() => []);
  if (!s || !s.make || !s.model || !s[col]) return { ok: false as const, error: "That car doesn't take a filter number yet" };
  const { canonicalPart } = await import("@/lib/os/part-alias");
  const clean = (await canonicalPart(partNumber.toUpperCase().trim().replace(/^(PPF|NAPA|PFG)\s*/, "").replace(/\s+/g, "") || partNumber.toUpperCase())) ?? partNumber;
  const rows = await sbPatchRows<{ id: string }>("vehicle_specs",
    `make=ilike.${enc(s.make)}&model=ilike.${enc(s.model)}&${col}=eq.${enc(s[col]!)}`, { [col]: clean });
  return { ok: true as const, changed: rows.length, from: s[col], value: clean, label: carLabel(s) };
}
