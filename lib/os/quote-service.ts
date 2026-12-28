// Loads what the pricing engine needs, looks up unknown cars automatically, and returns a quote.
import { sbGet, sbInsert, sbPatch, enc } from "@/lib/os/db";
import { halifaxToDate } from "@/lib/os/slots";
import { normPart } from "@/lib/os/addon-needs";
import { sameCar } from "@/lib/os/car-match";
import { claimLookup, finishLookup, releaseLookup, forgetFailed, lookupKey } from "@/lib/os/ai-budget";
import { euroOilKey, EURO_MAKES, oilKeyFor, quoteOilChange, quoteVisit, DEFAULT_RULES, SEASONAL_DISCOUNT, type VehicleClass, type Addon, type Quote, type JobType } from "@/lib/os/pricing-engine";

// Customer price for each add-on part or top-up (settings can override; part prices get replaced by the parts lookup later)
const ADDON_DEFAULTS: Record<string, number> = { wipers: 22, cabin_filter: 22, engine_filter: 21, battery: 200, coolant: 25, washer_fluid: 10, tires: 0 };
const addonPrice = (k: string, r: Record<string, number>) => r[`addon_part_${k}`] ?? r[`addon_price_${k}`] ?? ADDON_DEFAULTS[k] ?? 0;
/** What the customer pays for the part itself (NAPA's retail price, Nov 2026): our cost is lower, the difference is our margin.
 *  Wipers are a pair ($35 a side). Change with addon_retail_<kind> in pricing_rules. */
const RETAIL_DEFAULTS: Record<string, number> = { wipers: 70, cabin_filter: 30, engine_filter: 30 };
const addonRetail = (k: string, r: Record<string, number>, cost: number) => {
  const set = r[`addon_retail_${k}`] ?? RETAIL_DEFAULTS[k];
  return set != null ? Math.max(set, cost) : undefined;   // never charge less than it costs us
};
const addonItem = (k: Addon["kind"], r: Record<string, number>, cost?: number | null, retail?: number | null): Addon => {
  const c = cost ?? addonPrice(k, r);
  // the store's retail price for that exact part, when a receipt or Stock gave us one; otherwise our set price
  // retail is before tax on the receipt: the customer's part price is the store's shelf price with HST, plus our labour
  const shelf = retail != null && retail > 0 ? Math.round(retail * (1 + Number(r.hst_rate ?? 0.14)) * 100) / 100 : null;
  return { kind: k, partCost: c, partRetail: shelf != null ? Math.max(shelf, c) : addonRetail(k, r, c) };
};
import { lookupOilSpec } from "@/lib/os/spec-lookup-run";
import { gasPerJob } from "@/lib/os/gas";
import { addLines, christmasLine } from "@/lib/os/deals";
import { detectClassFromModel } from "@/data/vehicleClass";
import { canonicalVisit } from "@/lib/os/addons";

export type Spec = { id: string; year_from: number; make: string; model: string; engine: string | null; oil_grade: string;
  capacity_l: number; oil_filter_part: string | null; verified: boolean; source: string; confidence: string | null; oil_spec: string | null; fuel?: string | null;
  cabin_filter_part?: string | null; air_filter_part?: string | null; wiper_driver?: string | null; wiper_passenger?: string | null; filter_note?: string | null;
  /** not this exact year: borrowed from the same model a few years off (our own records first), to check on arrival */
  near?: number };

