"use client";
import { tag } from "@/lib/os/store-tag";
// Finish a job: odometer, quick check, what was used, extras, who did it, payment, receipt.
import { useEffect, useMemo, useRef, useState } from "react";
import SnapRead from "@/components/SnapRead";

const NAVY = "#0d1b3e", GOLD = "#f2b01e", LINE = "#c8d0e0";
type Line = { label: string; amount: number };
type Ctx = {
  stores?: Record<string, string>;
  booking: { id: string; status: string; starts_at: string; address: string | null; pay_mode: string; quote_breakdown: { lines?: Line[] } | null;
    services: { job?: string; own?: string | null } | null; cars: number; paid_at: string | null };
  customer: { first_name: string | null; last_name: string | null; phone: string | null; email: string | null } | null;
  vehicle: { year: number | null; make: string | null; model: string | null; engine?: string | null; last_km: number | null; vin: string | null;
    vehicle_specs: { oil_grade: string; capacity_l: number; oil_filter_part: string | null; oil_spec?: string | null; engine?: string | null; fuel?: string | null; wix_filter?: string | null } | null } | null;
  job: { receipt_no: number; total: number; tip?: number | null; late_fee?: number | null; late_interest?: number | null; bill_due_at?: string | null; payment_method: string | null; receipt_sent_at: string | null; imported_from?: string | null; done_at?: string | null; revenue?: number | null; customer_note?: string | null } | null;
  paid: number; payOnline: boolean;
  planId?: string | null;
  group?: { cars: { bookingId: string; car: string; done: boolean }[]; index: number; open: number; othersOwed: number; othersTotal: number; allTotal: number; allOwed: number } | null;   // several cars, one visit
};
const CHECKS: [string, string][] = [
  ["coolant", "Coolant"], ["brake_fluid", "Brake fluid"], ["washer_fluid", "Washer fluid"], ["engine_filter", "Engine air filter"],
  ["cabin_filter", "Cabin air filter"], ["wipers", "Wipers"], ["tires", "Tires"], ["lights", "Lights"],
];
const PAY: [string, string][] = [["card_terminal", "Card"], ["cash", "Cash"], ["etransfer", "E-transfer"], ["card_online", "Paid online"], ["bill", "Pay later: send bill"]];
const money = (n: number) => `${n < 0 ? "−" : ""}$${Math.abs(n).toFixed(2)}`;
const field = "h-12 rounded-xl border px-3 text-base w-full bg-white";

export default function JobSheet(props: { bookingId: string; owner: string; onClose: (changed: boolean) => void }) {
  // several cars on one visit: finishing a car moves straight on to the next one (a fresh form each time)
  const [bid, setBid] = useState(props.bookingId); const [changed, setChanged] = useState(false);
  return <OneCar key={bid} bookingId={bid} owner={props.owner} onClose={(c) => props.onClose(c || changed)} onNext={(id) => { setChanged(true); setBid(id); }} />;
}

