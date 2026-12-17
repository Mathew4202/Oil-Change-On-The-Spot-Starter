"use client";
import SpecCard, { type HqSpec } from "@/components/SpecCard";
import EnginePicker from "@/components/EnginePicker";
// Book someone by phone: find them (or add them), pick the car, pick a time, see the price, save.
import { TIRE_CHANGE, ROTATION } from "@/lib/os/pricing-engine";
import CarPicker from "@/components/CarPicker";
import HqExtraCar from "@/components/HqExtraCar";
import { newExtra, extraAddons, extraName, type Extra } from "@/components/ExtraCar";
import { addonsFor, keepAddons } from "@/lib/os/addons";
import AddressField, { type Place } from "@/components/AddressField";
import { useEffect, useMemo, useState } from "react";

const NAVY = "#0d1b3e", GOLD = "#f2b01e";
export type Vehicle = { id: string; year: number | null; make: string | null; model: string | null; engine: string | null };
export type Customer = { id: string; first_name: string | null; last_name: string | null; phone: string | null; email: string | null; address: string | null; vehicles: Vehicle[] };
type Slot = { time: string; label: string; start: string };
/** What we heard on a call (Quo's summary, read by HQ), so "Book this person" opens the form already filled in. */
export type CallPreset = { callId: string; customerId?: string | null; name?: string | null; lastName?: string | null; phone?: string | null; email?: string | null; address?: string | null;
  year?: number | null; make?: string | null; model?: string | null; engine?: string | null; job?: string | null; cars?: number; addons?: string[]; notes?: string | null; problem?: string | null;
  start?: string | null; date?: string | null; time?: string | null; summary?: string[] | null };
type Quote = { lines: { label: string; amount: number }[]; subtotal: number; total: number; spec: HqSpec | null; engines?: string[]; error?: string;
  family?: { lines: { label: string; amount: number }[]; subtotal: number; total: number; missing: string[] } };

const field = "h-12 rounded-xl border border-[#c8d0e0] px-3 text-base w-full bg-white";
const lbl = "flex flex-col gap-1 text-sm font-semibold";
const ADDONS: [string, string][] = [["oil_change", "Oil change"], ["rotation", "Tire rotation"], ["tires", "Tire change"], ["wipers", "Wipers"], ["cabin_filter", "Cabin filter"], ["engine_filter", "Engine air filter"], ["battery", "Battery"], ["coolant", "Coolant top-up"], ["washer_fluid", "Washer fluid top-up"]];
type JobKind = "oil_change" | "seasonal" | "parts" | "diagnostic" | "tires" | "rotation";