const SPEC_COLS = "id,year_from,make,model,engine,oil_grade,capacity_l,oil_filter_part,verified,source,confidence,oil_spec,fuel,wix_filter,cabin_filter_part,air_filter_part,wiper_driver,wiper_passenger,filter_note";
const SPEC_COLS_OLD = "id,year_from,make,model,engine,oil_grade,capacity_l,oil_filter_part,verified,source,confidence,oil_spec,fuel";   // before migration 0026
const PART_FIELDS = ["cabin_filter_part", "air_filter_part", "wiper_driver", "wiper_passenger"] as const;
const hasOil = (r: Spec) => !!r.oil_grade && Number(r.capacity_l) > 0;
const DIESEL_WORDS = /diesel|cummins|duramax|power\s*stroke|powerstroke|ecodiesel|\btdi\b|bluetec|\bcrd\b/i;
export const isDiesel = (s: { fuel?: string | null; engine?: string | null; oil_spec?: string | null } | null) =>
  !!s && (s.fuel === "diesel" || DIESEL_WORDS.test(s.engine || "") || /\bC[JK]-4\b|\bFA-4\b|dexos\s*D/i.test(s.oil_spec || ""));
const EURO = EURO_MAKES;

export type QuoteRequest = {
  year: number; make: string; model: string; engine?: string | null; vehicleClass?: VehicleClass | null;
  addons?: (Addon["kind"] | "diagnostic")[]; own?: "both" | "oil" | "filter" | null; km?: number | null;   // diagnostic: a $100 check on an oil change visit
  job?: JobType;   // oil_change (default), parts (no oil change), diagnostic or tires
  inSeason?: boolean;   // the visit date falls in a seasonal window (oil + tires gets the bigger discount)
  cars?: number;   // same car, several vehicles (e.g. a fleet visit): everything but travel is per car
  date?: string | null;   // visit day (Halifax "YYYY-MM-DD"): the Christmas deal applies Dec 1 to Jan 1
  specId?: string | null;   // the car's own spec row (vehicles.spec_id): its oil is what goes in, not a name match
};

const norm = (s: string | null | undefined) => (s || "").toLowerCase().replace(/[^a-z0-9.]/g, "");
export const engineMatches = (want: string, have: string | null) => {
  const size = (s: string) => s.match(/\d\.\d/)?.[0];
  if (!have) return false;
  // a 2.5L and a 2.5L Hybrid (or diesel) are different engines: different oil, filter or capacity
  const kind = (s: string) => `${/plug-?in|phev/i.test(s) ? "p" : ""}${/hybrid|phev/i.test(s) ? "h" : ""}${/diesel|tdi|cummins|duramax|power\s*stroke|ecodiesel/i.test(s) ? "d" : ""}`;
  if (kind(want) !== kind(have)) return false;
  return norm(have).includes(norm(want)) || norm(want).includes(norm(have)) || (!!size(want) && size(want) === size(have));
};

async function specRows(q: string) {
  return sbGet<Spec>(`vehicle_specs?select=${SPEC_COLS}&${q}`).catch(() => sbGet<Spec>(`vehicle_specs?select=${SPEC_COLS_OLD}&${q}`));
}

/** Every row we have for this car in this year, matched by name loosely ("Chevy Cruze LT" finds "Chevrolet Cruze"). */
async function specsFor(year: number, make: string, model: string) {
  return sameCar(await specRows(`year_from=lte.${year}&year_to=gte.${year}`), make, model);
}

/** Cars we only did filters or wipers on have no oil row: their part numbers ride along on the oil rows. */
function withParts(rows: Spec[]) {
  const oil = rows.filter(hasOil), partsOnly = rows.filter((r) => !hasOil(r));
  return oil.map((r) => {
    const x = { ...r };
    for (const f of PART_FIELDS) if (!x[f]) x[f] = partsOnly.find((p) => p[f] && p.year_from === r.year_from)?.[f] ?? null;
    return x;
  });
}

