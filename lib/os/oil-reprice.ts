// When a car's oil details change, its upcoming bookings take the new oil line and price, so the card
// and the invoice show the oil that's really going in. Only the oil line changes; add-ons, travel and
// discounts on the booking stay as they were.
import { sbGet, sbPatch, enc } from "@/lib/os/db";
import { buildQuote } from "@/lib/os/quote-service";
import { halifaxDate } from "@/lib/os/slots";

type L = { label: string; amount: number };
type Quote = { lines?: L[]; subtotal?: number; hst?: number; total?: number; profit?: number | null; [k: string]: unknown };
const r2 = (n: number) => Math.round(n * 100) / 100;
const isOilLine = (l: L) => /oil change/i.test(l.label);

export async function repriceOilForCar(vehicleId: string, opts: { bookingId?: string } = {}) {
  const [car] = await sbGet<{ year: number | null; make: string | null; model: string | null; engine: string | null; spec_id: string | null }>(
    `vehicles?select=year,make,model,engine,spec_id&id=eq.${enc(vehicleId)}`).catch(() => []);
  if (!car?.year || !car.make || !car.model) return { changed: 0 };
  const bookings = await sbGet<{ id: string; starts_at: string; cars: number | null; services: { job?: string; addons?: string[] } | null; quote_breakdown: Quote | null }>(
    `bookings?select=id,starts_at,cars,services,quote_breakdown&vehicle_id=eq.${enc(vehicleId)}&status=in.(confirmed,requested,in_progress)` +
    `&starts_at=gte.${new Date(Date.now() - 24 * 3600e3).toISOString()}${opts.bookingId ? `&id=eq.${enc(opts.bookingId)}` : ""}&order=starts_at&limit=20`).catch(() => []);
  let changed = 0;
  for (const b of bookings) {
    const job = b.services?.job ?? "oil_change";
    if (job !== "oil_change" && job !== "seasonal") continue;   // no oil on this visit
    const old = b.quote_breakdown;
    const oldOil = (old?.lines ?? []).find(isOilLine);
    if (!old || !oldOil) continue;
    const addons = (b.services?.addons ?? []).filter((a) => a !== "oil_change");
    const { quote } = await buildQuote({ year: car.year, make: car.make, model: car.model, engine: car.engine, job: job as never, addons: addons as never,
      own: null, km: null, cars: b.cars || 1, date: halifaxDate(new Date(b.starts_at)), specId: car.spec_id }).catch(() => ({ quote: null as unknown as Quote }));
    const newOil = quote?.lines?.find(isOilLine);
    if (!newOil) continue;
    if (newOil.label === oldOil.label && r2(Number(newOil.amount)) === r2(Number(oldOil.amount))) continue;
    const lines = (old.lines ?? []).map((l) => (l === oldOil ? { label: newOil.label, amount: r2(Number(newOil.amount)) } : l));
    const subtotal = r2(lines.reduce((t, l) => t + Number(l.amount), 0));
    const rate = Number(old.subtotal) > 0 && Number(old.hst) > 0 ? Number(old.hst) / Number(old.subtotal) : 0.14;
    const hst = r2(subtotal * rate);
    const total = r2(subtotal + hst);
    const profit = quote?.profit != null ? quote.profit : old.profit ?? null;
    const ok = await sbPatch("bookings", `id=eq.${enc(b.id)}`, { quote_breakdown: { ...old, lines, subtotal, hst, total, profit }, quoted_total: total });
    if (ok) changed++;
  }
  return { changed };
}

/** Nightly: every car with an upcoming visit gets its oil line checked against the car's current oil. */
export async function repriceUpcomingOil() {
  const rows = await sbGet<{ vehicle_id: string | null }>(`bookings?select=vehicle_id&vehicle_id=not.is.null&status=in.(confirmed,requested,in_progress)&starts_at=gte.${new Date(Date.now() - 24 * 3600e3).toISOString()}&limit=500`).catch(() => []);
  let changed = 0;
  for (const v of new Set(rows.map((r) => r.vehicle_id).filter(Boolean) as string[])) changed += (await repriceOilForCar(v)).changed;
  return { changed };
}
