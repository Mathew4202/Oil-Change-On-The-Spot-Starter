// Same filter, different number: a Parts Source "Verified" filter linked as the same as NAPA 27356 stays its own
// part in Stock, but anything looking for 27356 also counts it, and the Bring list says "27356 or <other #>",
// so whoever packs the van grabs either one.
import { sbGet, sbGetAll, sbInsert, sbPatch, enc } from "@/lib/os/db";
import { normPart, allocateFrom } from "@/lib/os/addon-needs";

type Link = { alias: string; part_number: string };

export async function loadLinks(): Promise<Link[]> {
  return sbGetAll<Link>("part_aliases?select=alias,part_number&order=alias").catch(() => []);
}

/** Every number that's the same part as pn, the main number first (the PART NO on PartSource, the one on the box). Just [pn] if nothing is linked. */
export function sameParts(pn: string, links: Link[]): string[] {
  const n = normPart(pn);
  const main = links.find((l) => normPart(l.alias) === n)?.part_number ?? pn;
  const m = normPart(main);
  const all = [main, ...links.filter((l) => normPart(l.part_number) === m).map((l) => l.alias)];
  const out: string[] = [];
  for (const x of all) if (!out.some((y) => normPart(y) === normPart(x))) out.push(x);
  return out;
}

/** Stock rows that are the same part (PART NO and PROD NO, or linked brands) become one row: the main number, counts added. */
export function mergeSameParts<T extends { part_number: string; on_hand: number }>(rows: T[], links: Link[]): T[] {
  const main = (pn: string) => links.find((l) => normPart(l.alias) === normPart(pn))?.part_number ?? pn;
  const groups = new Map<string, T[]>();
  for (const r of rows) { const k = normPart(main(r.part_number)); groups.set(k, [...(groups.get(k) ?? []), r]); }
  return [...groups.values()].map((g) => {
    const base = g.find((r) => normPart(r.part_number) === normPart(main(r.part_number))) ?? g[0];
    return { ...base, part_number: main(base.part_number), on_hand: g.reduce((t, r) => t + Number(r.on_hand), 0) };
  });
}

/** On hand for pn and every part linked to it. */
export function onHandAll(pn: string, links: Link[], parts: { part_number: string; on_hand: number }[]) {
  const set = new Set(sameParts(pn, links).map(normPart));
  return parts.filter((p) => set.has(normPart(p.part_number))).reduce((t, p) => t + Number(p.on_hand), 0);
}

/** "27356 or VF-3593" for the Bring list. */
export const eitherOf = (pn: string, links: Link[]) => sameParts(pn, links).join(" or ");

/** Part numbers our cars use (oil, cabin and air filters), to spot a receipt filter no car knows. */
export async function carPartNumbers() {
  const specs = await sbGet<{ oil_filter_part: string | null; cabin_filter_part: string | null; air_filter_part: string | null }>(
    "vehicle_specs?select=oil_filter_part,cabin_filter_part,air_filter_part&limit=5000").catch(() => []);
  return new Set(specs.flatMap((s) => [s.oil_filter_part, s.cabin_filter_part, s.air_filter_part]).filter(Boolean).map((x) => normPart(x)));
}

/** Link "from" (another brand's number) as the same part as "to" (the number our cars use). Stock stays separate. */
export async function linkPart(from: string, to: string, by: string) {
  const f = from.trim().toUpperCase(), t = to.trim().toUpperCase();
  if (!f || !t) return { ok: false as const, error: "Type the part number our cars use, like 27356" };
  if (normPart(f) === normPart(t)) return { ok: false as const, error: "That's the same number" };
  const links = await loadLinks();
  const main = links.find((l) => normPart(l.alias) === normPart(t))?.part_number ?? t;   // "to" is itself linked: use its main number
  if (normPart(main) === normPart(f)) return { ok: false as const, error: "These two are linked the other way round. Run the link fix in Supabase first" };
  const r = await sbInsert("part_aliases", { alias: f, part_number: main, created_by: by }, { upsertOn: "alias" });
  if (!r.ok) return { ok: false as const, error: "Couldn't link it. Was the part_aliases SQL run in Supabase?" };
  const [p] = await sbGet<{ on_hand: number }>(`parts?select=on_hand&part_number=eq.${enc(f)}&limit=1`).catch(() => []);
  return { ok: true as const, to: main, onHand: Number(p?.on_hand ?? 0) };
}