/** Find this exact car (year/make/model). If we've never seen it, look it up once and save it. */
export async function findSpecs(year: number, make: string, model: string, engine?: string | null, opts: { retry?: boolean } = {}) {
  const all = await specsFor(year, make, model);
  let rows = withParts(all);
  let lookedUp = false, down = false;
  const ours = rows.filter((r) => r.source === "sheet" || r.source === "job_history" || r.verified);
  const needLookup = !rows.length || (engine && !rows.some((r) => engineMatches(engine, r.engine)));
  // we did this car but nobody wrote the filter down: get just the filter number online and keep it
  const needFilter = !needLookup && ours.length > 0 && ours.every((r) => !r.oil_filter_part && !r.filter_note);   // filter_note set = already tried once
  if (needLookup || needFilter) {
    // costs money: once per car ever, never two at once, daily cap (see ai-budget.ts)
    // a car we know, but not this engine (Santa Fe 2.5L on file, customer has the 1.6L hybrid): that engine gets its own one-time lookup
    const engineOnly = !needFilter && rows.length > 0 && !!engine;
    const engTag = engine ? `eng${engine.match(/\d\.\d/)?.[0] ?? engine.toLowerCase().replace(/[^a-z0-9]/g, "")}${/hybrid/i.test(engine) ? "h" : ""}${/plug-?in/i.test(engine) ? "p" : ""}${/diesel/i.test(engine) ? "d" : ""}` : "";
    const key = lookupKey(year, make, model, needFilter ? "filter" : engineOnly ? engTag : "");
    if (opts.retry) await forgetFailed(key);
    const go = (await claimLookup(key)) === "go";
    const found = go ? await lookupOilSpec(year, make, model, engine).catch(() => { down = true; return null; }) : null;   // lookup down: fall back below, never break the quote
    if (go) await (down ? releaseLookup(key) : finishLookup(key, !!found));
    if (found) {
      lookedUp = true;
      for (const e of found.engines) {
        if (e.napaFilter) await sbInsert("parts", { part_number: e.napaFilter, brand: "NAPA ProFormer", description: "Oil filter", category: "oil_filter" }, { upsertOn: "part_number,brand" });
        if (needFilter) continue;
        if (rows.some((r) => engineMatches(e.engine, r.engine))) continue;   // already on file for this engine: keep ours
        await sbInsert("vehicle_specs", {
          year_from: year, year_to: year, make, model, engine: e.engine, fuel: e.fuel, oil_grade: e.oilGrade, oil_spec: e.oilSpec,
          capacity_l: e.capacityL, oil_filter_part: e.napaFilter, wix_filter: e.wixFilter, source: "ai_lookup", verified: false,
          confidence: found.confidence, sources: found.sources, looked_up_at: new Date().toISOString(),
        });
      }
      if (needFilter) {
        for (const r of ours) {
          const e = found.engines.length === 1 ? found.engines[0] : found.engines.find((x) => r.engine ? engineMatches(r.engine, x.engine) : false);
          await sbPatch("vehicle_specs", `id=eq.${r.id}`, e?.napaFilter ? { oil_filter_part: e.napaFilter, filter_note: "Filter number found online, check it at NAPA" }
            : { filter_note: "No filter number found online, look it up at NAPA" }).catch(() => null);
        }
      }
      rows = withParts(await specsFor(year, make, model));
    }
  }
  // Last resort (nothing for this exact year, or not this engine): the same model within 4 years, our own records first
  // (we did a 2019 and a 2024 Civic, so a 2022 Civic isn't a blank). Marked `near` so the card says to check it on arrival.
  const engineMissing = !!engine && rows.length > 0 && !rows.some((r) => engineMatches(engine, r.engine));
  if (!rows.length || engineMissing) {
    let near = withParts(sameCar(await specRows(`year_from=gte.${year - 4}&year_from=lte.${year + 4}`), make, model)).filter(hasOil);
    if (engine) near = near.filter((r) => engineMatches(engine, r.engine));
    const ours = (r: Spec) => r.source === "sheet" || r.source === "job_history";
    near.sort((a, b) => Math.abs(a.year_from - year) - Math.abs(b.year_from - year) || Number(ours(b)) - Number(ours(a)));
    if (near.length) rows = near.filter((r) => r.year_from === near[0].year_from && ours(r) === ours(near[0])).map((r) => ({ ...r, near: r.year_from }));
  }
  // an engine was picked: never price it with a different engine's oil (the quote shows it as "not on file" instead)
  if (engine && rows.length && !rows.some((r) => engineMatches(engine, r.engine)) && rows.some((r) => r.engine)) rows = rows.filter((r) => !r.engine);
  // our own record of this car beats an online lookup of it
  const mine = rows.filter((r) => r.source === "sheet" || r.source === "job_history");
  if (mine.length && (!engine || mine.some((r) => engineMatches(engine, r.engine)))) rows = mine;
  return { rows, lookedUp, down };
}