function OneCar({ bookingId, owner, onClose, onNext }: { bookingId: string; owner: string; onClose: (changed: boolean) => void; onNext: (bookingId: string) => void }) {
  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [next, setNext] = useState<{ id: string; car: string; left: number } | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string>("");
  // form
  const [km, setKm] = useState("");
  const [vin, setVin] = useState("");
  const [vinNote, setVinNote] = useState<{ text: string; changed: boolean } | null>(null);
  const vinChecked = useRef("");
  const [grade, setGrade] = useState(""); const [litres, setLitres] = useState(""); const [filter, setFilter] = useState("");
  const [checks, setChecks] = useState<Record<string, "ok" | "soon" | "now">>(Object.fromEntries(CHECKS.map(([k]) => [k, "ok"])));
  const [extras, setExtras] = useState<{ label: string; amount: string }[]>([]);
  // who did it: the owners, plus whoever is signed in (a technician gets their own name, picked already)
  const people: [string, string][] = [["both", "Both"], ["mathew", "Mathew"], ["harsh", "Harsh"], ...(["both", "mathew", "harsh"].includes(owner) ? [] : [[owner, owner[0].toUpperCase() + owner.slice(1)] as [string, string]])];
  const [doneBy, setDoneBy] = useState<string>(["both", "mathew", "harsh"].includes(owner) ? "both" : owner);
  const [notes, setNotes] = useState(""); const [custNote, setCustNote] = useState("");
  const [pay, setPay] = useState<string>(""); const [tip, setTip] = useState(""); const [fixing, setFixing] = useState(false); const [txnId, setTxnId] = useState("");
  const [email, setEmail] = useState("");
  const [loaded, setLoaded] = useState(false); const [restored, setRestored] = useState(false);

  // a full VIN (typed or snapped): read it and fix the car if it was booked wrong, then show the right oil and filter
  useEffect(() => {
    if (!ctx || ctx.job || !ctx.vehicle || vin.length !== 17 || vin === vinChecked.current || vin === (ctx.vehicle.vin || "")) return;
    vinChecked.current = vin;
    fetch("/api/owner/job", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "vin", bookingId, vin }) })
      .then((r) => r.json()).then(async (j) => {
        if (!j?.note) return;
        setVinNote({ text: j.note, changed: !!j.changed });
        if (j.changed) {   // the car changed: load its oil and filter
          const c: Ctx = await fetch(`/api/owner/job?booking=${bookingId}`).then((r) => r.json());
          setCtx(c);
          const s = c.vehicle?.vehicle_specs;
          if (s) { setGrade(s.oil_grade); setLitres(String(Number(s.capacity_l) * (c.booking.cars || 1))); setFilter(s.oil_filter_part || ""); }
        }
      }).catch(() => null);
  }, [vin, ctx, bookingId]);

  useEffect(() => {
    fetch(`/api/owner/job?booking=${bookingId}`).then((r) => r.json()).then((c: Ctx) => {
      setCtx(c);
      const s = c.vehicle?.vehicle_specs;
      if (s) { setGrade(s.oil_grade); setLitres(String(Number(s.capacity_l) * (c.booking.cars || 1))); setFilter(s.oil_filter_part || ""); }
      setEmail(c.customer?.email || ""); setVin(c.vehicle?.vin || ""); setCustNote(c.job?.customer_note || "");
      if (!(c.booking.quote_breakdown?.lines ?? []).length) setExtras([{ label: "Oil change", amount: "" }]);
      if (c.booking.pay_mode === "online" && !c.paid) setPay("card_online");   // you marked it "Already paid" when booking
      // what was typed before the form was closed by mistake (kept on this phone until the job is finished)
      if (!c.job) {
        // the newest of what this device kept and what any other device saved (the iPad died, carry on on the Samsung)
        const here = readDraft(bookingId), there = (c as Ctx & { draft?: Draft | null }).draft ?? null;
        const d = here && there ? ((here.at ?? 0) >= (there.at ?? 0) ? here : there) : here ?? there;
        if (d) {
          if (d.km != null) setKm(d.km); if (d.vin != null) setVin(d.vin); // the oil and filter come from the car's own spec (an old draft must not put back the oil the car no longer uses)
          if (!c.vehicle?.vehicle_specs) { if (d.grade != null) setGrade(d.grade); if (d.litres != null) setLitres(d.litres); if (d.filter != null) setFilter(d.filter); } if (d.checks) setChecks(d.checks); if (d.extras) setExtras(d.extras); if (d.doneBy) setDoneBy(d.doneBy);
          if (d.notes != null) setNotes(d.notes); if (d.custNote != null) setCustNote(d.custNote); if (d.pay != null) setPay(d.pay); if (d.tip != null) setTip(d.tip); if (d.email != null) setEmail(d.email);
          setRestored(true);
        }
      }
      setLoaded(true);
    }).catch(() => setErr("Couldn't load this job"));
  }, [bookingId]);
  // save as you type (only once the job has loaded, so the empty form never overwrites a saved one)
  useEffect(() => {
    if (!loaded || ctx?.job) return;
    const d = { km, vin, grade, litres, filter, checks, extras, doneBy, notes, custNote, pay, tip, email };
    writeDraft(bookingId, d);
    // and on our side, a moment after typing stops, so another phone or tablet opens the job with it filled in
    const t = setTimeout(() => {
      fetch("/api/owner/job", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bookingId, action: "draft", draft: d }) }).catch(() => null);
    }, 800);
    return () => clearTimeout(t);
  }, [loaded, ctx?.job, bookingId, km, vin, grade, litres, filter, checks, extras, doneBy, notes, custNote, pay, tip, email]);

  const withOil = !ctx?.booking.services?.job || ["oil_change", "seasonal"].includes(ctx.booking.services.job || "");
  const lines: Line[] = useMemo(() => [
    ...(ctx?.booking.quote_breakdown?.lines ?? []),
    ...extras.filter((e) => e.label.trim() && e.amount.trim() && !isNaN(Number(e.amount))).map((e) => ({ label: e.label.trim(), amount: Number(e.amount) })),
  ], [ctx, extras]);
  const subtotal = Math.round(lines.reduce((t, l) => t + l.amount, 0) * 100) / 100;
  const hst = Math.round(subtotal * 14) / 100;
  const total = Math.round((subtotal + hst) * 100) / 100;
  const g = ctx?.group ?? null;
  const notLastCar = !!g && !ctx?.job && g.open > 0;                // payment comes after the last car of the visit
  const others = g && !notLastCar ? g.othersOwed : 0;              // the visit's other cars, still to pay with this one
  const prepaid = ctx && !ctx.job ? ctx.paid : 0;                    // paid online when they booked
  const balance = Math.max(0, Math.round((total - prepaid + others) * 100) / 100);
  const late = ctx?.job ? Number(ctx.job.late_fee ?? 0) + Number(ctx.job.late_interest ?? 0) : 0;   // a late pay-later bill
  const owedAfter = ctx?.job ? (g ? g.allOwed : Math.max(0, Math.round((Number(ctx.job.total) + late - (ctx.paid - Number(ctx.job.tip ?? 0))) * 100) / 100)) : 0;
  const shownTotal = ctx?.job && g ? g.allTotal : Number(ctx?.job?.total ?? 0);
  const fleetJob = ctx?.booking.pay_mode === "fleet_invoice";   // billed on the fleet's invoice
  // Finishing with nothing picked used to send nothing at all (no bill, no receipt): make them choose
  const needPay = !!ctx && !fleetJob && !notLastCar && !pay && balance > 0;
  const payChoices: [string, string][] = [...(prepaid > 0 ? PAY.filter(([k]) => k !== "card_online") : PAY), ...(ctx?.planId ? [["plan", "On next plan bill"] as [string, string]] : [])];

  const [canForce, setCanForce] = useState(false);
  async function post(body: object) {
    setBusy(true); setErr("");
    const r = await fetch("/api/owner/job", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bookingId, ...body }) });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok || j.ok === false) { setErr(j.error || "Something went wrong"); return null; }
    return j;
  }

  const receiptMsg = (rc?: { sent: boolean; reason?: string; by?: string } | null) =>
    !rc ? "" : rc.sent ? (rc.by === "text" ? " Receipt texted to them (no email on file)." : ` Receipt emailed${email ? ` to ${email}` : ""}.`) : rc.reason === "no email on file" ? " No email or phone on file, so no receipt was sent."
      : rc.reason === "waiting for payment" ? " The receipt goes out when you mark it paid." : ` Receipt not sent (${rc.reason}).`;

  async function finish() {
    const v = vin.trim().toUpperCase().replace(/\s/g, "");
    if (v && !/^[A-HJ-NPR-Z0-9]{17}$/.test(v)) return setErr("A VIN is 17 letters and numbers (no I, O or Q). Check it, or leave it empty.");
    if (withOil && km && Number(km) < (ctx?.vehicle?.last_km ?? 0)) return setErr(`That's less than last time (${ctx?.vehicle?.last_km?.toLocaleString()} km). Check the odometer.`);
    const j = await post({
      action: "finish", km: km ? Number(km.replace(/\D/g, "")) : null, vin: vin.trim() || null,
      oilGrade: withOil ? grade || null : null, oilLitres: withOil && litres ? Number(litres) : null, filterPart: withOil ? filter || null : null,
      inspection: withOil ? Object.fromEntries(Object.entries(checks).map(([k, v]) => [k, { status: v }])) : undefined,
      extraLines: lines.slice((ctx?.booking.quote_breakdown?.lines ?? []).length), doneBy, notes: notes || undefined, customerNote: custNote.trim() || undefined,
      payMethod: pay && pay !== "bill" && pay !== "plan" ? pay : null, tip: pay && pay !== "bill" && pay !== "plan" && Number(tip) > 0 ? Number(tip) : null, email: email.trim() || null, sendReceipt: true, bill: pay === "bill", planBill: pay === "plan",
    });
    if (j) clearDraft(bookingId);
    const stockLine = (j?.stock ?? []).length ? ` Stock: ${j.stock.join(". ")}.` : "";
    if (j?.partial) { setNext({ id: j.nextBookingId, car: j.nextCar, left: j.carsLeft }); setResult(`Car done (${money(j.total)}). Next: ${j.nextCar}. Payment, the receipt and the texts come after the last car.${stockLine}`); return; }
    const paidLine = j?.prepaid > 0 ? (j.refund > 0 ? `, paid online. They paid ${money(j.refund)} too much, refund it in Converge` : balance > 0 && !pay ? `, ${money(balance)} still owed` : ", paid online") : pay ? ", paid" : ", not paid yet";
    const billLine = pay === "bill" ? ` Bill sent: ${[j?.receipt?.sent ? "emailed" : null, j?.billText?.sent ? "texted the pay link" : null].filter(Boolean).join(" and ") || "nothing went out (no email or texts on file), send the pay link from the job later"}. It's marked paid by itself when they pay online, or when the e-transfer shows on the bank statement.` : "";
    if (j && pay === "plan") { setResult(`Job done. Receipt #${j.receiptNo}. ${j.planBilled ? `${money(j.planBilled)} goes on their next maintenance plan bill, nothing to pay today. When that bill is paid, this job is marked paid.` : "Nothing was owed, so nothing went on the plan bill."}`); return; }
    if (j) setResult(`Job done${j.cars > 1 ? ` (${j.cars} cars)` : ""}. Receipt #${j.receiptNo}, ${money(j.total)}${pay === "bill" ? ", not paid yet." + billLine : paidLine + "." + receiptMsg(j.receipt)}${
      j.reviewText ? (j.reviewText.sent ? " Review text sent." : j.reviewText.status === "not_set_up" ? " Review text not sent (texting isn't set up yet)." : " Review text failed, check the number.") : ""}${stockLine}`);
  }
  async function markPaid() {
    if (!pay) return setErr("Pick how they paid");
    const j = await post({ action: "pay", method: pay, tip: Number(tip) > 0 ? Number(tip) : 0, email: email.trim() || null });
    if (j) setResult(`Marked paid.${receiptMsg(j.receipt)}`);
  }
  async function claim(force = false) {
    if (!txnId.trim()) return setErr("Paste the transaction ID from Converge");
    setCanForce(false);
    setBusy(true); setErr("");
    const r = await fetch("/api/owner/job", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bookingId, action: "claim", txnId: txnId.trim(), force }) });
    const j = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok || j.ok === false) { setErr(j.error || "Something went wrong"); setCanForce(!!j.canForce); return; }
    setResult(force ? "Marked paid by card. The receipt went out." : `Card payment found in Converge${j.amount ? ` (${money(j.amount)})` : ""} and marked paid. The receipt went out.`);
  }
  async function sendPayLink() {
    const j = await post({ action: "paylink" });
    if (j) setResult(j.sms?.sent ? "Pay link texted. You'll get a notice when they pay." : j.sms?.status === "not_set_up" ? "Texting isn't set up yet, so the pay link wasn't sent." : j.sms?.status === "opted_out" ? "They turned texts off, so the link wasn't sent." : `The text didn't go through${j.sms?.error ? `: ${String(j.sms.error).slice(0, 140)}` : j.sms?.status ? ` (${j.sms.status})` : ""}. Check the number on their customer page.`);
  }
  async function resend() {
    const j = await post({ action: "resend", email: email.trim() || null, ...(custNote.trim() ? { customerNote: custNote.trim() } : {}) });
    if (j) setResult(receiptMsg(j.receipt).trim() || "Done.");
  }

  const chip = (on: boolean) => ({ background: on ? NAVY : "#fff", color: on ? "#fff" : NAVY, borderColor: on ? NAVY : LINE });
  const checkColor = { ok: "#dff3e6", soon: "#fff6dd", now: "#fde2e1" } as const;
  const name = [ctx?.customer?.first_name, ctx?.customer?.last_name].filter(Boolean).join(" ");
  const car = [ctx?.vehicle?.year, ctx?.vehicle?.make, ctx?.vehicle?.model].filter(Boolean).join(" ");
  const finished = !!ctx?.job;
  const fromSheet = ctx?.job?.imported_from === "job_tracker";   // logged in the old Job Tracker sheet

  return (
    <div className="fixed inset-0 z-40 bg-black/40 flex justify-center" onClick={() => onClose(!!result)}>
      <div className="w-full max-w-xl md:max-w-3xl lg:max-w-4xl h-full bg-[#eef1f6] flex flex-col" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Job">
        <div className="flex items-center justify-between gap-3 p-4 text-white pt-[max(16px,env(safe-area-inset-top))]" style={{ background: NAVY }}>
          <div className="min-w-0">
            <h2 className="text-2xl font-extrabold truncate" style={{ fontFamily: "var(--font-condensed)" }}>{name || "Job"}</h2>
            <p className="text-sm text-[#c9d3ea] truncate">{g ? `Car ${g.index + 1} of ${g.cars.length}: ` : ""}{car}{ctx?.booking.address ? ` · ${ctx.booking.address}` : ""}</p>
          </div>
          <button onClick={() => onClose(!!result)} className="h-10 px-3 rounded-lg border border-[#3b4d7a] font-bold text-sm shrink-0">Close</button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-4 pb-36">
          {!ctx && !err && <p className="text-center text-[#4a5878] py-10">Loading…</p>}

          {result && (
            <div className="rounded-2xl p-4 flex flex-col gap-3" style={{ background: "#dff3e6", border: "1px solid #9fd3b2" }} role="status">
              <p className="font-bold text-[17px] text-[#1d6b3a]">{result}</p>
              {next ? <button onClick={() => onNext(next.id)} className="h-12 rounded-lg font-extrabold" style={{ background: GOLD, color: NAVY }}>Next car: {next.car}</button>
                : <button onClick={() => onClose(true)} className="h-11 rounded-lg font-extrabold" style={{ background: NAVY, color: "#fff" }}>Back to calendar</button>}
            </div>
          )}

          {ctx && fromSheet && !result && (
            <section className="bg-white rounded-2xl p-4 flex flex-col gap-3">
              <h3 className="font-extrabold text-lg">Already in your Job Tracker</h3>
              <p className="text-[15px]">This job was logged in the sheet{ctx.job!.done_at ? ` on ${new Date(String(ctx.job!.done_at)).toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: "America/Halifax" })}` : ""}{ctx.job!.revenue != null ? ` for ${money(Number(ctx.job!.revenue))}` : ""}. It&apos;s already counted in Money, so there&apos;s nothing to finish or charge here.</p>
              <button onClick={async () => { const j = await post({ action: "close" }); if (j) setResult("Closed. It's marked done on the calendar."); }} disabled={busy}
                className="h-12 rounded-xl font-extrabold disabled:opacity-60" style={{ background: GOLD, color: NAVY }}>{busy ? "Saving…" : "Mark it done on the calendar"}</button>
            </section>
          )}

          {ctx && finished && !fromSheet && !result && (
            <section className="bg-white rounded-2xl p-4 flex flex-col gap-3">
              <h3 className="font-extrabold text-lg">Receipt #{ctx.job!.receipt_no} · {money(shownTotal)}{g ? ` · ${g.cars.length} cars` : ""}</h3>
              {fleetJob ? <p className="font-semibold">On the fleet&apos;s invoice{ctx.job!.payment_method === "invoice" ? " (invoiced)" : " (not invoiced yet)"}.</p> : owedAfter <= 0 ? <p className="font-semibold text-[#1d6b3a]">Paid{ctx.job!.payment_method ? ` (${PAY.find(([k]) => k === ctx.job!.payment_method)?.[1] ?? ctx.job!.payment_method})` : ""}</p> : (
                <>
                  <p className="font-semibold text-[#8a5a00]">{late > 0 ? `${money(owedAfter)} owed, including ${money(late)} in late charges.` : owedAfter < shownTotal ? `${money(owedAfter)} still owed (${money(shownTotal - owedAfter)} paid).` : ctx.job!.bill_due_at ? `Bill sent, due ${new Date(ctx.job!.bill_due_at).toLocaleString("en-CA", { timeZone: "America/Halifax", weekday: "short", hour: "numeric", minute: "2-digit" })}.` : "Not paid yet."} How did they pay?</p>
                  <div className="grid grid-cols-2 gap-2">{PAY.filter(([k]) => k !== "bill").map(([k, n]) => <button key={k} onClick={() => setPay(k)} className="h-11 rounded-lg border font-bold text-sm" style={chip(pay === k)}>{n}</button>)}</div>
                  {pay && <TipBox tip={tip} setTip={setTip} total={owedAfter} />}
                  {pay === "card_online" && (
                    <div className="flex flex-col gap-2 rounded-lg bg-[#f4f6fa] p-2">
                      <label className="flex flex-col gap-1 text-sm font-semibold">Converge transaction ID <span className="font-normal text-xs text-[#4a5878]">They paid by card on the link but it still shows unpaid? In Converge, open the payment and copy its Transaction ID. HQ checks it and records the right amount and tip.</span>
                        <input id="job-txn" value={txnId} onChange={(e) => setTxnId(e.target.value)} placeholder="e.g. 071126O74-2726321D-..." autoCapitalize="characters" className={field} style={{ borderColor: LINE }} /></label>
                      <button onClick={() => claim()} disabled={busy || !txnId.trim()} className="h-11 rounded-lg font-bold text-sm disabled:opacity-50" style={{ background: NAVY, color: "#fff" }}>Check with Converge and mark paid</button>
                      {canForce && <button onClick={() => claim(true)} disabled={busy} className="h-11 rounded-lg border-2 font-bold text-sm" style={{ borderColor: NAVY }}>I see it approved in Converge: mark paid</button>}
                    </div>
                  )}
                  {ctx.customer?.phone && (
                    <button onClick={sendPayLink} disabled={busy} className="h-11 rounded-lg border font-bold text-sm disabled:opacity-60" style={{ borderColor: LINE }}>Or text them a link to pay online</button>
                  )}
                </>
              )}
              {!fleetJob && owedAfter <= 0 && ctx.paid > 0 && !ctx.job!.imported_from && (fixing ? (
                <div className="flex flex-col gap-2 rounded-xl border-2 p-3" style={{ borderColor: NAVY }}>
                  <p className="font-bold">Fix the payment</p>
                  <div className="grid grid-cols-2 gap-2">{PAY.filter(([k]) => k !== "bill").map(([k, n]) => <button key={k} type="button" onClick={() => setPay(k)} className="h-11 rounded-lg border font-bold text-sm" style={chip(pay === k)}>{n}</button>)}</div>
                  <TipBox tip={tip} setTip={setTip} total={shownTotal} />
                  <div className="grid grid-cols-2 gap-2">
                    <button type="button" onClick={() => setFixing(false)} className="h-11 rounded-lg border font-bold bg-white" style={{ borderColor: LINE }}>Cancel</button>
                    <button type="button" disabled={busy} onClick={async () => {
                      const j = await post({ action: "fixPay", method: pay || null, tip: Number(tip) || 0 });
                      if (j) { setFixing(false); setResult(`Payment fixed. Tip ${money(j.oldTip)} → ${money(j.tip)}, paid by ${PAY.find(([k]) => k === j.method)?.[1] ?? j.method}. Money and the receipt now show this. Open the job again and tap "Send receipt again" if they should get the fixed one.`); }
                    }} className="h-11 rounded-lg font-extrabold disabled:opacity-60" style={{ background: GOLD, color: NAVY }}>{busy ? "Saving…" : "Save"}</button>
                  </div>
                </div>
              ) : (
                <button type="button" onClick={() => { setPay(ctx.job!.payment_method || ""); setTip(Number(ctx.job!.tip ?? 0) > 0 ? String(Number(ctx.job!.tip)) : ""); setFixing(true); }}
                  className="self-start h-10 px-3 rounded-lg border font-bold text-sm" style={{ borderColor: LINE }}>Fix payment (tip or how they paid){Number(ctx.job!.tip ?? 0) > 0 ? ` · tip ${money(Number(ctx.job!.tip))}` : ""}</button>
              ))}
              {!fleetJob && owedAfter <= 0 && <label className="flex flex-col gap-1 text-sm font-semibold">Note for the customer <span className="font-normal text-xs text-[#4a5878]">Added to their receipt when you send it again</span>
                <textarea value={custNote} onChange={(e) => setCustNote(e.target.value)} rows={2} placeholder="e.g. Front tires are getting bald" className="rounded-xl border p-3 text-base" style={{ borderColor: LINE }} /></label>}
              {!fleetJob && <label className="flex flex-col gap-1 text-sm font-semibold">Customer email<input value={email} onChange={(e) => setEmail(e.target.value)} type="email" placeholder="For the receipt" className={field} style={{ borderColor: LINE }} /></label>}
              {fleetJob ? <a href="/owner/fleets" className="h-12 rounded-xl border font-bold flex items-center justify-center no-underline text-[#0d1b3e]" style={{ borderColor: LINE }}>Go to Fleets to invoice it</a> : owedAfter > 0
                ? <button onClick={markPaid} disabled={busy} className="h-12 rounded-xl font-extrabold disabled:opacity-60" style={{ background: GOLD, color: NAVY }}>{busy ? "Saving…" : "Mark paid and send receipt"}</button>
                : <button onClick={resend} disabled={busy} className="h-12 rounded-xl border font-bold disabled:opacity-60" style={{ borderColor: LINE }}>{busy ? "Sending…" : ctx.job!.receipt_sent_at ? "Send receipt again" : "Send receipt"}</button>}
            </section>
          )}

          {ctx && !finished && !result && (
            <>
              <section className="bg-white rounded-2xl p-4 flex flex-col gap-3">
                <h3 className="font-extrabold text-lg">The car</h3>
                <div className="flex flex-col gap-1 text-sm font-semibold">
                  <label htmlFor="job-km">Odometer (km)</label>
                  <div className="flex flex-wrap gap-2">
                    <input id="job-km" value={km} onChange={(e) => setKm(e.target.value.replace(/[^\d]/g, ""))} inputMode="numeric" placeholder={ctx.vehicle?.last_km ? `Last time: ${ctx.vehicle.last_km.toLocaleString()} km` : "e.g. 84210"} className={`${field} flex-1 min-w-0`} style={{ borderColor: LINE }} />
                    <SnapRead kind="odometer" onRead={(r) => r.km && setKm(String(r.km))} />
                  </div>
                </div>
                <div className="flex flex-col gap-1 text-sm font-semibold">
                  <label htmlFor="job-vin">VIN (optional, prints on the receipt for warranty)</label>
                  <div className="flex flex-wrap gap-2">
                    <input id="job-vin" value={vin} onChange={(e) => setVin(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 17))} autoCapitalize="characters"
                      placeholder="17 characters, windshield" className={`${field} flex-1 min-w-0 font-mono tracking-wide`} style={{ borderColor: LINE }} />
                    <SnapRead kind="vin" onRead={(r) => r.vin && setVin(r.vin)} />
                  </div>
                  {vinNote && <p className="rounded-lg p-2 text-sm font-semibold" style={vinNote.changed ? { background: "#fff6dd", color: "#7a4b00" } : { background: "#dff3e6", color: "#1d6b3a" }}>{vinNote.text}</p>}
                </div>
                {withOil && ctx.vehicle?.vehicle_specs && (() => { const sp = ctx.vehicle!.vehicle_specs!; return (
                  <p className="rounded-lg bg-[#f4f6fa] px-3 py-2 text-[14px] leading-snug">
                    <strong>Spec:</strong> {ctx.vehicle!.engine || sp.engine || "engine not on file"}{sp.fuel === "diesel" ? " diesel" : ""} · {sp.oil_grade.replace(/^Euro /, "")} {sp.fuel === "diesel" ? "diesel oil" : "full synthetic"}{sp.oil_spec ? `, must meet ${sp.oil_spec}` : ""} · {Number(sp.capacity_l)} L · filter {sp.oil_filter_part ? tag(sp.oil_filter_part, ctx.stores, "NAPA") : "not on file"}{sp.wix_filter ? ` (WIX ${sp.wix_filter})` : ""}
                  </p>); })()}
                {withOil && !ctx.vehicle?.vehicle_specs && ctx.booking.services?.own !== "both" && (
                  <p className="rounded-lg bg-[#fff6dd] px-3 py-2 text-[14px] leading-snug">Oil not on file for this car yet. Check the cap or the manual and fill these in: it&apos;s saved for this car{ctx.vehicle?.engine ? ` (${ctx.vehicle.engine})` : ""} next time.</p>
                )}
                {withOil && ctx.booking.services?.own !== "both" && (
                  <div className="grid grid-cols-3 gap-2">
                    <label className="flex flex-col gap-1 text-sm font-semibold">Oil<input value={grade} onChange={(e) => setGrade(e.target.value)} className={field} style={{ borderColor: LINE }} /></label>
                    <label className="flex flex-col gap-1 text-sm font-semibold">Litres<input value={litres} onChange={(e) => setLitres(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" className={field} style={{ borderColor: LINE }} /></label>
                    <label className="flex flex-col gap-1 text-sm font-semibold">Filter<input value={filter} onChange={(e) => setFilter(e.target.value)} className={field} style={{ borderColor: LINE }} /></label>
                  </div>
                )}
              </section>

              {withOil && <section className="bg-white rounded-2xl p-4 flex flex-col gap-2">
                <h3 className="font-extrabold text-lg">Quick check</h3>
                <p className="text-sm text-[#4a5878]">Tap to change: OK → Soon → Needs it now.</p>
                <div className="grid grid-cols-2 gap-2">
                  {CHECKS.map(([k, n]) => (
                    <button key={k} onClick={() => setChecks((c) => ({ ...c, [k]: c[k] === "ok" ? "soon" : c[k] === "soon" ? "now" : "ok" }))}
                      className="h-12 rounded-lg px-3 flex items-center justify-between text-sm font-bold border" style={{ background: checkColor[checks[k]], borderColor: LINE }}>
                      <span>{n}</span><span>{checks[k] === "ok" ? "OK" : checks[k] === "soon" ? "Soon" : "Now"}</span>
                    </button>
                  ))}
                </div>
              </section>}

              <section className="bg-white rounded-2xl p-4 flex flex-col gap-2">
                <h3 className="font-extrabold text-lg">Charges</h3>
                {!(ctx.booking.quote_breakdown?.lines ?? []).length && (
                  <p className="text-sm rounded-lg bg-[#fff6dd] p-2">This booking came from Square, so it has no price yet. Enter what you charged (before HST).</p>
                )}
                {lines.map((l, i) => <div key={i} className="flex justify-between gap-3 text-[15px]"><span className="text-[#4a5878]">{l.label}</span><span>{money(l.amount)}</span></div>)}
                {extras.map((e, i) => (
                  <div key={i} className="grid grid-cols-[1fr_96px_40px] gap-2">
                    <input value={e.label} onChange={(ev) => setExtras((x) => x.map((y, j) => j === i ? { ...y, label: ev.target.value } : y))} placeholder="What (e.g. cabin filter)" className={field} style={{ borderColor: LINE }} />
                    <input value={e.amount} onChange={(ev) => setExtras((x) => x.map((y, j) => j === i ? { ...y, amount: ev.target.value.replace(/[^\d.-]/g, "") } : y))} inputMode="decimal" placeholder="$" className={field} style={{ borderColor: LINE }} />
                    <button onClick={() => setExtras((x) => x.filter((_, j) => j !== i))} aria-label="Remove" className="h-12 rounded-xl border font-bold" style={{ borderColor: LINE }}>×</button>
                  </div>
                ))}
                <div className="flex gap-2">
                  <button onClick={() => setExtras((x) => [...x, { label: "", amount: "" }])} className="h-10 px-3 rounded-lg border font-bold text-sm" style={{ borderColor: LINE }}>+ Add item</button>
                  <button onClick={() => setExtras((x) => [...x, { label: "Discount", amount: "-" }])} className="h-10 px-3 rounded-lg border font-bold text-sm" style={{ borderColor: LINE }}>+ Discount</button>
                </div>
                <div className="border-t border-[#eef1f6] pt-2 flex flex-col gap-1 text-[15px]">
                  <div className="flex justify-between text-[#4a5878]"><span>HST 14%</span><span>{money(hst)}</span></div>
                  <div className="flex justify-between font-extrabold text-lg"><span>Total</span><span>{money(total)}</span></div>
                </div>
              </section>

              <section className="bg-white rounded-2xl p-4 flex flex-col gap-3">
                <h3 className="font-extrabold text-lg">Who did it</h3>
                <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${people.length}, minmax(0, 1fr))` }}>{people.map(([k, n]) => <button key={k} onClick={() => setDoneBy(k)} className="h-11 rounded-lg border font-bold text-sm" style={chip(doneBy === k)}>{n}</button>)}</div>
                {fleetJob ? (
                  <p className="rounded-lg p-3 text-[15px] font-semibold" style={{ background: "#e6ecf8", color: "#0d1b3e" }}>Fleet vehicle: this goes on the fleet&apos;s invoice. Nothing to collect on site.</p>
                ) : notLastCar ? (
                  <p className="rounded-lg p-3 text-[15px] font-semibold" style={{ background: "#e6ecf8", color: "#0d1b3e" }}>Car {g!.index + 1} of {g!.cars.length} on this visit. You take payment once, after the last car ({g!.cars.filter((c) => !c.done && c.bookingId !== bookingId).map((c) => c.car).join(", ")}), and they get one receipt.</p>
                ) : <>
                {g && others > 0 && <p className="rounded-lg p-3 text-[15px]" style={{ background: "#f4f6fa" }}>This car {money(total)} + the other {g.cars.length - 1 === 1 ? "car" : `${g.cars.length - 1} cars`} {money(others)} = <strong>{money(total + others)}</strong> for the visit.</p>}
                {prepaid > 0 && (
                  <p className="rounded-lg p-3 text-[15px] font-semibold" style={{ background: "#dff3e6", color: "#1d6b3a" }}>
                    Paid {money(prepaid)} online when they booked.{balance > 0 ? ` ${money(balance)} still owed for what was added.` : total < prepaid ? ` That's ${money(prepaid - total)} more than the total, refund it in Converge.` : " Nothing left to pay."}
                  </p>
                )}
                <h3 className="font-extrabold text-lg mt-1">{prepaid > 0 ? (balance > 0 ? "How did they pay the rest?" : "Did they tip? Pick how") : "How did they pay?"}</h3>
                <div className="grid grid-cols-2 gap-2">{payChoices.map(([k, n]) => <button key={k} onClick={() => setPay(pay === k ? "" : k)} className="h-11 rounded-lg border font-bold text-sm" style={chip(pay === k)}>{n}</button>)}</div>
                {pay === "plan" && <p className="text-sm rounded-lg bg-[#f4f6fa] p-2">Nothing to pay today. The parts go on their next monthly plan bill, with HST.</p>}
                {pay && pay !== "bill" && pay !== "plan" && <TipBox tip={tip} setTip={setTip} total={prepaid > 0 || others > 0 ? balance : total} />}
                {pay === "bill" && <p className="text-sm rounded-lg bg-[#f4f6fa] p-2">{email.trim()
                  ? <>They get the receipt by email with a Pay button, and the bill by text: the total, when it&apos;s due and the pay link.</>
                  : <>No email on file, so the bill goes <strong>by text</strong> to their number: the total, when it&apos;s due and the pay link (it opens the full receipt and the e-transfer details). Add an email above to also send it by email.</>} Once they pay, the paid receipt goes out the same way.</p>}
                {!pay && (prepaid === 0 || balance > 0) && <p className="text-sm text-[#8a5a00]">Paying later? Pick &quot;Pay later: send bill&quot; and they get the receipt with a pay link.</p>}
                </>}
                <label className="flex flex-col gap-1 text-sm font-semibold">Customer email (for the receipt)<input value={email} onChange={(e) => setEmail(e.target.value)} type="email" placeholder="Optional" className={field} style={{ borderColor: LINE }} /></label>
                <label className="flex flex-col gap-1 text-sm font-semibold">Note for the customer <span className="font-normal text-xs text-[#4a5878]">Shows on their receipt</span><textarea value={custNote} onChange={(e) => setCustNote(e.target.value)} rows={2} placeholder="e.g. Front tires are getting bald, plan to replace them before winter" className="rounded-xl border p-3 text-base" style={{ borderColor: LINE }} /></label>
                <label className="flex flex-col gap-1 text-sm font-semibold">Notes for us <span className="font-normal text-xs text-[#4a5878]">Only you and Harsh see these</span><textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="Anything for next time" className="rounded-xl border p-3 text-base" style={{ borderColor: LINE }} /></label>
              </section>
              {!fleetJob && <AddCarBox bookingId={bookingId} onAdded={async () => {
                const c = await fetch(`/api/owner/job?booking=${bookingId}`).then((r) => r.json()).catch(() => null);
                if (c?.booking) setCtx((prev) => (prev ? { ...prev, group: c.group, booking: { ...prev.booking, group_id: c.booking.group_id } } : prev));
              }} />}
            </>
          )}
        </div>

        {ctx && !finished && !result && (
          <div className="fixed bottom-0 inset-x-0 z-50 bg-white border-t border-[#dde3ee] p-3 pb-[max(12px,env(safe-area-inset-bottom))]">
            <div className="max-w-xl md:max-w-3xl lg:max-w-4xl mx-auto flex flex-col gap-2">
              {err && <p className="text-sm text-red-700" role="alert">{err}</p>}
              {restored && !err && <p className="text-xs font-semibold text-[#1d6b3a]" role="status">Picked up where you left off. What you typed was saved.</p>}
              {needPay && <p className="text-sm font-semibold text-[#8a5a00]" role="status">Pick how they paid, or &quot;Pay later: send bill&quot; so they get the bill.</p>}
              <button onClick={finish} disabled={busy || needPay} className="py-3.5 rounded-xl font-extrabold text-base disabled:opacity-60" style={{ background: GOLD, color: NAVY }}>
                {busy ? "Saving…" : needPay ? `Pick how they paid · ${money(balance)}` : fleetJob ? `Finish job · ${money(total)} on the invoice` : notLastCar ? `Finish this car · next: ${g!.cars.find((c) => !c.done && c.bookingId !== bookingId)?.car ?? "next car"}` : others > 0 ? (pay === "bill" ? `Finish job · send bill for ${money(balance)}` : pay ? `Finish job · ${money(balance + (Number(tip) || 0))} paid` : `Finish job · ${money(balance)}`) : prepaid > 0 ? `Finish job · ${balance > 0 ? `${money(balance)} ${pay ? "paid" : "owed"}` : "paid online"}` : pay === "bill" ? `Finish job · send bill for ${money(total)}` : pay ? `Finish job · ${money(total + (Number(tip) || 0))} paid` : `Finish job · ${money(total)}`}
              </button>
              <p className="text-xs text-center text-[#4a5878]">Signed in as {owner}</p>
            </div>
          </div>
        )}
        {err && (finished || result) && <p className="p-3 text-sm text-red-700" role="alert">{err}</p>}
      </div>
    </div>
  );
}