/** The filter price to use for pn when other numbers are linked to it: the one we'd actually grab (in stock,
 *  the cars' own number first), otherwise the cars' own number, otherwise any linked one with a price. */
export function pickCost<T>(pn: string, links: Link[], costOf: (pn: string) => T | null | undefined, onHand: (pn: string) => number): T | null {
  const all = sameParts(pn, links);
  for (const x of all) { const c = costOf(x); if (c != null && onHand(x) >= 1) return c; }
  for (const x of all) { const c = costOf(x); if (c != null) return c; }
  return null;
}

/** The filter this job gets: before = the job's start (ISO), or the end of its day for a new booking. */
export async function allocated(pn: string, before: string, opts: { excludeId?: string; cars?: number } = {}) {
  const links = await loadLinks();
  const group = sameParts(pn, links);
  const parts = await sbGet<{ part_number: string; on_hand: number }>(`parts?select=part_number,on_hand&part_number=in.(${group.map((x) => `"${x.replace(/"/g, "")}"`).join(",")})`).catch(() => []);
  const onHand = (x: string) => parts.filter((p) => normPart(p.part_number) === normPart(x)).reduce((t, p) => t + Number(p.on_hand), 0);
  const order = group.map((x) => ({ part: x, onHand: onHand(x) }));
  if (group.length < 2) return { ...allocateFrom(order, 0, opts.cars ?? 1), group };
  // the bookings still to do before this one that use the same filter
  const since = new Date(Date.now() - 14 * 3600000).toISOString();
  const rows = await sbGet<{ id: string; cars: number | null; services: { job?: string; own?: string | null } | null; vehicles: { vehicle_specs: { oil_filter_part: string | null } | null } | null }>(
    `bookings?select=id,cars,services,vehicles(vehicle_specs(oil_filter_part))&status=in.(requested,confirmed,in_progress)&starts_at=gte.${since}&starts_at=lt.${encodeURIComponent(before)}&limit=500`).catch(() => []);
  const set = new Set(group.map(normPart));
  const earlier = rows.filter((r) => r.id !== opts.excludeId && ["oil_change", "seasonal", undefined].includes(r.services?.job) && !r.services?.own
    && r.vehicles?.vehicle_specs?.oil_filter_part && set.has(normPart(r.vehicles.vehicle_specs.oil_filter_part))).reduce((t, r) => t + (r.cars || 1), 0);
  return { ...allocateFrom(order, earlier, opts.cars ?? 1), group };
}

/** "This cabin filter fits a 2016–2021 Honda Civic": put the part # on those cars' specs, so their quotes use its
 *  retail price and the Bring list knows it. Makes our own spec if HQ has none for that car yet. */