/** The card note for oil borrowed from a nearby year. */
export const nearNote = (s: Pick<Spec, "near" | "make" | "model" | "engine">) =>
  `Oil from our ${s.near} ${s.make} ${s.model}${s.engine ? ` ${s.engine}` : ""} (not this exact year): check the oil and filter under the hood`;

export async function filterInStock(part: string | null | undefined): Promise<boolean> {
  if (!part) return false;
  const { loadLinks, sameParts } = await import("@/lib/os/part-alias");
  const all = sameParts(part, await loadLinks());   // a filter linked as the same part counts too
  const rows = await sbGet<{ on_hand: number }>(`parts?select=on_hand&part_number=in.(${all.map((x) => `"${x.replace(/"/g, "")}"`).join(",")})`);
  return rows.some((r) => Number(r.on_hand) >= 1);
}

/** Cabin / engine air filter: if the car's part number is on file and we've paid for it before, use that cost. */
async function withRealCosts(addons: Addon[], spec: Spec | null, r: Record<string, number>, car?: { year: number; make: string; model: string }) {
  // a cabin or air filter fits every engine of a car and usually a few years either side: if this exact spec doesn't
  // have it yet, use the closest year (within 2) of the same make and model that does
  const near = async (col: "cabin_filter_part" | "air_filter_part") => {
    if (!car) return null;
    const rows = await sbGet<{ year_from: number | null; cabin_filter_part: string | null; air_filter_part: string | null }>(
      `vehicle_specs?select=year_from,cabin_filter_part,air_filter_part&make=ilike.${enc(car.make)}&model=ilike.${enc(car.model)}&${col}=not.is.null&year_from=gte.${car.year - 2}&year_from=lte.${car.year + 2}&limit=50`).catch(() => []);
    rows.sort((a, b) => Math.abs((a.year_from ?? 0) - car.year) - Math.abs((b.year_from ?? 0) - car.year));
    return rows[0]?.[col] ?? null;
  };
  return Promise.all(addons.map(async (a) => {
    const part = a.kind === "cabin_filter" ? spec?.cabin_filter_part || await near("cabin_filter_part")
      : a.kind === "engine_filter" ? spec?.air_filter_part || await near("air_filter_part") : null;
    const q = part ? await filterCostFor(part).catch(() => null) : null;
    return q ? addonItem(a.kind, r, q.cost, q.retail) : a;
  }));
}

async function filterCostFor(part: string | null, before?: string | null): Promise<{ cost: number; retail: number | null } | null> {
  if (!part) return null;
  // the receipt may spell it "FIL 26195" or "2-6195" when the car has "26195": match without spaces, dashes or a store prefix
  const all = await sbGet<{ our_cost: number | null; retail: number | null; parts: { part_number: string } | null }>(
    `part_quotes?select=our_cost,retail,parts!inner(part_number)&order=checked_at.desc&limit=2000`);
  const one = (pn: string) => {
    const q = all.filter((x) => x.parts && normPart(x.parts.part_number) === normPart(pn)).slice(0, 5);
    const latest = q.find((x) => x.our_cost != null);
    if (!latest) return null;
    const withRetail = q.find((x) => x.retail != null);   // the newest retail we have (a later receipt may not show it)
    return { cost: Number(latest.our_cost), retail: withRetail ? Number(withRetail.retail) : null };
  };
  // a filter linked as the same part (Parts Source vs NAPA): price it at the one we'd use
  const { loadLinks, sameParts, pickCost } = await import("@/lib/os/part-alias");
  const links = await loadLinks();
  if (sameParts(part, links).length < 2) return one(part);
  // the oil filter on a booking day: the one left for it after the jobs booked before it take theirs
  if (before) {
    const { allocated } = await import("@/lib/os/part-alias");
    const a = await allocated(part, before).catch(() => null);
    if (a?.inStock) { const c = one(a.part); if (c) return c; }
  }
  const stock = await sbGet<{ part_number: string; on_hand: number }>(`parts?select=part_number,on_hand&on_hand=gt.0`).catch(() => []);
  return pickCost(part, links, one, (pn) => stock.filter((x) => normPart(x.part_number) === normPart(pn)).reduce((t, x) => t + Number(x.on_hand), 0));
}