function halifaxIso(date: string, hhmm: string) {
  // Turn a Halifax wall-clock time into an exact moment (handles daylight saving)
  const [y, m, d] = date.split("-").map(Number); const [h, mi] = hhmm.split(":").map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d, h, mi));
  const off = (at: Date) => {
    const n = new Intl.DateTimeFormat("en-US", { timeZone: "America/Halifax", timeZoneName: "longOffset" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value || "GMT-04:00";
    const x = n.match(/GMT([+-])(\d{2}):(\d{2})/); return x ? (x[1] === "-" ? -1 : 1) * (Number(x[2]) * 60 + Number(x[3])) : -240;
  };
  return new Date(guess.getTime() - off(new Date(guess.getTime() - off(guess) * 60000)) * 60000).toISOString();
}

export default function NewBooking({ date: initialDate, onClose, customer: preset, fromCall }: { date: string; onClose: (bookedDate?: string) => void; customer?: Customer; fromCall?: CallPreset }) {
  // Customer
  const [search, setSearch] = useState("");
  const [results, setResults] = useState<Customer[]>([]);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [first, setFirst] = useState(""); const [last, setLast] = useState("");
  const [phone, setPhone] = useState(""); const [address, setAddress] = useState(""); const [email, setEmail] = useState("");
  const [wantStart, setWantStart] = useState<{ start: string | null; time: string | null; day: string | null } | null>(null);   // the time they asked for on the call
  const [place, setPlace] = useState<Place | null>(null);
  // Car
  const [vehicleId, setVehicleId] = useState<string>("new");
  const [more, setMore] = useState<Extra[]>([]);   // other cars on the same visit
  const patchMore = (key: string, p: Partial<Extra>) => setMore((m) => m.map((x) => (x.key === key ? { ...x, ...p } : x)));
  const [year, setYear] = useState(""); const [make, setMake] = useState(""); const [model, setModel] = useState(""); const [engine, setEngine] = useState("");
  const [cars, setCars] = useState(1);
  // Job
  const [job, setJob] = useState<JobKind>("oil_change");
  const [otherOn, setOtherOn] = useState(false); const [otherName, setOtherName] = useState(""); const [otherPart, setOtherPart] = useState("");   // a job we don't offer: named here, priced in Special price
  const [season, setSeason] = useState<string | null>(null);
  const [addons, setAddons] = useState<string[]>([]);
  const [own, setOwn] = useState<"" | "both" | "oil" | "filter">("");
  const [date, setDate] = useState(initialDate);
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [time, setTime] = useState("");
  const [otherTime, setOtherTime] = useState("");
  const [payMode, setPayMode] = useState<"after" | "online">("after");
  const [special, setSpecial] = useState("");
  const [family, setFamily] = useState(false);   // family price: just the parts at our cost
  const [notes, setNotes] = useState(""); const [referredBy, setReferredBy] = useState("");
  // Price + saving
  const [quote, setQuote] = useState<Quote | null>(null);
  const [pricing, setPricing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  // Search customers as you type
  useEffect(() => {
    if (customer || search.trim().length < 2) { setResults([]); return; }
    const t = setTimeout(async () => {
      const r = await fetch(`/api/owner/customers?q=${encodeURIComponent(search)}`);
      if (r.ok) setResults((await r.json()).customers);
    }, 250);
    return () => clearTimeout(t);
  }, [search, customer]);

  // opened from a customer's page: start with them picked
  useEffect(() => { if (preset) pick(preset); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // opened from a call ("Book this person"): fill in everything we heard, then they check it and fill the rest
  useEffect(() => {
    if (!fromCall) return;
    (async () => {
      let x = fromCall;
      // something the call said didn't come through (name, address, car): read the call again now and fill only the blanks
      if (x.callId && (!x.name || !x.address || !x.make)) {
        const r = await fetch("/api/owner/calls", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: x.callId, action: "read" }) })
          .then((r) => r.json()).catch(() => null);
        const e = r?.extract as Partial<CallPreset> | null;
        if (e) {
          const fill = Object.fromEntries(Object.entries(e).filter(([k, v]) => v != null && v !== "" && (x as Record<string, unknown>)[k] == null)) as Partial<CallPreset>;
          x = { ...x, ...fill, addons: x.addons?.length ? x.addons : e.addons ?? [] };
        }
      }
      const digits = (x.phone || "").replace(/\D/g, "").slice(-10);
      let found: Customer | null = null;
      if (x.customerId) found = (await fetch(`/api/owner/customers?id=${x.customerId}&brief=1`).then((r) => r.json()).catch(() => null))?.customer ?? null;
      if (!found && digits.length === 10) {
        const list: Customer[] = (await fetch(`/api/owner/customers?q=${digits}`).then((r) => r.json()).catch(() => null))?.customers ?? [];
        found = list.find((c) => (c.phone || "").replace(/\D/g, "").slice(-10) === digits) ?? null;
      }
      if (found) {
        pick(found);
        if (!found.address && x.address) setAddress(x.address);
        if (!found.email && x.email) setEmail(x.email);
      } else {
        setFirst(x.name || ""); setLast(x.lastName || ""); setPhone(x.phone || ""); setAddress(x.address || ""); setEmail(x.email || "");
      }
      // the car they talked about: one they already have with us, or a new one
      if (x.make && x.model) {
        const same = found?.vehicles?.find((v) => (v.make || "").toLowerCase() === x.make!.toLowerCase() && (v.model || "").toLowerCase() === x.model!.toLowerCase() && (!x.year || v.year === x.year));
        if (same) chooseVehicle(same);
        else { setVehicleId("new"); setYear(x.year ? String(x.year) : ""); setMake(x.make); setModel(x.model); setEngine(x.engine || ""); }
      }
      if (x.job && ["oil_change", "seasonal", "parts", "diagnostic", "tires", "rotation"].includes(x.job)) setJob(x.job as JobKind);
      if (x.cars && x.cars > 1) setCars(Math.min(4, x.cars));
      if (x.addons?.length) setAddons(x.addons.filter((a) => ADDONS.some(([k]) => k === a)));
      const note = [x.problem ? `Problem: ${x.problem}` : null, x.notes].filter(Boolean).join(" · ");
      if (note) setNotes(note);
      const day = x.start ? new Date(x.start).toLocaleDateString("en-CA", { timeZone: "America/Halifax" }) : x.date;
      if (day) setDate(day);
      if (x.start || x.time) setWantStart({ start: x.start ?? null, time: x.time ?? null, day: day ?? null });
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function pick(c: Customer) {
    setCustomer(c); setResults([]);
    setFirst(c.first_name || ""); setLast(c.last_name || ""); setPhone(c.phone || ""); setAddress(c.address || "");
    const v = c.vehicles?.[0];
    if (v) chooseVehicle(v); else setVehicleId("new");
  }
  function chooseVehicle(v: Vehicle | null) {
    if (!v) { setVehicleId("new"); setYear(""); setMake(""); setModel(""); setEngine(""); return; }
    setVehicleId(v.id); setYear(String(v.year ?? "")); setMake(v.make || ""); setModel(v.model || ""); setEngine(v.engine || "");
  }
  function startOver() { setCustomer(null); setSearch(""); setFirst(""); setLast(""); setPhone(""); setAddress(""); chooseVehicle(null); }

  // Open times for the chosen day
  useEffect(() => {
    setSlots(null); setTime("");
    fetch(`/api/os/services?date=${date}`).then((r) => r.json()).then((d) => setSeason(d.season)).catch(() => setSeason(null));
    fetch(`/api/os/slots?date=${date}&cars=${cars}&job=${job}&addons=${job === "oil_change" && addons.includes("tires") ? "tires" : ""}${more.length ? `&more=${more.map((x) => `${x.job}:${extraAddons(x).join("+")}`).join(",")}` : ""}`).then((r) => r.json()).then((d) => setSlots(d.slots || [])).catch(() => setSlots([]));
  }, [date, cars, job, addons, more.map((x) => `${x.job}:${x.addons.join("+")}`).join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

  // the time from the call: tap it for them once the open times load (if it's still open)
  useEffect(() => {
    if (!wantStart || !slots) return;
    const s = slots.find((x) => (wantStart.start ? new Date(x.start).getTime() === new Date(wantStart.start).getTime() : x.time === wantStart.time && date === wantStart.day));
    if (s) { setTime(s.time); setWantStart(null); }
  }, [slots]); // eslint-disable-line react-hooks/exhaustive-deps

  // Live price
  const carReady = /^\d{4}$/.test(year) && make.trim() && model.trim();
  useEffect(() => {
    if (!carReady) { setQuote(null); return; }
    const t = setTimeout(async () => {
      setPricing(true);
      const p = new URLSearchParams({ year, make: make.trim(), model: model.trim(), cars: String(cars) });
      if (engine.trim() && engine !== "unsure") p.set("engine", engine.trim());
      p.set("job", job); p.set("date", date);
      if (customer?.id) p.set("customer", customer.id);   // their referral credit shows in the price
      const sent = keepAddons(job, addons);
      if (sent.length) p.set("addons", sent.join(","));
      if ((job === "oil_change" || job === "seasonal") && own) p.set("own", own);
      if (place?.km != null) p.set("km", String(place.km));
      if (family) p.set("family", "1");
      const r = await fetch(`/api/os/quote?${p}`);
      setQuote(await r.json()); setPricing(false);
    }, 600);
    return () => clearTimeout(t);
  }, [year, make, model, engine, addons, own, cars, carReady, job, date, place?.km, customer?.id, family]);

  const startIso = useMemo(() => {
    if (otherTime) return halifaxIso(date, otherTime);
    return slots?.find((s) => s.time === time)?.start || "";
  }, [otherTime, time, slots, date]);

  async function save() {
    setErr("");
    if (!first.trim() || phone.replace(/\D/g, "").length < 10) return setErr("Add their name and a 10-digit phone number.");
    if (!address.trim()) return setErr("Add the address for the job.");
    if (!carReady) return setErr("Add the car: year, make and model.");
    if (otherOn) {
      if (!otherName.trim()) return setErr("Name the job.");
      if (!(Number(special) > 0)) return setErr("Type the price for this job in Special price.");
    } else if (job === "parts" && !addons.filter((a) => a !== "tires").length) return setErr("Pick what they need for the parts visit.");
    for (const x of more) if (!x.year || !x.make || !x.model) return setErr("Finish or remove the extra car.");
    if (!startIso) return setErr("Pick a time.");
    setBusy(true);
    const r = await fetch("/api/owner/book", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        firstName: first.trim(), lastName: last.trim(), phone, address: address.trim(), ...(email.trim() ? { email: email.trim() } : {}), ...(place?.placeId ? { placeId: place.placeId } : {}),
        car: { year: Number(year), make: make.trim(), model: model.trim(), ...(engine.trim() && engine !== "unsure" ? { engine: engine.trim() } : {}) },
        job, addons: otherOn ? [] : keepAddons(job, addons), own: job === "oil_change" || job === "seasonal" ? own || null : null, start: startIso, cars, payMode, notes: [otherOn ? `Job: ${otherName.trim()}` : null, notes.trim()].filter(Boolean).join(" · ") || undefined, ...(otherOn ? { otherJob: otherName.trim(), ...(otherPart.trim() ? { otherPart: otherPart.trim() } : {}) } : {}), ...(referredBy.trim() ? { referredBy: referredBy.trim().slice(0, 80) } : {}),
        priceOverride: !family && special.trim() ? Number(special) : null, ...(family ? { family: true } : {}),
        ...(more.length ? { moreCars: more.map((x) => ({ car: { year: Number(x.year), make: x.make, model: x.model, ...(x.engine && x.engine !== "unsure" ? { engine: x.engine } : {}) }, job: x.job, addons: extraAddons(x),
          own: null, ...(x.vin && x.vin.length === 17 ? { vin: x.vin } : {}), ...(x.job === "diagnostic" && x.problem.trim() ? { notes: `Problem: ${x.problem.trim()}` } : {}) })) } : {}),
        customerId: customer?.id ?? null,
      }),
    });
    const j = await r.json();
    setBusy(false);
    if (!r.ok) return setErr(j.error || "Couldn't save the booking");
    // booked from a call: that call is handled, take it off the list
    if (fromCall?.callId) await fetch("/api/owner/calls", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: fromCall.callId, action: "done" }) }).catch(() => null);
    onClose(j.date);
  }

  const chip = (on: boolean) => ({ background: on ? NAVY : "#fff", color: on ? "#fff" : NAVY, borderColor: on ? NAVY : "#c8d0e0" });

  return (
    <div className="fixed inset-0 z-40 bg-black/40 flex justify-center" onClick={() => onClose()}>
      <div className="w-full max-w-xl md:max-w-3xl lg:max-w-4xl h-full bg-[#eef1f6] flex flex-col" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="New booking">
        <div className="flex items-center justify-between p-4 text-white pt-[max(16px,env(safe-area-inset-top))]" style={{ background: NAVY }}>
          <h2 className="text-2xl font-extrabold" style={{ fontFamily: "var(--font-condensed)" }}>{fromCall ? "Book this person" : "New booking"}</h2>
          <button onClick={() => onClose()} className="h-10 px-3 rounded-lg border border-[#3b4d7a] font-bold text-sm">Cancel</button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4 pb-32">
          {fromCall && (
            <div className="rounded-2xl p-3 text-[15px] leading-snug border" style={{ background: "#fff6dd", borderColor: GOLD }}>
              <strong>Filled in from the call.</strong> Check each part and add anything it didn&apos;t catch (address, car, time).
              {fromCall.summary?.length ? <p className="text-[14px] text-[#4a5878] mt-1">{fromCall.summary.join(" ")}</p> : null}
            </div>
          )}
          {/* 1. Customer */}
          <section className="bg-white rounded-2xl p-4 flex flex-col gap-3">
            <h3 className="font-extrabold text-lg">1. Customer</h3>
            {!customer ? (
              <>
                <label className={lbl}>Search by name or phone
                  <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="e.g. Dorothy or 902 448" className={field} autoFocus />
                </label>
                {results.length > 0 && (
                  <div className="flex flex-col gap-1">
                    {results.map((c) => (
                      <button key={c.id} onClick={() => pick(c)} className="text-left rounded-xl border border-[#c8d0e0] p-3">
                        <span className="font-bold">{[c.first_name, c.last_name].filter(Boolean).join(" ")}</span>
                        <span className="text-sm text-[#4a5878]"> · {c.phone || "no phone"}{c.vehicles?.length ? ` · ${c.vehicles.map((v) => `${v.year ?? ""} ${v.model ?? ""}`.trim()).join(", ")}` : ""}</span>
                      </button>
                    ))}
                  </div>
                )}
                {search.trim().length >= 2 && results.length === 0 && <p className="text-sm text-[#4a5878]">No match. Fill in their details below to add them.</p>}
              </>
            ) : (
              <div className="flex items-center justify-between gap-2 rounded-xl bg-[#eef1f6] p-3">
                <span className="font-bold">Returning customer</span>
                <button onClick={startOver} className="text-sm font-bold underline">Change</button>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <label className={lbl}>First name<input value={first} onChange={(e) => setFirst(e.target.value)} className={field} /></label>
              <label className={lbl}>Last name<input value={last} onChange={(e) => setLast(e.target.value)} className={field} /></label>
            </div>
            <label className={lbl}>Phone{customer && !customer.phone && <span className="font-normal text-[#8a5a00]"> No phone on file, add it and we&apos;ll save it</span>}
              <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="902 555 1234" className={field} style={customer && !phone ? { borderColor: GOLD, borderWidth: 2 } : undefined} /></label>
            <AddressField key={customer?.id ?? "new"} value={address} onChange={setAddress} onPlace={setPlace} label="Job address" placeholder="Start typing the street address" labelClass={lbl} inputClass={field} owner />
          </section>

          {/* 2. Car */}
          <section className="bg-white rounded-2xl p-4 flex flex-col gap-3">
            <h3 className="font-extrabold text-lg">2. Car</h3>
            {customer?.vehicles?.length ? (
              <div className="flex flex-wrap gap-2">
                {customer.vehicles.map((v) => (
                  <button key={v.id} onClick={() => chooseVehicle(v)} className="h-10 px-3 rounded-full border text-sm font-bold" style={chip(vehicleId === v.id)}>
                    {[v.year, v.make, v.model].filter(Boolean).join(" ")}
                  </button>
                ))}
                <button onClick={() => chooseVehicle(null)} className="h-10 px-3 rounded-full border text-sm font-bold" style={chip(vehicleId === "new")}>+ Another car</button>
              </div>
            ) : null}
            <CarPicker year={year} make={make} model={model} onChange={(v) => { setYear(v.year); setMake(v.make); setModel(v.model); if (v.model !== model || v.make !== make || v.year !== year) setEngine(""); }} />
            <div className="grid grid-cols-3 gap-3">
              <label className={lbl}>How many<input value={cars} onChange={(e) => setCars(Math.max(1, Math.min(5, Number(e.target.value.replace(/\D/g, "")) || 1)))} inputMode="numeric" className={field} /></label>
            </div>
            <EnginePicker year={year} make={make} model={model} value={engine} onChange={setEngine} />
            {more.length > 0 && <p className="text-sm text-[#4a5878]">Car 1 above. The job below is for car 1.</p>}
          </section>

          {/* More cars on the same visit */}
          {carReady && (
            <section className="bg-white rounded-2xl p-4 flex flex-col gap-3">
              {more.map((x, i) => <HqExtraCar key={x.key} n={i + 2} value={x} date={date} onPatch={(p) => patchMore(x.key, p)} onRemove={() => setMore((m) => m.filter((y) => y.key !== x.key))} />)}
              {more.length < 3 && <button type="button" onClick={() => setMore((m) => [...m, newExtra()])} className="h-12 rounded-xl border-2 border-dashed font-bold" style={{ borderColor: NAVY }}>+ Add a different car to this visit</button>}
              {more.length > 0 && <p className="text-sm text-[#4a5878]">Done back to back, one travel fee. Same car more than once (a fleet of the same van)? Use &ldquo;How many&rdquo; above.</p>}
            </section>
          )}

          {/* 3. Job */}
          <section className="bg-white rounded-2xl p-4 flex flex-col gap-3">
            <h3 className="font-extrabold text-lg">3. Job</h3>
            <div className="grid grid-cols-2 gap-2">
              {([["oil_change", "Oil change"], ["seasonal", "Seasonal package"], ["tires", "Tire change"], ["rotation", "Tire rotation"], ["parts", "Parts only"], ["diagnostic", "Diagnostic"]] as const).map(([k, n]) => (
                <button key={k} onClick={() => { setOtherOn(false); setJob(k); }} className="h-11 rounded-lg border text-sm font-bold" style={chip(job === k && !otherOn)}>{n}</button>
              ))}
              <button onClick={() => { setOtherOn(true); setJob("parts"); }} className="h-11 rounded-lg border text-sm font-bold" style={chip(otherOn)}>Other job</button>
            </div>
            {otherOn && (
              <div className="flex flex-col gap-2">
                <input value={otherName} onChange={(e) => setOtherName(e.target.value)} placeholder="What's the job? (e.g. brake pads front)" className={field} />
                <input value={otherPart} onChange={(e) => setOtherPart(e.target.value.toUpperCase())} placeholder="Part number, if you have it (the receipt sets the profit)" className={field} />
                <p className="text-sm text-[#4a5878]">Type the price for this job in Special price below. The visit fee is not added.</p>
              </div>
            )}
            {job === "seasonal" && (
              <p className="text-sm text-[#4a5878]">Oil change + tire change on rims, $15 off.{!season && <span className="text-[#8a5a00] font-semibold"> Out of season on this day: customers can&apos;t book it online, but you can.</span>}</p>
            )}
            {job === "diagnostic" && <p className="text-sm text-[#4a5878]">$100 to find the problem. Any repair is quoted after.</p>}
            {job === "tires" && <p className="text-sm text-[#4a5878]">Tires already on rims: sedan ${TIRE_CHANGE.Sedan}, SUV ${TIRE_CHANGE["SUV/Crossover"]}, large SUV ${TIRE_CHANGE["Large SUV"]}, truck ${TIRE_CHANGE.Truck}, sports car ${TIRE_CHANGE["Sports Car"]}.</p>}
            {job === "rotation" && <p className="text-sm text-[#4a5878]">Tire rotation: ${ROTATION.Sedan}.</p>}
            {!otherOn && (
              <>
                {!otherOn && <p className="text-sm font-semibold">{job === "parts" ? "What do they need? ($50 visit + parts)" : "Add-ons"}</p>}
                <div className="flex flex-wrap gap-2">
                  {ADDONS.filter(([k]) => addonsFor(job).includes(k)).map(([k, n]) => (
                    <button key={k} onClick={() => setAddons((a) => a.includes(k) ? a.filter((x) => x !== k) : [...a, k])} className="h-10 px-3 rounded-full border text-sm font-bold" style={chip(addons.includes(k))}>{n}</button>
                  ))}
                </div>
              </>
            )}
            {(job === "oil_change" || job === "seasonal") && (
              <>
                <p className="text-sm font-semibold">Customer supplies</p>
                <div className="flex flex-wrap gap-2">
                  {([["", "Nothing"], ["both", "Oil + filter"], ["oil", "Oil only"], ["filter", "Filter only"]] as const).map(([k, n]) => (
                    <button key={k} onClick={() => setOwn(k)} className="h-10 px-3 rounded-full border text-sm font-bold" style={chip(own === k)}>{n}</button>
                  ))}
                </div>
              </>
            )}
          </section>

          {/* 4. Time */}
          <section className="bg-white rounded-2xl p-4 flex flex-col gap-3">
            <h3 className="font-extrabold text-lg">4. Time</h3>
            <label className={lbl}>Day<input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={field} /></label>
            {slots === null ? <p className="text-sm text-[#4a5878]">Checking open times…</p> : slots.length ? (
              <div className="grid grid-cols-4 gap-2">
                {slots.map((s) => (
                  <button key={s.time} onClick={() => { setTime(s.time); setOtherTime(""); }} className="h-11 rounded-lg border text-sm font-bold" style={chip(time === s.time && !otherTime)}>{s.label.replace(" ", " ")}</button>
                ))}
              </div>
            ) : <p className="text-sm text-[#4a5878]">No open times in your usual hours this day.</p>}
            <label className={lbl}>Or another time (outside usual hours)
              <input type="time" value={otherTime} onChange={(e) => setOtherTime(e.target.value)} className={field} />
            </label>
          </section>

          {/* 5. Payment + price */}
          <section className="bg-white rounded-2xl p-4 flex flex-col gap-3">
            <h3 className="font-extrabold text-lg">5. Price</h3>
            {!carReady ? <p className="text-sm text-[#4a5878]">Add the car to see the price.</p> : pricing || !quote ? (
              <p className="text-sm text-[#4a5878]">Working out the price…{job === "oil_change" || job === "seasonal" ? " (a car we've never done takes up to 20 seconds the first time)" : ""}</p>
            ) : quote.error ? <p className="text-sm text-red-700">{quote.error}</p> : (
              <div className="flex flex-col gap-1 text-[15px]">
                {quote.spec && <SpecCard spec={quote.spec} engine={engine.trim() && engine !== "unsure" ? engine.trim() : null} />}
                {quote.lines.map((l, i) => <div key={i} className="flex justify-between gap-3"><span className="text-[#4a5878]">{l.label}</span><span>${l.amount.toFixed(2)}</span></div>)}
                {more.filter((x) => x.quote).map((x) => <div key={x.key} className="flex justify-between gap-3"><span className="text-[#4a5878]">{extraName(x)}</span><span>${x.quote!.subtotal.toFixed(2)}</span></div>)}
                <div className="flex justify-between font-bold"><span>Total with HST{more.length ? ` (${more.length + 1} cars)` : ""}</span><span>${(quote.total + more.reduce((t, x) => t + (x.quote?.total ?? 0), 0)).toFixed(2)}</span></div>
              </div>
            )}
            <label className="flex items-start gap-2 text-[15px] font-semibold">
              <input type="checkbox" checked={family} onChange={(e) => setFamily(e.target.checked)} className="w-5 h-5 mt-0.5" />
              <span>Family price<span className="block text-sm font-normal text-[#4a5878]">Just the oil, filter and any add-on parts at what we paid, plus $1 of supplies. No labour, no gas. Parts before tax with HST on top, so they pay about what the parts cost us.</span></span>
            </label>
            {family && quote?.family && (
              <div className="rounded-xl border-2 p-3 flex flex-col gap-1 text-[15px]" style={{ borderColor: GOLD, background: "#fff6dd" }}>
                {quote.family.lines.map((l, i) => <div key={i} className="flex justify-between gap-3"><span className="text-[#4a5878]">{l.label}</span><span>${l.amount.toFixed(2)}</span></div>)}
                <div className="flex justify-between font-extrabold text-lg"><span>Family total</span><span>${quote.family.total.toFixed(2)}</span></div>
                <p className="text-sm font-semibold text-[#1d6b3a]">${Math.max(0, quote.total - quote.family.total).toFixed(2)} off the regular ${quote.total.toFixed(2)}{more.length ? " (first car; the other cars get the family price too)" : ""}</p>
                {quote.family.missing.length > 0 && <p className="text-sm font-semibold text-[#9b1c1c]">Missing {quote.family.missing.join(" and ")}, so it&apos;ll be booked at the regular price. Fix the oil first.</p>}
              </div>
            )}
            {!family && <label className={lbl}>Special price before HST (optional)
              <input value={special} onChange={(e) => setSpecial(e.target.value.replace(/[^0-9.]/g, ""))} inputMode="decimal" placeholder="Leave empty for the normal price" className={field} />
            </label>}
            <div className="flex gap-2">
              {([["after", "Pays after"], ["online", "Already paid"]] as const).map(([k, n]) => (
                <button key={k} onClick={() => setPayMode(k)} className="h-10 px-3 rounded-full border text-sm font-bold" style={chip(payMode === k)}>{n}</button>
              ))}
            </div>
            {!customer && <label className={lbl}>Referred by (optional)<input value={referredBy} onChange={(e) => setReferredBy(e.target.value)} placeholder="Their phone number gives them $5 off automatically" className="h-12 rounded-xl border border-[#c8d0e0] px-3 text-base" /></label>}
            <label className={lbl}>Notes (optional)<textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="Gate code, parks on the street…" className="rounded-xl border border-[#c8d0e0] p-3 text-base" /></label>
          </section>
        </div>

        <div className="fixed bottom-0 inset-x-0 z-50 bg-white border-t border-[#dde3ee] p-3 pb-[max(12px,env(safe-area-inset-bottom))]">
          <div className="max-w-xl md:max-w-3xl lg:max-w-4xl mx-auto flex flex-col gap-2">
            {err && <p className="text-sm text-red-700" role="alert">{err}</p>}
            <button onClick={save} disabled={busy} className="h-13 py-3.5 rounded-xl font-extrabold text-base disabled:opacity-60" style={{ background: GOLD, color: NAVY }}>
              {busy ? "Saving…" : "Book it"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