export async function fitsCar(part: string, category: string, years: string, make: string, model: string) {
  const col = category === "cabin_filter" ? "cabin_filter_part" : category === "engine_filter" ? "air_filter_part" : category === "oil_filter" ? "oil_filter_part" : null;
  if (!col) return { ok: false as const, error: "Only filters can be matched to a car" };
  const m = years.trim().match(/^(\d{4})(?:\s*[-–to]+\s*(\d{4}))?$/);
  if (!m || !make.trim() || !model.trim()) return { ok: false as const, error: "Type the year (or 2016-2021), make and model" };
  const from = Number(m[1]), to = Number(m[2] ?? m[1]);
  if (from < 1980 || to > 2035 || to < from) return { ok: false as const, error: "Check the years" };
  const pn = part.trim().toUpperCase();
  const specs = await sbGet<{ id: string; year_from: number | null; year_to: number | null }>(
    `vehicle_specs?select=id,year_from,year_to&make=ilike.${enc(make.trim())}&model=ilike.${enc(model.trim())}&limit=200`).catch(() => []);
  const hit = specs.filter((s) => (s.year_from ?? 0) <= to && (s.year_to ?? s.year_from ?? 9999) >= from);
  for (const s of hit) await sbPatch("vehicle_specs", `id=eq.${s.id}`, { [col]: pn });
  if (!hit.length) {
    const r = await sbInsert("vehicle_specs", { year_from: from, year_to: to, make: make.trim(), model: model.trim(), [col]: pn, source: "job_history", verified: true, times_done: 0 });
    if (!r.ok) return { ok: false as const, error: "Couldn't save it" };
  }
  return { ok: true as const, cars: hit.length || 1, label: `${from === to ? from : `${from}-${to}`} ${make.trim()} ${model.trim()}` };
}

/** Where each part number we've bought is from: the latest receipt's store, or the part's brand. Keyed by storeKey(pn). */
export async function loadStores(): Promise<Record<string, string>> {
  const { storeName, storeKey } = await import("@/lib/os/store-tag");
  const rows = await sbGet<{ part_number: string; brand: string | null; part_quotes: { supplier: string; checked_at: string }[] | null }>(
    "parts?select=part_number,brand,part_quotes(supplier,checked_at)&limit=5000").catch(() => []);
  const out: Record<string, string> = {};
  for (const r of rows) {
    const q = [...(r.part_quotes ?? [])].sort((a, b) => (a.checked_at < b.checked_at ? 1 : -1))[0];
    const s = storeName(q?.supplier, r.brand) ?? storeName(null, r.brand);
    if (s && !out[storeKey(r.part_number)]) out[storeKey(r.part_number)] = s;
  }
  // a number linked to a part (the PART NO next to the PROD NO) is from the same store as that part
  for (const l of await loadLinks()) {
    const a = storeKey(l.alias), m = storeKey(l.part_number);
    if (out[m] && !out[a]) out[a] = out[m];
    else if (out[a] && !out[m]) out[m] = out[a];
  }
  return out;
}

/** A receipt said which car a filter is for ("PARTS FOR A: 2020 FORD ESCAPE 2.0L"): save it to that car.
 *  The car has no number for that filter yet: this one becomes it. It already has a different one (often NAPA's):
 *  this one is linked as the same part, so both show and neither is lost. No car on file yet: one is added. */