async function buildQuoteBase(reqIn: QuoteRequest) {
  // a rotation with an oil change is one oil-change visit with a rotation add-on
  const canon = canonicalVisit(reqIn.job ?? "oil_change", reqIn.addons ?? []);
  const req: QuoteRequest = { ...reqIn, job: canon.job as QuoteRequest["job"], addons: canon.addons as QuoteRequest["addons"] };
  if (req.job && req.job !== "oil_change" && req.job !== "seasonal") {
    // No oil change: no need to look up the oil (saves the lookup cost)
    const rules = await sbGet<{ key: string; value: number }>("pricing_rules?select=key,value");
    const r = Object.fromEntries(rules.map((x) => [x.key, Number(x.value)]));
    // every service takes the small add-ons (washer fluid is the cheaper with-a-service price unless it's a parts-only visit)
    const items: Addon[] = ((req.addons ?? []).filter((k) => k !== "tires" && k !== "diagnostic") as Addon["kind"][]).map((k) => k === "washer_fluid" && req.job !== "parts"
      ? { kind: k, partCost: r.addon_price_washer_fluid_with_oil ?? 5 } : addonItem(k, r));
    const vc = (req.vehicleClass || detectClassFromModel(req.model, req.make) || "Sedan") as VehicleClass;
    const quote = quoteVisit({ job: req.job, items, distanceKm: req.km ?? null, vehicleClass: vc,
      rules: { ...DEFAULT_RULES, hstRate: Number(r.hst_rate ?? 0.14), freeTravelKm: r.free_travel_km ?? 30 } });
    const vehicleClass = (req.vehicleClass || detectClassFromModel(req.model, req.make) || "Sedan") as VehicleClass;
    // tire-only visits get the Christmas deal too
    const xmasTires = christmasLine(req.date, req.job, 1, r, quote.lines);
    if (xmasTires) Object.assign(quote, addLines(quote, [xmasTires], Number(r.hst_rate ?? 0.14)));
    return { quote, spec: null as Spec | null, engines: [] as string[], lookedUp: false, vehicleClass, rules: r };
  }
  const [{ rows, lookedUp }, oil, rules] = await Promise.all([
    findSpecs(req.year, req.make, req.model, req.engine),
    sbGet<{ grade: string; cost_per_l: number }>("oil_prices?select=grade,cost_per_l&active=is.true"),
    sbGet<{ key: string; value: number }>("pricing_rules?select=key,value"),
  ]);
  const r = Object.fromEntries(rules.map((x) => [x.key, Number(x.value)]));
  const oilPerL = Object.fromEntries(oil.map((o) => [o.grade, Number(o.cost_per_l)]));
  const make = EURO.find((e) => e.toLowerCase() === req.make.toLowerCase()) ?? req.make;
  const isEuro = EURO.includes(make);
  const vehicleClass = (req.vehicleClass || detectClassFromModel(req.model, req.make) || "Sedan") as VehicleClass;
  // Oil change + tire change on one visit: $15 off in season (the seasonal package), $10 off the rest of the year.
  const kinds = (req.addons ?? []).filter((k) => k !== "tires" && k !== "diagnostic") as Addon["kind"][];
  const withTires = req.job === "seasonal" || (req.addons ?? []).includes("tires");
  if (withTires) kinds.unshift("tires");
  // Washer fluid is $5 with an oil change ($10 on a parts-only visit)
  const addons: Addon[] = kinds.map((k) => k === "washer_fluid" ? { kind: k, partCost: r.addon_price_washer_fluid_with_oil ?? 5 } : addonItem(k, r));

  const priceWith = async (spec: Spec | null) => {
    const diesel = !isEuro && isDiesel(spec);
    const dayEnd = req.date ? halifaxToDate(req.date, 24 * 60 - 1).toISOString() : null;   // a new booking goes after what's already booked that day
    const filterCost = (await filterCostFor(spec?.oil_filter_part ?? null, dayEnd))?.cost ?? (spec ? (isEuro ? r.euro_filter_estimate ?? 15 : diesel ? r.diesel_filter_estimate ?? 20 : r.filter_estimate ?? 6.5) : null);
    return quoteOilChange({
      vehicleClass, make,
      // European cars get the Westpier Euro oil that's approved for them (cheapest one that fits)
      spec: spec ? { grade: isEuro || /^euro/i.test(spec.oil_grade) ? euroOilKey(make, spec.oil_grade, spec.oil_spec) : diesel ? `Diesel ${spec.oil_grade.replace(/^diesel\s*/i, "")}` : spec.oil_grade,
        capacityL: Number(spec.capacity_l), euro: isEuro || /^euro/i.test(spec.oil_grade), diesel } : null,
      costs: { oilPerL, filterCost, consumables: r.consumables ?? 1 },
      rules: { ...DEFAULT_RULES, profitFloor: r.profit_floor ?? 45, bumpTo: r.profit_floor ?? 45,
        // by size (settings profit_floor_sedan / _suv / _large_suv / _truck / _sports override)
        floorByClass: { Sedan: r.profit_floor_sedan ?? r.profit_floor ?? 45, "SUV/Crossover": r.profit_floor_suv ?? 55, "Large SUV": r.profit_floor_large_suv ?? 60,
          Truck: r.profit_floor_truck ?? 65, "Sports Car": r.profit_floor_sports ?? r.profit_floor ?? 45 }, hstRate: Number(r.hst_rate ?? 0.14), freeTravelKm: r.free_travel_km ?? 30,
        // the floor is after gas (gas_in_floor = 0 in pricing_rules turns this off)
        gasPerJob: r.gas_in_floor === 0 ? 0 : await gasPerJob().then((g) => g.perJob).catch(() => 0) },
      ownParts: req.own ?? null, addons: await withRealCosts(addons, spec, r, req.year && req.make && req.model ? { year: Number(req.year), make: req.make, model: req.model } : undefined), distanceKm: req.km ?? null,
    });
  };

  // Pick the engine: the one they chose, the only one, or else the one that costs us most (safe for profit)
  let spec: Spec | null = null;
  let quote: Quote;
  const pinned = req.specId ? rows.find((x) => x.id === req.specId) : undefined;
  const chosen = pinned ?? (req.engine ? rows.find((x) => engineMatches(req.engine!, x.engine)) : undefined);
  if (req.engine && !chosen) {
    // their engine isn't on file (yet): class price, flagged for HQ, never another engine's oil
    spec = rows.find((x) => !x.engine) ?? null;
    quote = await priceWith(spec);
  } else if (chosen || rows.length <= 1) {
    spec = chosen ?? rows[0] ?? null;
    quote = await priceWith(spec);
  } else {
    const priced = await Promise.all(rows.map(async (x) => ({ x, q: await priceWith(x) })));
    priced.sort((a, b) => b.q.total - a.q.total);
    spec = priced[0].x; quote = priced[0].q;
  }

  if (withTires) {
    const seasonal = req.job === "seasonal" || !!req.inSeason;
    const off = seasonal ? r.seasonal_discount ?? SEASONAL_DISCOUNT : r.tire_addon_discount ?? 10;
    const r2 = (x: number) => Math.round(x * 100) / 100;
    const at = quote.lines.findIndex((l) => /^Travel/.test(l.label));
    quote.lines.splice(at < 0 ? quote.lines.length : at, 0, { label: seasonal ? "Seasonal package discount" : "Oil + tire change discount", amount: -off });
    quote.subtotal = r2(quote.lines.reduce((t, l) => t + l.amount, 0));
    quote.hst = r2(quote.subtotal * Number(r.hst_rate ?? 0.14));
    quote.total = r2(quote.subtotal + quote.hst);
    if (quote.profit != null) quote.profit = r2(quote.profit - off);
  }

  // Several of the same car in one visit: every line except travel is per car
  const n = Math.max(1, Math.min(10, Math.floor(req.cars ?? 1)));
  if (n > 1) {
    const r2 = (x: number) => Math.round(x * 100) / 100;
    quote.lines = quote.lines.map((l) => (/^Travel/.test(l.label) ? l : { label: `${l.label} × ${n}`, amount: r2(l.amount * n) }));
    quote.subtotal = r2(quote.lines.reduce((t, l) => t + l.amount, 0));
    quote.hst = r2(quote.subtotal * Number(r.hst_rate ?? 0.14));
    quote.total = r2(quote.subtotal + quote.hst);
    if (quote.cost != null) quote.cost = r2(quote.cost * n);
    if (quote.profit != null) quote.profit = r2(quote.profit * n);
  }

  // The Christmas deal (Dec 1 to Jan 1, every year): $10 off each oil change
  const xmas = christmasLine(req.date, req.job ?? "oil_change", n, r, quote.lines);   // never on top of the seasonal or oil + tire discount
  if (xmas) Object.assign(quote, addLines(quote, [xmas], Number(r.hst_rate ?? 0.14)));

  // Notes for the job card (not admin work): only when we truly couldn't find the oil.
  quote.needsReview = quote.needsReview.filter((n) => !/^Filter price not on file/.test(n));
  if (!spec) quote.needsReview = ["Oil spec not found online: check under the hood on arrival"];
  else if (spec.near) quote.needsReview.push(nearNote(spec));
  else if (spec.source === "ai_lookup" && spec.confidence === "low") quote.needsReview.push("Oil spec found online with low confidence: check the cap or manual on arrival");
  // a model we don't know the size of gets the car price: say so, so an SUV or truck gets fixed with Edit price
  if (!req.vehicleClass && !detectClassFromModel(req.model, req.make)) quote.needsReview.push(`Priced as a car: HQ doesn't know if a ${req.make} ${req.model} is a car, SUV or truck. If it's bigger, use Edit price`);

  // Every engine we know for this car (the booking page always asks; "Not sure" prices the safest one)
  const engines = Array.from(new Set(rows.map((x) => x.engine).filter(Boolean))) as string[];
  return { quote, spec, engines, lookedUp, vehicleClass, rules: r };
}

/** An oil change can take a diagnostic on the same visit: its $100 is added to the quote here (not priced as a part). */
export async function buildQuote(reqIn: QuoteRequest) {
  const out = await buildQuoteBase(reqIn);
  if (!(reqIn.addons ?? []).includes("diagnostic") || (reqIn.job ?? "oil_change") !== "oil_change") return out;
  const { DIAGNOSTIC_FEE, totalsFor } = await import("@/lib/os/pricing-engine");
  const rate = Number(out.rules.hst_rate ?? 0.14);
  const lines = [...out.quote.lines, { label: "Diagnostic", amount: DIAGNOSTIC_FEE }];
  return { ...out, quote: { ...out.quote, ...totalsFor(lines, rate, out.quote.profit == null ? null : out.quote.profit + DIAGNOSTIC_FEE) } };
}