/** Tip: one tap for the usual amounts, or type any amount. Tips never get HST. */
function TipBox({ tip, setTip, total }: { tip: string; setTip: (t: string) => void; total: number }) {
  const t = Number(tip) || 0;
  const quick = ["5", "10", "20"];
  const custom = tip !== "" && !quick.includes(tip);
  const [typing, setTyping] = useState(custom);
  const btn = (on: boolean) => ({ background: on ? NAVY : "#fff", color: on ? "#fff" : NAVY, borderColor: on ? NAVY : LINE });
  return (
    <div className="flex flex-col gap-2 rounded-xl p-3 bg-[#f4f6fa]">
      <p className="text-sm font-bold">Did they tip? <span className="font-normal text-[#4a5878]">(no HST on tips)</span></p>
      <div className="grid grid-cols-5 gap-2">
        <button type="button" onClick={() => { setTip(""); setTyping(false); }} className="h-11 rounded-lg border font-bold text-sm" style={btn(t === 0 && !typing)}>No</button>
        {quick.map((q) => <button key={q} type="button" onClick={() => { setTip(q); setTyping(false); }} className="h-11 rounded-lg border font-bold text-sm" style={btn(tip === q && !typing)}>${q}</button>)}
        <button type="button" onClick={() => { setTyping(true); if (quick.includes(tip)) setTip(""); }} className="h-11 rounded-lg border font-bold text-sm" style={btn(typing)}>Other</button>
      </div>
      {typing && <input autoFocus value={tip} onChange={(e) => setTip(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" placeholder="Tip amount, e.g. 7.40" aria-label="Tip amount" className={field} style={{ borderColor: LINE }} />}
      <p className="text-sm">{t > 0 ? <>They paid <strong>{money(total + t)}</strong> in total ({money(total)} + {money(t)} tip)</> : <>They paid <strong>{money(total)}</strong></>}</p>
    </div>
  );
}

/** On site, the customer wants another car done too: add it to this visit (one bill at the end). */
function AddCarBox({ bookingId, onAdded }: { bookingId: string; onAdded: () => void }) {
  const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState(""); const [err, setErr] = useState("");
  const [year, setYear] = useState(""); const [make, setMake] = useState(""); const [model, setModel] = useState(""); const [engine, setEngine] = useState("");
  const [job, setJob] = useState("oil_change");
  const box = "h-12 rounded-xl border px-3 text-base w-full bg-white";
  if (!open) return (
    <section className="flex flex-col gap-2">
      <button onClick={() => { setOpen(true); setMsg(""); }} className="h-12 rounded-xl border-2 border-dashed font-bold" style={{ borderColor: LINE, color: NAVY }}>+ Add another car to this visit</button>
      {msg && <p className="text-sm font-semibold text-[#1d6b3a]" role="status">{msg}</p>}
    </section>
  );
  async function add() {
    setErr("");
    const y = Number(year);
    if (!(y >= 1980 && y <= 2030) || !make.trim() || !model.trim()) return setErr("Add the year, make and model");
    setBusy(true);
    const r = await fetch("/api/owner/job", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bookingId, action: "addCar", car: { year: y, make: make.trim(), model: model.trim(), ...(engine.trim() ? { engine: engine.trim() } : {}), job } }) });
    const j = await r.json().catch(() => ({})); setBusy(false);
    if (!r.ok || !j.ok) return setErr(j.error || "Couldn't add the car");
    setMsg(`Added ${j.car || "the car"} (${money(j.total)} with HST). It's next after this one, and it all goes on one bill.`);
    setOpen(false); setYear(""); setMake(""); setModel(""); setEngine("");
    onAdded();
  }
  return (
    <section className="flex flex-col gap-2 rounded-xl border p-3" style={{ borderColor: LINE }}>
      <p className="font-bold" style={{ color: NAVY }}>Another car on this visit</p>
      <div className="grid grid-cols-3 gap-2">
        <input id="add-year" value={year} onChange={(e) => setYear(e.target.value)} inputMode="numeric" placeholder="Year" aria-label="Year" className={box} style={{ borderColor: LINE }} />
        <input id="add-make" value={make} onChange={(e) => setMake(e.target.value)} placeholder="Make" aria-label="Make" className={`${box} col-span-2`} style={{ borderColor: LINE }} />
      </div>
      <div className="grid grid-cols-3 gap-2">
        <input id="add-model" value={model} onChange={(e) => setModel(e.target.value)} placeholder="Model" aria-label="Model" className={`${box} col-span-2`} style={{ borderColor: LINE }} />
        <input id="add-engine" value={engine} onChange={(e) => setEngine(e.target.value)} placeholder="2.0L" aria-label="Engine (optional)" className={box} style={{ borderColor: LINE }} />
      </div>
      <select id="add-job" value={job} onChange={(e) => setJob(e.target.value)} aria-label="Service" className={box} style={{ borderColor: LINE }}>
        <option value="oil_change">Oil change</option><option value="tires">Tire change</option><option value="rotation">Tire rotation</option>
        <option value="seasonal">Seasonal package</option><option value="diagnostic">Diagnostic</option>
      </select>
      <p className="text-xs text-[#4a5878]">Priced the usual way for that car, no second travel fee, and no booking text. Change the price on its job if needed.</p>
      {err && <p className="text-sm font-semibold text-[#9b1c1c]" role="alert">{err}</p>}
      <div className="grid grid-cols-2 gap-2">
        <button onClick={() => setOpen(false)} className="h-11 rounded-xl border font-bold" style={{ borderColor: LINE }}>Back</button>
        <button onClick={add} disabled={busy} className="h-11 rounded-xl font-extrabold disabled:opacity-60" style={{ background: GOLD, color: NAVY }}>{busy ? "Adding…" : "Add car"}</button>
      </div>
    </section>
  );
}

// The job form is kept while it's being filled in (on this device, and on our side for any other device), so closing it or switching devices loses nothing.
type Draft = { km?: string; vin?: string; grade?: string; litres?: string; filter?: string; checks?: Record<string, "ok" | "soon" | "now">; extras?: { label: string; amount: string }[];
  doneBy?: string; notes?: string; custNote?: string; pay?: string; tip?: string; email?: string; at?: number };
const draftKey = (id: string) => `ocots-job-draft:${id}`;
function readDraft(id: string): Draft | null {
  try {
    const d = JSON.parse(localStorage.getItem(draftKey(id)) || "null") as Draft | null;
    return d && d.at && Date.now() - d.at < 3 * 86400000 ? d : null;   // older than 3 days: not this visit
  } catch { return null; }
}
function writeDraft(id: string, d: Draft) { try { localStorage.setItem(draftKey(id), JSON.stringify({ ...d, at: Date.now() })); } catch { /* private mode: nothing to keep */ } }
function clearDraft(id: string) { try { localStorage.removeItem(draftKey(id)); } catch { /* ignore */ } }