export async function fitFromReceipt(part: string, category: string, car: { year: number; make: string; model: string; engine: string | null }, by: string) {
  const col = category === "cabin_filter" ? "cabin_filter_part" : category === "engine_filter" ? "air_filter_part" : category === "oil_filter" ? "oil_filter_part" : null;
  if (!col) return null;
  const pn = part.trim().toUpperCase();
  const label = `${car.year} ${car.make} ${car.model}${car.engine ? ` ${car.engine}` : ""}`;
  const word = col === "oil_filter_part" ? "oil filter" : col === "cabin_filter_part" ? "cabin filter" : "engine air filter";
  const litres = (e: string | null | undefined) => (e ?? "").match(/(\d\.\d)/)?.[1] ?? null;
  // the car's own record first: the filter the Monday list and the job sheet use (vehicles.spec_id). A receipt for this car
  // links to what that record already has, instead of writing the number to some other record for the same make and model.
  const owned = await sbGet<{ spec_id: string | null; engine: string | null }>(
    `vehicles?select=spec_id,engine&year=eq.${car.year}&make=ilike.${enc(car.make)}&model=ilike.${enc(car.model)}&spec_id=not.is.null&limit=50`).catch(() => []);
  const sameEngine = owned.filter((v) => !litres(car.engine) || !litres(v.engine) || litres(car.engine) === litres(v.engine));
  // an oil filter is the same for every engine of a model in a year: use the car's record even if the engine label differs
  const mine = (sameEngine.length || col !== "oil_filter_part" ? sameEngine : owned).map((v) => v.spec_id!);
  if (mine.length) {
    const rows = await sbGet<Record<string, string | null>>(`vehicle_specs?select=id,${col}&id=in.(${mine.join(",")})`).catch(() => []);
    const have = rows.map((r) => r[col]).find((x) => x && normPart(String(x)) !== "") ?? null;
    if (have) {
      if (normPart(String(have)) === normPart(pn)) return `${pn} was already on file for ${label}`;
      const links = await loadLinks();
      if (sameParts(String(have), links).some((x) => normPart(x) === normPart(pn))) return `${pn} was already on file for ${label}`;
      const l = await linkPart(pn, String(have), by);
      return l.ok ? `${pn} linked as the same ${word} as ${l.to} for ${label}` : null;
    }
    const first = rows[0]?.id;
    if (first) { await sbPatch("vehicle_specs", `id=eq.${first}`, { [col]: pn }); return `${pn} saved as the ${word} for ${label}`; }
  }
  const specs = await sbGet<{ id: string; year_from: number | null; year_to: number | null; engine: string | null } & Record<string, string | number | null>>(
    `vehicle_specs?select=id,year_from,year_to,engine,${col}&make=ilike.${enc(car.make)}&model=ilike.${enc(car.model)}&limit=200`).catch(() => []);
  // same year, and the same engine when both say one (a 1.5L and a 2.0L CR-V take different filters)
  const hit = specs.filter((s) => (s.year_from ?? 0) <= car.year && (s.year_to ?? s.year_from ?? 9999) >= car.year
    && (!litres(car.engine) || !litres(s.engine) || litres(car.engine) === litres(s.engine)));
  if (!hit.length) {
    const r = await sbInsert("vehicle_specs", { year_from: car.year, year_to: car.year, make: car.make, model: car.model, ...(car.engine ? { engine: car.engine } : {}),
      [col]: pn, source: "job_history", verified: true, times_done: 0 });
    return r.ok ? `${pn} saved as the ${word} for ${label}` : null;
  }
  const links = await loadLinks();
  const linkedTo: string[] = [];
  let set = 0;
  for (const s of hit) {
    const have = s[col] ? String(s[col]) : null;
    if (!have) { await sbPatch("vehicle_specs", `id=eq.${s.id}`, { [col]: pn }); set++; continue; }
    if (sameParts(have, links).some((x) => normPart(x) === normPart(pn))) continue;   // already the same part
    const l = await linkPart(pn, have, by);
    if (l.ok) { linkedTo.push(l.to); links.push({ alias: pn, part_number: l.to } as Link); }
  }
  if (set) return `${pn} saved as the ${word} for ${label}`;
  if (linkedTo.length) return `${pn} linked as the same ${word} as ${[...new Set(linkedTo)].join(", ")} for ${label}`;
  return `${pn} was already on file for ${label}`;
}

/** Every car we have a filter number for (our jobs, receipts that printed the car): for guesses and "fits these cars". */
export async function loadFitRows() {
  const { } = {};
  return sbGet<import("@/lib/os/filter-guess").FitRow>(
    "vehicle_specs?select=year_from,year_to,make,model,engine,oil_filter_part,cabin_filter_part,air_filter_part&or=(oil_filter_part.not.is.null,cabin_filter_part.not.is.null,air_filter_part.not.is.null)&limit=10000").catch(() => []);
}

/** The number a car's spec should hold for a filter: the PART NO when the number we were given is a linked PROD NO
 *  (0175580 -> CPH7317). Used on every write to a car's filter, so a finished job can't put the PROD NO back. */
export async function canonicalPart(pn: string | null | undefined): Promise<string | null> {
  const t = (pn ?? "").trim().toUpperCase();
  if (!t) return null;
  const key = (x: string) => x.replace(/[^A-Z0-9]/g, "");
  const links = await loadLinks().catch(() => [] as Link[]);
  const hit = links.find((l) => key(l.alias) === key(t));
  return hit ? hit.part_number : t;
}
