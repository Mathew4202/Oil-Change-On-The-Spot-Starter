"use client";
// Owners: move a booking to any free time, or cancel it. The customer gets a text either way.
import { useState } from "react";

const NAVY = "#0d1b3e", GOLD = "#f2b01e", LINE = "#c8d0e0";
function halifaxIso(date: string, hhmm: string) {
  const [y, m, d] = date.split("-").map(Number); const [h, mi] = hhmm.split(":").map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d, h, mi));
  const off = (at: Date) => { const n = new Intl.DateTimeFormat("en-US", { timeZone: "America/Halifax", timeZoneName: "longOffset" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value || "GMT-04:00";
    const x = n.match(/GMT([+-])(\d{2}):(\d{2})/); return x ? (x[1] === "-" ? -1 : 1) * (Number(x[2]) * 60 + Number(x[3])) : -240; };
  return new Date(guess.getTime() - off(new Date(guess.getTime() - off(guess) * 60000)) * 60000).toISOString();
}

export default function ChangeBooking({ bookingId, name, date: initialDate, onClose }: { bookingId: string; name: string; date: string; onClose: (newDate?: string | null) => void }) {
  const [mode, setMode] = useState<"move" | "cancel">("move");
  const [date, setDate] = useState(initialDate); const [time, setTime] = useState("");
  const [reason, setReason] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  // Same-day cancellation: $30 + HST, on by default, waive it for emergencies or bad weather
  const sameDay = initialDate === new Intl.DateTimeFormat("en-CA", { timeZone: "America/Halifax" }).format(new Date());
  // "pay" = text them a $30 + HST pay link; "site" = they paid you on the spot (any amount); "waive" = nothing
  const [feeMode, setFeeMode] = useState<"pay" | "site" | "waive">("pay");
  const [siteAmount, setSiteAmount] = useState("30");
  async function go() {
    setErr("");
    if (mode === "move" && !time) return setErr("Pick the new time");
    if (mode === "cancel" && sameDay && feeMode === "site" && !(Number(siteAmount) > 0)) return setErr("Enter the amount they paid you");
    setBusy(true);
    const r = await fetch("/api/owner/manage", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(mode === "move" ? { bookingId, action: "move", start: halifaxIso(date, time) } : { bookingId, action: "cancel", reason, chargeFee: !sameDay ? false : feeMode === "pay" ? true : feeMode === "waive" ? false : Number(siteAmount) }) });
    const j = await r.json().catch(() => ({})); setBusy(false);
    if (!r.ok) return setErr(j.error || "Couldn't save");
    onClose(mode === "move" ? date : null);
  }
  const chip = (on: boolean) => ({ background: on ? NAVY : "#fff", color: on ? "#fff" : NAVY, borderColor: on ? NAVY : LINE });
  return (
    <div className="fixed inset-0 z-40 bg-black/40 flex items-end sm:items-center justify-center" onClick={() => onClose(undefined)}>
      <div className="w-full max-w-md bg-white rounded-t-2xl sm:rounded-2xl p-5 flex flex-col gap-3 pb-[max(20px,env(safe-area-inset-bottom))]" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Change booking">
        <h2 className="text-2xl font-extrabold" style={{ fontFamily: "var(--font-condensed)" }}>Change {name}&apos;s booking</h2>
        <div className="grid grid-cols-2 gap-2">
          <button onClick={() => setMode("move")} className="h-11 rounded-lg border font-bold" style={chip(mode === "move")}>Move it</button>
          <button onClick={() => setMode("cancel")} className="h-11 rounded-lg border font-bold" style={chip(mode === "cancel")}>Cancel it</button>
        </div>
        {mode === "move" ? (
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-sm font-semibold">Day<input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="h-12 rounded-xl border px-3 text-base" style={{ borderColor: LINE }} /></label>
            <label className="flex flex-col gap-1 text-sm font-semibold">Time<input type="time" value={time} onChange={(e) => setTime(e.target.value)} className="h-12 rounded-xl border px-3 text-base" style={{ borderColor: LINE }} /></label>
          </div>
        ) : (
          <>
            <label className="flex flex-col gap-1 text-sm font-semibold">Reason (optional)<input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Customer called, weather…" className="h-12 rounded-xl border px-3 text-base font-normal" style={{ borderColor: LINE }} /></label>
            {sameDay && (
              <div className="rounded-xl p-3 flex flex-col gap-2" style={{ background: "#fff6dd" }}>
                <p className="font-bold">Same-day cancellation</p>
                <div className="grid grid-cols-3 gap-2">
                  <button onClick={() => setFeeMode("pay")} className="h-11 rounded-lg border font-bold text-sm" style={chip(feeMode === "pay")}>$30 + HST link</button>
                  <button onClick={() => setFeeMode("site")} className="h-11 rounded-lg border font-bold text-sm" style={chip(feeMode === "site")}>They paid me</button>
                  <button onClick={() => setFeeMode("waive")} className="h-11 rounded-lg border font-bold text-sm" style={chip(feeMode === "waive")}>Waive it</button>
                </div>
                {feeMode === "site" && (
                  <label className="flex flex-col gap-1 text-sm font-semibold">Amount they paid you on site ($)
                    <input type="number" min="1" step="1" inputMode="decimal" value={siteAmount} onChange={(e) => setSiteAmount(e.target.value)} className="h-12 rounded-xl border px-3 text-base font-normal bg-white" style={{ borderColor: LINE }} />
                  </label>
                )}
                <p className="text-xs text-[#4a5878]">{feeMode === "pay" ? "They get a text with a link to pay $34.20. It shows under Waiting on payment in Money." : feeMode === "site" ? "Recorded as paid in Money. Nothing is texted to them." : "Waived, e.g. an emergency or bad weather. Nothing is charged."}</p>
              </div>
            )}
          </>
        )}
        <p className="text-sm text-[#4a5878]">The customer gets a text about the change.</p>
        {err && <p className="text-sm text-red-700" role="alert">{err}</p>}
        <div className="grid grid-cols-2 gap-2">
          <button onClick={() => onClose(undefined)} className="h-12 rounded-xl border font-bold" style={{ borderColor: LINE }}>Back</button>
          <button onClick={go} disabled={busy} className="h-12 rounded-xl font-extrabold disabled:opacity-60" style={mode === "cancel" ? { background: "#9b1c1c", color: "#fff" } : { background: GOLD, color: NAVY }}>
            {busy ? "Saving…" : mode === "cancel" ? "Cancel booking" : "Move booking"}
          </button>
        </div>
      </div>
    </div>
  );
}
