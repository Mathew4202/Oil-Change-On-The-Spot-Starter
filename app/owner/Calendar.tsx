"use client";
import { tag } from "@/lib/os/store-tag";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { quoText, quoCall } from "@/lib/os/quo-link";
import NewBooking, { type Customer as BookCustomer, type CallPreset } from "./NewBooking";
import PushToggle from "./PushToggle";
import Tour from "./Tour";
import JobSheet from "./JobSheet";
import ChangeBooking from "./ChangeBooking";
import EditBooking from "./EditBooking";
import HoldTime, { type HoldPreset } from "./HoldTime";
import CallsPanel from "./CallsPanel";
import OwnerNav from "./OwnerNav";
import { useRole } from "./RoleContext";

type Job = {
  id: string; start: string; end: string; status: string; payMode: string; cars: number;
  paid?: boolean; receiptNo?: number | null; finalTotal?: number | null; sales?: number | null; family?: boolean;
  took?: { oil: number; litres: number | null; grade: string | null; parts: number; filter: string | null; supplies: number; tip?: number | null } | null;
  name: string; phone: string | null; address: string | null; car: string; engine: string | null;
  oil: { grade: string; litres: number; filter: string | null; spec: string | null; engine?: string | null; diesel?: boolean; wix?: string | null;
    checked?: boolean; lowConfidence?: boolean; filterInStock?: boolean | null; filterAlt?: string[]; filterUse?: string | null; filterGuess?: { part: string; from: string } | null; filterCost?: number | null; filterNote?: string | null } | null;
  partNos?: string[];
  lastTime?: { now: string[]; soon: string[]; note: string | null } | null;
  groupId?: string | null;   // several cars on one visit
  actual?: boolean;           // profit is what the finished job made, not an estimate   // what we flagged on this car last visit
  lines: { label: string; amount: number }[]; total: number | null; profit: number | null; costs?: { subtotal: number; litres: number; perL: number; oil: number; filter: number; filterGuess: boolean; supplies: number; grade: string; own?: string | null; addons?: { kind: string; cost: number; guess: boolean }[] } | null;
  notes: string | null; checks: string[]; imported: boolean; photos?: string[]; vin?: string | null; vinCar?: string | null; job?: string; addons?: string[];
};
type Day = {
  date: string; jobs: Job[]; timeOff: { id: string; starts_at: string; ends_at: string; reason: string | null }[];
  holds?: { id: string; start: string; end: string; expires: string; name: string | null; phone: string | null; job: string; cars: number; note: string | null; by: string | null; link: string }[];
  totals: { jobs: number; booked: number | null; profit: number | null }; gasPerJob?: number | null; stores?: Record<string, string>;
  cancelled?: { id: string; starts_at: string; fee: number; reason: string | null; name: string }[];
  bring: { oil: { grade: string; litres: number }[]; filters: { part: string; qty: number; inStock: number }[]; missing?: string[]; addons?: { label: string; qty: number; inStock: number | null; unit?: string | null }[] };
  route?: { link: string | null; stops: number; offers: { booking_id: string; to_start: string; status: string }[] } | null;
};
type Alert = { id: string; title: string; body: string | null; created_at: string; read_at: string | null; bookings: { starts_at: string } | null };

const TZ = "America/Halifax";
const NAVY = "#0d1b3e", GOLD = "#f2b01e", INK = "#4a5878";

const todayStr = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const addDays = (d: string, n: number) => { const [y, m, dd] = d.split("-").map(Number); return new Date(Date.UTC(y, m - 1, dd + n)).toISOString().slice(0, 10); };
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-CA", { timeZone: TZ, hour: "numeric", minute: "2-digit" }).replace(/\./g, "");
const dayLabel = (d: string) => { const [y, m, dd] = d.split("-").map(Number); return new Date(Date.UTC(y, m - 1, dd, 12)).toLocaleDateString("en-CA", { timeZone: "UTC", weekday: "long", month: "short", day: "numeric" }); };
const shortDay = (d: string) => { const [y, m, dd] = d.split("-").map(Number); const x = new Date(Date.UTC(y, m - 1, dd, 12)); return { wd: x.toLocaleDateString("en-CA", { timeZone: "UTC", weekday: "short" }), n: dd }; };
const money = (n: number | null | undefined) => n == null ? "" : `$${n.toFixed(n % 1 ? 2 : 0)}`;
const ago = (iso: string) => { const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000); return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`; };

const ADDON_WORD: Record<string, string> = { cabin_filter: "cabin filter", engine_filter: "engine air filter", wipers: "wipers", battery: "battery", rotation: "tire rotation", tires: "tire change" };

export default function Calendar({ owner, initialDate, bookFor }: { owner: string; initialDate?: string; bookFor?: string }) {
  const { can } = useRole();
  const [date, setDate] = useState(initialDate ?? todayStr());
  const [ahead, setAhead] = useState<string | null>(null);   // "We're ahead": the time picked, null when closed
  const [oilMsg, setOilMsg] = useState<Record<string, string>>({});
  async function lookUpOil(id: string) {
    setOilMsg((m) => ({ ...m, [id]: "Looking it up…" }));
    const r = await fetch("/api/owner/oil-lookup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bookingId: id }) });
    const j = await r.json().catch(() => ({}));
    setOilMsg((m) => ({ ...m, [id]: j.ok ? "" : j.error || "Couldn't look it up right now." }));
    if (j.ok) load(date);
  }
  const [day, setDay] = useState<Day | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [unread, setUnread] = useState(0);
  const [showAlerts, setShowAlerts] = useState(false);
  const [blocking, setBlocking] = useState(false);
  const [holding, setHolding] = useState(false);
  const [holdPreset, setHoldPreset] = useState<HoldPreset | undefined>(undefined);
  const [callBook, setCallBook] = useState<CallPreset | null>(null);
  const [editMenu, setEditMenu] = useState<string | null>(null);   // which job card has its "Edit details" choices open   // "Book this person" from a call
  const [callFocus, setCallFocus] = useState<string | null>(null);
  const [callsKey, setCallsKey] = useState(0);
  useEffect(() => { const c = new URLSearchParams(window.location.search).get("call"); if (c) setCallFocus(c); }, []);
  const [booking, setBooking] = useState(false);
  const [bookCustomer, setBookCustomer] = useState<BookCustomer | null>(null);
  // "Book" from a customer's page opens the booking form with them filled in
  useEffect(() => {
    if (!bookFor) return;
    fetch(`/api/owner/customers?id=${bookFor}&brief=1`).then((r) => r.json()).then((x) => { if (x.customer) { setBookCustomer(x.customer); setBooking(true); } }).catch(() => {});
    window.history.replaceState(null, "", "/owner");
  }, [bookFor]);
  const [jobOpen, setJobOpen] = useState<string | null>(null);
  const [changing, setChanging] = useState<{ id: string; name: string } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);

  // days already loaded show straight away (then refresh), and the days either side load in the background,
  // so tapping to the next day doesn't wait on the internet
  const days = useRef(new Map<string, Day>());
  const shown = useRef(date); shown.current = date;
  const fetchDay = useCallback(async (d: string) => {
    const res = await fetch(`/api/owner/day?date=${d}`, { cache: "no-store" });
    if (res.status === 401) { window.location.href = "/owner/login"; return null; }
    if (!res.ok) return null;
    const j = (await res.json()) as Day;
    days.current.set(d, j);
    return j;
  }, []);
  const load = useCallback(async (d: string) => {
    setError("");
    const j = await fetchDay(d);
    if (shown.current !== d) return;   // they've moved on to another day
    if (!j) { if (!days.current.has(d)) setError("Couldn't load the calendar. Pull down to try again."); return; }
    setDay(j);
    for (const n of [addDays(d, 1), addDays(d, -1)]) if (!days.current.has(n)) fetchDay(n).catch(() => null);
  }, [fetchDay]);

  const loadAlerts = useCallback(async () => {
    const res = await fetch("/api/owner/alerts", { cache: "no-store" });
    if (!res.ok) return;
    const j = await res.json();
    setAlerts(j.alerts); setUnread(j.unread);
  }, []);

  useEffect(() => { setDay(days.current.get(date) ?? null); load(date); }, [date, load]);
  useEffect(() => {
    loadAlerts();
    const t = setInterval(() => { loadAlerts(); load(date); }, 30000);   // new bookings show up within 30 s
    const onFocus = () => { loadAlerts(); load(date); };
    window.addEventListener("focus", onFocus);
    return () => { clearInterval(t); window.removeEventListener("focus", onFocus); };
  }, [date, load, loadAlerts]);

  const week = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(date, i - 3)), [date]);
  const today = todayStr();

  async function openAlerts() {
    setShowAlerts(true);
    if (unread) { await fetch("/api/owner/alerts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ all: true }) }); setUnread(0); }
  }

  return (
    <div className="min-h-dvh flex flex-col bg-[#eef1f6] text-[#0d1b3e] max-w-xl md:max-w-3xl lg:max-w-4xl mx-auto">
      <Tour ready={!!day} />
      {/* Header */}
      <header className="sticky top-0 z-20 text-white px-4 pt-[max(14px,env(safe-area-inset-top))] pb-4 flex flex-col gap-3" style={{ background: NAVY }}>
        <div className="flex items-center justify-between gap-3">
          <div className="flex flex-col">
            <p className="text-sm text-[#c9d3ea] font-semibold">{dayLabel(date)}</p>
            <h1 className="text-[30px] leading-none font-extrabold" style={{ fontFamily: "var(--font-condensed)" }}>
              {date === today ? "Today" : date === addDays(today, 1) ? "Tomorrow" : date === addDays(today, -1) ? "Yesterday" : "Day view"}
            </h1>
          </div>
          <div className="flex items-center gap-2">
            {date !== today && (
              <button onClick={() => setDate(today)} className="h-10 px-3 rounded-lg border border-[#3b4d7a] text-sm font-bold">Today</button>
            )}
            <button onClick={() => window.dispatchEvent(new Event("ocots-tour"))} aria-label="Show me around" title="Show me around"
              className="w-11 h-11 rounded-lg border border-[#3b4d7a] flex items-center justify-center text-lg font-extrabold">?</button>
            <button data-tour="alerts" onClick={openAlerts} aria-label={`Alerts${unread ? `, ${unread} new` : ""}`} className="relative w-11 h-11 rounded-lg border border-[#3b4d7a] flex items-center justify-center">
              <svg aria-hidden width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8" /><path d="M10 20a2 2 0 0 0 4 0" /></svg>
              {unread > 0 && <span className="absolute -top-1.5 -right-1.5 min-w-5 h-5 px-1 rounded-full text-[12px] font-extrabold flex items-center justify-center" style={{ background: GOLD, color: NAVY }}>{unread}</span>}
            </button>
          </div>
        </div>

        {/* Week strip */}
        <div data-tour="week" className="flex items-center gap-1">
          <button onClick={() => setDate(addDays(date, -7))} aria-label="Previous week" className="w-8 h-12 flex items-center justify-center text-[#c9d3ea]">‹</button>
          <div className="grid grid-cols-7 gap-1 flex-1">
            {week.map((d) => {
              const s = shortDay(d), sel = d === date;
              return (
                <button key={d} onClick={() => setDate(d)} className="h-12 rounded-lg flex flex-col items-center justify-center text-xs font-semibold"
                  style={{ background: sel ? GOLD : d === today ? "#142a5c" : "transparent", color: sel ? NAVY : "#fff" }}>
                  <span className="opacity-80">{s.wd}</span><span className="text-base font-extrabold">{s.n}</span>
                </button>
              );
            })}
          </div>
          <button onClick={() => setDate(addDays(date, 7))} aria-label="Next week" className="w-8 h-12 flex items-center justify-center text-[#c9d3ea]">›</button>
        </div>

        {/* Totals */}
        <div className={`grid gap-2 ${can.money ? "grid-cols-3" : "grid-cols-1"}`}>
          {([["Jobs", String(day?.totals.jobs ?? "–")], ...(can.money ? [["Booked", day ? money(day.totals.booked) || "$0" : "–"], ["Est. profit", day ? money(day.totals.profit) || "$0" : "–"]] : [])] as [string, string][]).map(([k, v]) => (
            <div key={k} className="rounded-xl px-3 py-2" style={{ background: "#142a5c" }}>
              <p className="text-xs text-[#c9d3ea]">{k}</p><p className="text-[22px] font-extrabold leading-tight">{v}</p>
            </div>
          ))}
        </div>
      </header>

      <div className="flex-1 p-4 flex flex-col gap-3 pb-28">
        {can.calls && <CallsPanel key={callsKey} focus={callFocus} onChanged={() => load(date)}
          onBook={(c) => { const x = c.extract; setCallBook({ callId: c.id, customerId: c.customerId ?? null, phone: c.phone, start: c.suggested, summary: c.summary,
            ...(x ? { name: x.name, lastName: x.lastName, email: x.email, address: x.address, year: x.year, make: x.make, model: x.model, engine: x.engine, job: x.job, cars: x.cars,
              addons: x.addons, notes: x.notes, problem: x.problem, date: x.date, time: x.time } : {}) }); }}
          onPickTime={(c) => { setHoldPreset({ callId: c.id, name: c.extract?.name, phone: c.phone, job: c.extract?.job, cars: c.extract?.cars,
            note: c.extract ? [[c.extract.year, c.extract.make, c.extract.model].filter(Boolean).join(" "), c.extract.notes].filter(Boolean).join(" · ") : null }); setHolding(true); }} />}
        {error && <p className="rounded-xl bg-red-50 text-red-800 p-3 text-sm" role="alert">{error}</p>}
        <PushToggle compact />
        {!day && !error && <p className="text-center text-[#4a5878] py-10">Loading…</p>}

        {day && date === today && ahead === null && (
          <button onClick={() => setAhead(new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: TZ }))}
            className="h-11 rounded-xl border-2 font-extrabold text-sm" style={{ borderColor: GOLD, color: NAVY, background: "#fff6dd" }}>We&apos;re ahead: open spots from a time</button>
        )}
        {day && date === today && ahead !== null && (
          <div className="rounded-xl border-2 p-3 bg-white flex flex-col gap-2" style={{ borderColor: GOLD }}>
            <p className="font-extrabold text-sm" style={{ color: NAVY }}>We&apos;re free from:</p>
            <input type="time" value={ahead} onChange={(e) => setAhead(e.target.value)} className="h-12 w-full rounded-lg border px-3 text-lg font-bold" style={{ color: NAVY }} />
            <p className="text-xs" style={{ color: INK }}>Spots open from this time to the end of the day. Anything we've blocked stays closed.</p>
            <div className="grid grid-cols-2 gap-2">
              <button onClick={() => setAhead(null)} className="h-11 rounded-lg border font-bold" style={{ color: NAVY }}>Cancel</button>
              <button onClick={async () => {
                if (!ahead) return;
                const r = await fetch("/api/owner/job", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "ahead", date, from: ahead }) });
                const d = await r.json().catch(() => ({}));
                if (!r.ok || !d.ok) { window.alert("Couldn't open the spots. Try again."); return; }
                setAhead(null);
                load(date);
              }} className="h-11 rounded-lg font-extrabold" style={{ background: GOLD, color: NAVY }}>Open spots from {ahead}</button>
            </div>
          </div>
        )}

        {day && (day.cancelled?.length ?? 0) > 0 && (
          <div className="rounded-xl border border-[#c8d0e0] p-3 text-sm bg-white">
            <p className="font-extrabold text-[#4a5878]">Cancelled ({day.cancelled!.length})</p>
            {day.cancelled!.map((c) => (
              <p key={c.id} className="mt-1">
                <span className="font-semibold">{c.name}</span> · {new Date(c.starts_at).toLocaleTimeString("en-CA", { hour: "numeric", minute: "2-digit", timeZone: "America/Halifax" })}
                {c.fee > 0 ? <span className="text-[#9b1c1c]"> · ${c.fee.toFixed(2)} fee</span> : <span> · no fee</span>}
                {c.reason ? <span className="text-[#4a5878]"> · {c.reason}</span> : null}
                <button className="ml-2 underline text-[#1d3a6b] font-semibold" onClick={async () => {
                  const v = window.prompt(`How much did ${c.name} pay you for this cancelled visit? Enter 0 for nothing.`, String(c.fee));
                  if (v === null) return;
                  const r = await fetch("/api/owner/manage", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bookingId: c.id, action: "cancelFee", price: Number(v) }) });
                  const j = await r.json().catch(() => ({}));
                  if (!r.ok) { window.alert(j.error || "Couldn't save. Try again."); return; }
                  load(date);
                }}>Edit amount</button>
              </p>
            ))}
          </div>
        )}
        {day && (day.bring.missing?.length ?? 0) > 0 && (
          <div className="rounded-xl p-3 text-[15px] leading-snug border" style={{ background: "#fdecea", borderColor: "#e8a29b" }}>
            <strong className="text-[#9b1c1c]">Part # missing, look it up and buy it:</strong>{" "}{day.bring.missing!.join(" · ")}
          </div>
        )}
        {day && (day.bring.oil.length > 0 || day.bring.filters.length > 0 || (day.bring.addons?.length ?? 0) > 0) && (
          <div className="rounded-xl p-3 text-[15px] leading-snug border" style={{ background: "#fff6dd", borderColor: GOLD }}>
            <strong>Bring {date === today ? "today" : "this day"}:</strong>{" "}
            {[...day.bring.oil.map((o) => `${o.litres} L ${o.grade}`),
              ...day.bring.filters.map((f) => `${f.qty} × filter ${f.part}${f.inStock >= f.qty ? " (in stock)" : " (buy)"}`),
              ...(day.bring.addons ?? []).map((a) => `${a.unit === "L" ? `${a.qty} L ${a.label.toLowerCase()}` : `${a.qty} × ${a.label}`}${a.inStock == null ? "" : a.inStock >= a.qty ? " (in stock)" : " (buy)"}`)].join(", ")}
          </div>
        )}

        {day?.route?.link && day.route.stops > 1 && (
          <a data-tour="route" href={day.route.link} target="_blank" rel="noreferrer" className="rounded-xl p-3 text-[15px] font-bold border bg-white flex items-center justify-between gap-2 no-underline text-[#0d1b3e]" style={{ borderColor: "#c8d0e0" }}>
            <span>Route for {date === today ? "today" : "this day"}: {day.route.stops} stops in order</span><span className="text-sm underline">Open in Maps</span>
          </a>
        )}
        {day && (day.holds ?? []).map((h) => (
          <div key={h.id} className="rounded-xl border-2 border-dashed p-3 flex flex-col gap-2" style={{ borderColor: GOLD, background: "#fffaf0" }}>
            <div className="flex items-center justify-between gap-2">
              <p className="font-bold">{time(h.start)} – {time(h.end)} · Held{h.name ? ` for ${h.name}` : ""}</p>
              <span className="text-xs font-bold rounded-full px-2 py-1" style={{ background: "#fff6dd", color: "#8a5a00" }}>until {time(h.expires)}</span>
            </div>
            <p className="text-sm text-[#4a5878]">{[h.phone?.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "($1) $2-$3"), h.cars > 1 ? `${h.cars} cars` : null, h.job.replace("_", " "), h.note, h.by ? `held by ${h.by[0].toUpperCase()}${h.by.slice(1)}` : null].filter(Boolean).join(" · ")}</p>
            {can.book && <div className="flex gap-2">
              <button onClick={async () => { await fetch("/api/owner/hold", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "resend", id: h.id }) }); }}
                className="h-10 px-3 rounded-lg border border-[#c8d0e0] text-sm font-bold bg-white">Text link again</button>
              <button onClick={async () => { await fetch("/api/owner/hold", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "release", id: h.id }) }); load(date); }}
                className="h-10 px-3 rounded-lg border border-[#c8d0e0] text-sm font-bold bg-white">Let it go</button>
            </div>}
          </div>
        ))}

        {day && day.jobs.length === 0 && day.timeOff.length === 0 && !(day.holds ?? []).length && (
          <div className="text-center py-12 flex flex-col gap-1">
            <p className="text-lg font-bold">No jobs booked</p>
            <p className="text-[#4a5878] text-sm">New bookings show up here on their own.</p>
          </div>
        )}

        {day && [...day.timeOff.map((t) => ({ at: t.starts_at, off: t, job: null as Job | null })),
                 ...day.jobs.filter((j) => !j.groupId || day.jobs.find((x) => x.groupId === j.groupId)!.id === j.id).map((j) => ({ at: j.start, off: null, job: j }))]
          .sort((x, y) => x.at.localeCompare(y.at))
          .map(({ off: t, job }) => t ? (
          <div key={t.id} className="rounded-xl bg-white/70 border border-dashed border-[#c8d0e0] p-3 flex items-center justify-between gap-2">
            <div><p className="font-bold">{time(t.starts_at)} – {time(t.ends_at)}</p><p className="text-sm text-[#4a5878]">{t.reason || "Blocked"}</p></div>
            {can.timeOff && <button onClick={async () => { await fetch(`/api/owner/time-off?id=${t.id}`, { method: "DELETE" }); load(date); }}
              className="h-10 px-3 rounded-lg border border-[#c8d0e0] text-sm font-bold">Remove</button>}
          </div>
        ) : ((first: Job) => {
          // several cars on one visit: one card. The buttons act on the next car still to do (or the last one, for its receipt).
          const members = first.groupId ? day.jobs.filter((x) => x.groupId === first.groupId) : [first];
          const many = members.length > 1;
          const j: Job = many ? (() => {
            const nextUp = members.find((m) => m.status !== "done") ?? members[members.length - 1];
            const sumN = (f: (m: Job) => number | null | undefined) => members.some((m) => f(m) == null) ? null : Math.round(members.reduce((t, m) => t + (f(m) ?? 0), 0) * 100) / 100;
            return { ...nextUp, start: first.start, car: members.map((m) => m.car).filter(Boolean).join(" + "), cars: members.length,
              status: members.every((m) => m.status === "done") ? "done" : members.some((m) => m.status === "in_progress" || m.status === "done") ? "in_progress" : nextUp.status,
              paid: members.every((m) => m.paid), lines: members.flatMap((m) => m.lines.map((l) => ({ ...l, label: `${m.car || "Car"}: ${l.label}` }))),
              total: sumN((m) => m.total), profit: sumN((m) => m.profit), finalTotal: sumN((m) => m.finalTotal), sales: sumN((m) => m.sales ?? null), costs: null, actual: members.every((m) => m.actual) };
          })() : first;
          const expanded = open === j.id;
          const paid = j.payMode === "online";
          return (
            <article key={j.id} className="bg-white rounded-2xl p-4 flex flex-col gap-2.5 shadow-sm">
              <button onClick={() => setOpen(expanded ? null : j.id)} className="text-left flex flex-col gap-1.5" aria-expanded={expanded}>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-2xl font-extrabold" style={{ fontFamily: "var(--font-condensed)" }}>{time(j.start)}</p>
                  <span className="text-[13px] font-bold px-2.5 py-1 rounded-full"
                    style={j.status === "done" && !j.paid ? { background: "#fde2e1", color: "#9b1c1c" } : j.status === "in_progress" ? { background: "#fff6dd", color: "#8a5a00" } : paid || j.paid ? { background: "#dff3e6", color: "#1d6b3a" } : { background: "#eef1f6", color: INK }}>
                    {j.status === "done" ? (j.paid ? `Done · paid${j.took?.tip ? ` · ${money(j.took.tip)} tip` : ""}` : "Done · not paid") : j.status === "in_progress" ? "In progress" : paid ? "Paid online" : "Pay after"}
                  </span>
                </div>
                <p className="font-bold text-[17px]">{j.name}{j.car ? ` · ${j.car}` : ""}{j.cars > 1 ? ` (${j.cars} cars)` : ""}</p>
                {many && (
                  <div className="text-[14px] rounded-lg bg-[#f4f6fa] px-3 py-2 flex flex-col gap-0.5">
                    {members.map((m) => <p key={m.id}><span className="font-semibold">{m.car || "Car"}</span>: {m.oil ? `${m.oil.grade.replace(/^Euro /, "")}, ${m.oil.litres} L · filter ${m.oil.filter ? tag(m.oil.filter, day?.stores, "NAPA") : "find on site"}` : "oil not on file"}{m.status === "done" ? " · done" : ""}{m.status !== "done" && <button type="button" onClick={async () => {
                        if (!window.confirm(`Remove ${m.car || "this car"} from this visit? It gets cancelled. The other cars stay booked.`)) return;
                        const r = await fetch("/api/owner/manage", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bookingId: m.id, action: "removeCar" }) });
                        const jj = await r.json().catch(() => ({}));
                        if (!r.ok || !jj.ok) { window.alert(jj.error || "Couldn't remove that car"); return; }
                        load(date);
                      }} className="ml-2 text-xs font-bold underline text-[#9b1c1c]">Remove</button>}</p>)}
                  </div>
                )}
                {j.status === "done" && can.book && <AddCars id={j.id} onSaved={() => load(date)} />}
                {j.job && j.job !== "oil_change" && (
                  <p className="text-[15px] font-semibold text-[#c98a00]">
                    {j.job === "diagnostic" ? "Diagnostic" : j.job === "tires" ? "Tire change (on rims)" : j.job === "seasonal" ? "Seasonal package: oil + tires" : `Parts visit: ${(j.addons ?? []).map((a) => ({ wipers: "wipers", cabin_filter: "cabin filter", engine_filter: "engine air filter", battery: "battery", coolant: "coolant", washer_fluid: "washer fluid" } as Record<string, string>)[a] ?? a).join(", ")}`}
                  </p>
                )}
                {(!j.job || j.job === "oil_change" || j.job === "seasonal") && (j.addons ?? []).length > 0 && (
                  <p className="text-[15px] font-semibold text-[#c98a00]">+ {(j.addons ?? []).map((a) => ({ wipers: "wipers", cabin_filter: "cabin filter", engine_filter: "engine air filter", battery: "battery", coolant: "coolant", washer_fluid: "washer fluid", tires: "tires" } as Record<string, string>)[a] ?? a).join(", ")}</p>
                )}
                {!many && j.oil && (
                  <div className="rounded-lg bg-[#f4f6fa] px-3 py-2 text-[14px] leading-snug grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                    <span className="text-[#4a5878]">Engine</span><span className="font-semibold">{j.engine || j.oil.engine || "not on file"}{j.oil.diesel ? " (diesel)" : ""}</span>
                    <span className="text-[#4a5878]">Oil</span><span className="font-semibold">{j.oil.grade.replace(/^Euro /, "")}{j.oil.diesel ? " diesel oil" : " full synthetic"}, {j.oil.litres} L</span>
                    <span className="text-[#4a5878]">Must meet</span><span className="font-semibold">{j.oil.spec || "not on file"}</span>
                    <span className="text-[#4a5878]">Oil filter</span><span className="font-semibold">{j.oil.filter ? (j.oil.filterUse ? `${tag(j.oil.filterUse, day?.stores)} (same as ${tag(j.oil.filter, day?.stores, "NAPA")})` : `${tag(j.oil.filter, day?.stores, "NAPA")}${j.oil.filterAlt?.length ? ` or ${j.oil.filterAlt.map((p) => tag(p, day?.stores)).join(" or ")}` : ""}`) : j.oil.filterGuess ? `likely ${tag(j.oil.filterGuess.part, day?.stores)} (we used it on a ${j.oil.filterGuess.from}), check it` : "find on site"}{j.oil.wix ? ` · WIX ${j.oil.wix}` : ""}{j.oil.filter && j.status !== "done" ? (j.oil.filterInStock ? " · in stock" : " · buy") : ""}{j.oil.filterCost != null ? ` · $${j.oil.filterCost.toFixed(2)}` : ""}</span>
                    {j.oil.filterNote && <span className="col-span-2 text-[12px] text-[#8a5a00]">{j.oil.filterNote}</span>}
                    {(j.partNos ?? []).length > 0 && <><span className="text-[#4a5878]">Used before</span><span className="font-semibold">{j.partNos!.join(" · ")}</span></>}
                    {j.oil.lowConfidence && <span className="col-span-2 text-[12px] text-[#8a5a00]">Found online but not sure: check the oil cap or the manual.</span>}
                  </div>
                )}
                {!j.oil && (j.partNos ?? []).length > 0 && <p className="text-[14px] rounded-lg bg-[#f4f6fa] px-3 py-2"><span className="text-[#4a5878]">Used before </span><span className="font-semibold">{j.partNos!.join(" · ")}</span></p>}
                {j.address && <p className="text-[15px] text-[#4a5878]">{j.address}</p>}
                {(() => { const o = day?.route?.offers.find((x) => x.booking_id === j.id); if (!o) return null;
                  const t = time(o.to_start); const txt = o.status === "sent" ? `Asked to move to ${t} to group the day by area, waiting for their answer` : o.status === "yes_waiting" ? `Said yes to ${t}, waiting on the other customer in the switch` : o.status === "accepted" ? `Moved to ${t} to group the day by area` : o.status === "declined" ? `Asked to move to ${t}: they're keeping their time` : null;
                  return txt ? <p className="text-[13px] font-semibold rounded-lg px-2 py-1" style={{ background: "#eef1f6", color: "#4a5878" }}>{txt}</p> : null; })()}
                {j.lastTime && j.status !== "done" && (
                  <div className="text-[14px] rounded-lg bg-[#fff6dd] border border-[#f2b01e] px-3 py-2">
                    <span className="font-bold">Last visit: </span>
                    {[j.lastTime.note, j.lastTime.now.length ? `needs doing now: ${j.lastTime.now.join(", ")}` : "", j.lastTime.soon.length ? `coming up soon: ${j.lastTime.soon.join(", ")}` : ""].filter(Boolean).join(" · ")}
                    <span className="text-[#4a5878]">{[...j.lastTime.now, ...j.lastTime.soon].some((x) => !/\btires?\b/i.test(x)) || (j.lastTime.note && !/\btires?\b/i.test(j.lastTime.note)) ? ". Offer it on this visit (not tires)." : "."}</span>
                  </div>
                )}
                {j.checks.length > 0 && <p className="text-[13px] font-semibold text-[#8a5a00] bg-[#fff6dd] rounded-lg px-2 py-1">{j.checks.join(" · ")}</p>}
                {j.vin && <p className="text-[14px]"><span className="font-semibold">VIN</span> <span className="font-mono select-all">{j.vin}</span>{j.vinCar ? <span className="text-[#4a5878]"> · {j.vinCar}</span> : null}</p>}
                {(j.photos ?? []).length > 0 && (
                  <div className="flex gap-2">{j.photos!.map((u, i) => (
                    <a key={u} href={u} target="_blank" rel="noreferrer" className="block w-16 h-16 rounded-lg overflow-hidden border border-[#c8d0e0]" aria-label={`Customer's VIN photo ${i + 1}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={u} alt="" className="w-full h-full object-cover" />
                    </a>))}</div>
                )}
              </button>
              {!j.oil && (!j.job || j.job === "oil_change" || j.job === "seasonal") && (j.status === "confirmed" || j.status === "requested") && (can.book || can.jobs) && (
                <div className="flex flex-col gap-1">
                  <button onClick={() => lookUpOil(j.id)} disabled={oilMsg[j.id] === "Looking it up…"} className="self-start h-10 px-3 rounded-lg border border-[#c8d0e0] font-bold text-sm disabled:opacity-60">
                    {oilMsg[j.id] === "Looking it up…" ? "Looking it up…" : "Look up the oil now"}</button>
                  {oilMsg[j.id] && oilMsg[j.id] !== "Looking it up…" && <p className="text-[13px] text-[#8a5a00]">{oilMsg[j.id]}</p>}
                </div>
              )}

              {expanded && (
                <div className="border-t border-[#eef1f6] pt-2 flex flex-col gap-1 text-[15px]">
                  {j.lines.map((l, i) => <div key={i} className="flex justify-between gap-3"><span className="text-[#4a5878]">{l.label}</span><span>{money(l.amount)}</span></div>)}
                  {j.total != null && <div className="flex justify-between font-bold"><span>Total with HST</span><span>{money(j.total)}</span></div>}
                  {j.status === "done" && j.took?.tip ? <>
                    <div className="flex justify-between gap-3"><span className="text-[#4a5878]">Tip</span><span>{money(j.took.tip)}</span></div>
                    {j.total != null && <div className="flex justify-between font-bold"><span>Total paid with tip</span><span>{money(j.total + j.took.tip)}</span></div>}
                  </> : null}
                  {j.profit != null && <div className="flex justify-between text-[#1d6b3a] font-semibold"><span>{j.actual ? "Profit" : "Est. profit"}</span><span>{money(j.profit)}{j.sales ? <span className="ml-1.5 text-[13px] font-bold text-[#4a5878]">({Math.round((j.profit / j.sales) * 100)}%)</span> : null}</span></div>}
                  {j.profit != null && j.actual && j.family && <p className="text-xs text-[#4a5878]">Family price: the parts at what we paid before tax (the HST comes back on our return), no labour and no gas.</p>}
                  {j.profit != null && j.actual && !j.family && <p className="text-xs text-[#4a5878]">{j.took
                    ? <>Took off (before HST): oil {money(j.took.oil)}{j.took.litres ? ` (${j.took.litres} L ${j.took.grade ?? ""}${j.took.litres ? `, ${money(j.took.oil / j.took.litres)}/L` : ""})` : ""}, filter and parts {money(j.took.parts)}{j.took.filter ? ` (filter ${tag(j.took.filter, day?.stores, "NAPA")})` : ""}, supplies {money(j.took.supplies)}{day?.gasPerJob ? `, gas about ${money(day.gasPerJob * (j.cars || 1))}` : ""}.
                      {j.took.tip ? <span className="block font-semibold text-[#1e6b3a]">Includes a {money(j.took.tip)} tip.</span> : null}
                      {(j.took.litres && j.took.oil / j.took.litres > 15) || j.took.parts > 60 ? <strong className="block text-[#9b1c1c]">That looks too high. A receipt probably saved the wrong price: check it in Stock, then tap Recheck costs.</strong> : null}
                      <button onClick={async () => { const r = await fetch("/api/owner/job", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "recost", bookingId: j.id }) }); if (r.ok) load(date); }}
                        className="mt-1 h-8 px-2 rounded-lg border border-[#c8d0e0] text-xs font-bold text-[#0d1b3e]">Recheck costs</button></>
                    : <>What the job made: the price before HST, less the oil, filter and parts you used (at what you paid before HST, since that HST comes back), supplies{day?.gasPerJob ? ` and about ${money(day.gasPerJob * (j.cars || 1))} of gas` : ""}.</>}</p>}
                  {j.profit != null && !j.actual && j.family && <p className="text-xs text-[#4a5878]">Family price: the parts at what we paid before tax (the HST comes back on our return), no labour and no gas.</p>}
                  {j.profit != null && !j.actual && !j.family && (j.costs
                    ? <p className="text-xs text-[#4a5878]">Takes off: {j.costs.oil ? `oil ${money(j.costs.oil)} (${j.costs.litres} L ${j.costs.grade} at ${money(j.costs.perL)}/L), ` : j.costs.own ? "no oil (they bring it), " : ""}{j.costs.filter ? `filter ${money(j.costs.filter)}${j.costs.filterGuess ? " (a guess, no filter price on file)" : ""}` : "no filter (they bring it)"}{(j.costs.addons ?? []).map((a) => `, ${ADDON_WORD[a.kind] ?? a.kind} ${money(a.cost)}${a.guess ? " (usual cost, no receipt for this part yet)" : ""}`).join("")}, supplies {money(j.costs.supplies)}{day?.gasPerJob ? `, gas about ${money(day.gasPerJob * (j.cars || 1))} (last 60 days of gas receipts)` : ""}. Prices are what we last paid, before HST (we get that HST back on our return).</p>
                    : <p className="text-xs text-[#4a5878]">After the oil and filter at what we last paid, $1 of supplies{day?.gasPerJob ? ` and about ${money(day.gasPerJob)} of gas (from the last 60 days of gas receipts)` : ""}.</p>)}
                  {j.notes && <p className="text-[#4a5878] mt-1">Note: {j.notes}</p>}
                  {j.imported && <p className="text-xs text-[#4a5878] mt-1">Imported from Square</p>}
                  {["confirmed", "requested", "in_progress"].includes(j.status) && can.book && (editMenu !== j.id ? (
                    <button onClick={() => setEditMenu(j.id)} className="self-start mt-2 h-10 px-3 rounded-lg border border-[#c8d0e0] font-bold text-sm">Edit details</button>
                  ) : (
                    // one button on the card; the changes open under it
                    <div className="mt-2 flex flex-col gap-1 rounded-xl border border-[#c8d0e0] p-2">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-bold text-[#4a5878]">Change this booking</span>
                        <button onClick={() => setEditMenu(null)} className="h-9 px-3 rounded-lg text-sm font-bold text-[#4a5878]">Close</button>
                      </div>
                      <div className="flex flex-wrap gap-2 items-start">
                        <button onClick={() => setEditing(j.id)} className="self-start mt-2 h-10 px-3 rounded-lg border border-[#c8d0e0] font-bold text-sm">Name, car, oil, notes</button>
                        {j.job === "diagnostic" && (
                          <button onClick={async () => { if (!window.confirm("Add an oil change to this visit? The oil goes on the bill.")) return; const r = await fetch("/api/owner/manage", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bookingId: j.id, action: "addOil" }) }); const d = await r.json().catch(() => ({})); if (!r.ok) { window.alert(d.error || "Couldn't add it. Try again."); return; } load(date); }} className="self-start mt-2 h-10 px-3 rounded-lg border border-[#c8d0e0] font-bold text-sm">Add oil change</button>
                        )}
                        {j.job !== "diagnostic" && (j.addons ?? []).includes("diagnostic") && (
                          <button onClick={async () => { if (!window.confirm("Take the diagnostic off this visit? Its $100 comes off the bill.")) return; const r = await fetch("/api/owner/manage", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bookingId: j.id, action: "removeDiagnostic" }) }); const d = await r.json().catch(() => ({})); if (!r.ok) { window.alert(d.error || "Couldn't remove it. Try again."); return; } load(date); }} className="self-start mt-2 h-10 px-3 rounded-lg border border-[#c8d0e0] font-bold text-sm">Remove diagnostic</button>
                        )}
                        <EditPrice id={j.id} lines={j.lines} onSaved={() => load(date)} />
                        <AddCars id={j.id} onSaved={() => load(date)} />
                        <FamilyPrice id={j.id} on={j.family} onSaved={() => load(date)} />
                        {(j.status === "confirmed" || j.status === "requested") && (
                          <button onClick={() => setChanging({ id: j.id, name: j.name.split(" ")[0] })} className="self-start mt-2 h-10 px-3 rounded-lg border border-[#c8d0e0] font-bold text-sm">Move or cancel</button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div data-tour="job-buttons" className="grid grid-cols-3 gap-2">
                <a href={j.address ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(j.address)}` : undefined}
                  className="h-11 rounded-lg border border-[#c8d0e0] flex items-center justify-center font-bold text-sm aria-disabled:opacity-40" aria-disabled={!j.address}>Directions</a>
                <a href={j.phone ? quoCall(j.phone) : undefined} className="h-11 rounded-lg border border-[#c8d0e0] flex items-center justify-center font-bold text-sm aria-disabled:opacity-40" aria-disabled={!j.phone}>Call</a>
                <a href={j.phone ? quoText(j.phone) : undefined} className="h-11 rounded-lg flex items-center justify-center font-bold text-sm text-white aria-disabled:opacity-40" style={{ background: NAVY }} aria-disabled={!j.phone}>Text</a>
              </div>
              {can.jobs && (
                j.status === "confirmed" || j.status === "requested" ? (
                  <button data-tour="start-job" onClick={async () => { await fetch("/api/owner/job", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "start", bookingId: j.id }) }); setJobOpen(j.id); load(date); }}
                    className="h-12 rounded-xl font-extrabold text-base" style={{ background: GOLD, color: NAVY }}>Start job</button>
                ) : j.status === "in_progress" ? (
                  <div className="grid grid-cols-2 gap-2">
                    <button onClick={() => setJobOpen(j.id)} className="h-12 rounded-xl font-extrabold text-base" style={{ background: GOLD, color: NAVY }}>Finish job</button>
                    <button onClick={async () => {
                      // started by mistake: back to booked, so it can be moved or cancelled
                      if (!window.confirm("Undo start? This visit goes back to booked so you can move it.")) return;
                      const r = await fetch("/api/owner/job", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "unstart", bookingId: j.id }) });
                      const d = await r.json().catch(() => ({}));
                      if (!r.ok || !d.ok) { window.alert("Couldn't undo the start. Try again."); return; }
                      load(date);
                    }} className="col-span-2 h-10 rounded-lg border border-[#c8d0e0] font-bold text-sm text-[#4a5878]">Undo start (booked by mistake)</button>
                    <button onClick={async () => {
                      // started but couldn't be done (e.g. winter tires don't fit): cancel it, no charge, the customer is told
                      const why = window.prompt("Why couldn't you do it? The customer is told.", "Couldn't do the job");
                      if (!why || !why.trim()) return;
                      const r = await fetch("/api/owner/manage", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bookingId: j.id, action: "cancel", reason: why.trim() }) });
                      const d = await r.json().catch(() => ({}));
                      if (!r.ok) { window.alert(d.error || "Couldn't cancel it. Try again."); return; }
                      load(date); loadAlerts();
                    }} className="h-12 rounded-xl border-2 font-bold text-sm" style={{ borderColor: "#9b1c1c", color: "#9b1c1c" }}>Couldn't do it: cancel</button>
                  </div>
                ) : j.status === "done" ? (
                  <button onClick={() => setJobOpen(j.id)} className="h-12 rounded-xl font-bold text-base border"
                    style={j.paid ? { borderColor: "#c8d0e0" } : { background: GOLD, color: NAVY, borderColor: GOLD }}>
                    {j.paid ? `Receipt #${j.receiptNo ?? ""}` : `Mark paid${j.finalTotal != null ? ` · ${money(j.finalTotal)}` : ""}`}
                  </button>
                ) : null
              )}
            </article>
          );
        })(job!))}

        {day && can.book && (
          <button onClick={() => setHolding(true)} className="h-12 rounded-xl border-2 border-dashed font-bold" style={{ borderColor: GOLD, color: NAVY }}>
            + Hold a time for a caller
          </button>
        )}
        {day && can.timeOff && (
          <button onClick={() => setBlocking(true)} className="h-12 rounded-xl border-2 border-dashed border-[#c8d0e0] text-[#4a5878] font-bold">
            + Block time on {shortDay(date).wd} {shortDay(date).n}
          </button>
        )}
      </div>

      <OwnerNav />

      {/* Alerts panel */}
      {showAlerts && (
        <div className="fixed inset-0 z-30 bg-black/40 flex justify-end" onClick={() => setShowAlerts(false)}>
          <div className="w-full max-w-md h-full bg-white flex flex-col" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Alerts">
            <div className="flex items-center justify-between p-4 text-white pt-[max(16px,env(safe-area-inset-top))]" style={{ background: NAVY }}>
              <h2 className="text-2xl font-extrabold" style={{ fontFamily: "var(--font-condensed)" }}>Alerts</h2>
              <button onClick={() => setShowAlerts(false)} className="h-10 px-3 rounded-lg border border-[#3b4d7a] font-bold text-sm">Close</button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-2">
              <PushToggle />
              {alerts.length === 0 && <p className="text-center text-[#4a5878] py-10">No alerts yet.</p>}
              {alerts.map((a) => (
                <button key={a.id} className="text-left rounded-xl border border-[#eef1f6] p-3 flex flex-col gap-0.5"
                  onClick={() => { if (a.bookings?.starts_at) { setDate(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(a.bookings.starts_at))); } setShowAlerts(false); }}>
                  <span className="flex justify-between gap-2"><span className="font-bold">{a.title}</span><span className="text-xs text-[#4a5878] whitespace-nowrap">{ago(a.created_at)}</span></span>
                  {a.body && <span className="text-sm text-[#4a5878]">{a.body}</span>}
                  {a.bookings?.starts_at && <span className="text-xs font-semibold text-[#c98a00]">{dayLabel(new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(a.bookings.starts_at)))}</span>}
                </button>
              ))}
            </div>
            <button onClick={async () => { await fetch("/api/owner/logout", { method: "POST" }); window.location.href = "/owner/login"; }}
              className="m-3 h-11 rounded-lg border border-[#c8d0e0] text-sm font-bold text-[#4a5878]">Sign out ({owner})</button>
          </div>
        </div>
      )}

      {/* New booking (phone customers) */}
      {can.book && !booking && !showAlerts && !blocking && !holding && !jobOpen && !changing && !editing && (
        <button data-tour="new-booking" onClick={() => setBooking(true)} aria-label="New booking"
          className="fixed z-20 right-[max(16px,calc(50vw_-_24rem_+_16px))] lg:right-[max(16px,calc(50vw_-_28rem_+_16px))] bottom-[calc(84px+env(safe-area-inset-bottom))] h-14 px-5 rounded-full shadow-lg font-extrabold text-base flex items-center gap-2"
          style={{ background: GOLD, color: NAVY }}>
          <span className="text-2xl leading-none" aria-hidden>+</span> New booking
        </button>
      )}
      {booking && <NewBooking date={date} customer={bookCustomer ?? undefined} onClose={(d) => { setBooking(false); setBookCustomer(null); if (d) { if (d === date) load(date); else setDate(d); loadAlerts(); } }} />}

      {editing && <EditBooking bookingId={editing} onClose={(saved) => { setEditing(null); if (saved) load(date); }} />}
      {changing && <ChangeBooking bookingId={changing.id} name={changing.name} date={date}
        onClose={(nd) => { setChanging(null); if (nd === undefined) return; if (nd && nd !== date) setDate(nd); else load(date); loadAlerts(); }} />}
      {jobOpen && <JobSheet bookingId={jobOpen} owner={owner} onClose={(changed) => { setJobOpen(null); if (changed) load(date); }} />}

      {callBook && <NewBooking date={date} fromCall={callBook} onClose={(d) => { setCallBook(null); setCallsKey((k) => k + 1); if (d) { if (d === date) load(date); else setDate(d); loadAlerts(); } }} />}
      {holding && <HoldTime date={date} preset={holdPreset} onClose={(saved) => { setHolding(false); setHoldPreset(undefined); if (saved) { load(date); setCallsKey((k) => k + 1); } }} />}
      {blocking && <BlockTime date={date} onClose={(saved) => { setBlocking(false); if (saved) load(date); }} />}
    </div>
  );
}

function BlockTime({ date, onClose }: { date: string; onClose: (saved: boolean) => void }) {
  const [from, setFrom] = useState("12:00");
  const [to, setTo] = useState("17:00");
  const [reason, setReason] = useState("");
  const [err, setErr] = useState("");
  async function save() {
    const res = await fetch("/api/owner/time-off", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ date, from, to, reason }) });
    if (res.ok) onClose(true); else setErr((await res.json()).error || "Could not save");
  }
  return (
    <div className="fixed inset-0 z-30 bg-black/40 flex items-end sm:items-center justify-center" onClick={() => onClose(false)}>
      <div className="w-full max-w-md bg-white rounded-t-2xl sm:rounded-2xl p-5 flex flex-col gap-3 pb-[max(20px,env(safe-area-inset-bottom))]" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Block time">
        <h2 className="text-2xl font-extrabold" style={{ fontFamily: "var(--font-condensed)" }}>Block time · {dayLabel(date)}</h2>
        <p className="text-sm text-[#4a5878]">Customers won&apos;t be able to book this time.</p>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-sm font-semibold">From<input type="time" value={from} onChange={(e) => setFrom(e.target.value)} className="h-12 rounded-xl border border-[#c8d0e0] px-3 text-base" /></label>
          <label className="flex flex-col gap-1 text-sm font-semibold">To<input type="time" value={to} onChange={(e) => setTo(e.target.value)} className="h-12 rounded-xl border border-[#c8d0e0] px-3 text-base" /></label>
        </div>
        <label className="flex flex-col gap-1 text-sm font-semibold">Reason (optional)<input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Day off, truck service…" className="h-12 rounded-xl border border-[#c8d0e0] px-3 text-base font-normal" /></label>
        <button onClick={() => { setFrom("00:00"); setTo("23:59"); }} className="h-11 rounded-lg border border-[#c8d0e0] font-bold text-sm">Whole day</button>
        {err && <p className="text-sm text-red-700" role="alert">{err}</p>}
        <div className="grid grid-cols-2 gap-2">
          <button onClick={() => onClose(false)} className="h-12 rounded-xl border border-[#c8d0e0] font-bold">Cancel</button>
          <button onClick={save} className="h-12 rounded-xl font-extrabold" style={{ background: GOLD, color: NAVY }}>Save</button>
        </div>
      </div>
    </div>
  );
}

/** Change one line's price on a job (before HST) when the quote wasn't right: pick the line (oil, a filter, a tire change...),
 *  type its new price, and the profit moves with it. The other lines stay as they are. */
function EditPrice({ id, lines, onSaved }: { id: string; lines: { label: string; amount: number }[]; onSaved: () => void }) {
  const shown = lines.filter((l) => !/^Price (changed|set) by /.test(l.label));
  const subtotal = Math.round(shown.reduce((t, l) => t + Number(l.amount), 0) * 100) / 100;
  const defaultIdx = shown.reduce((best, l, i) => (Number(l.amount) > 0 && !/^(Travel|Mobile service call)|discount/i.test(l.label) && (best < 0 || Number(l.amount) > Number(shown[best].amount)) ? i : best), -1);
  const [open, setOpen] = useState(false); const [pick, setPick] = useState(-1); const [val, setVal] = useState(""); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const [tell, setTell] = useState(true); const [note, setNote] = useState("");
  if (!open) return (
    <div className="self-start mt-2 flex flex-col gap-1">
      <button onClick={() => { const i = defaultIdx; setPick(i); setVal(i >= 0 ? Number(shown[i].amount).toFixed(2) : ""); setNote(""); setErr(""); setOpen(true); }} disabled={!shown.length} className="self-start h-10 px-3 rounded-lg border border-[#c8d0e0] font-bold text-sm disabled:opacity-50">Edit price</button>
      {note && <p className="text-sm font-semibold text-[#1d6b3a]" role="status">{note}</p>}
    </div>
  );
  const n = Number(val.replace(/[^\d.]/g, ""));
  const cur = pick >= 0 ? Number(shown[pick].amount) : 0;
  const newSubtotal = Math.round((subtotal - cur + (Number.isFinite(n) ? n : 0)) * 100) / 100;
  return (
    <div className="mt-2 w-full flex flex-col gap-2 rounded-lg border border-[#c8d0e0] p-2">
      <p className="text-sm font-bold">Which charge is wrong?</p>
      <div className="flex flex-col gap-1">
        {shown.map((l, i) => (
          <button key={i} type="button" onClick={() => { setPick(i); setVal(Number(l.amount).toFixed(2)); }}
            className={`flex justify-between gap-3 text-left h-11 px-3 rounded-lg border text-sm ${pick === i ? "border-[#0d1b3e] font-bold" : "border-[#c8d0e0]"}`}>
            <span>{l.label}</span><span>${Number(l.amount).toFixed(2)}</span>
          </button>
        ))}
      </div>
      {pick >= 0 && <label className="text-sm font-semibold flex flex-col gap-1">New price for "{shown[pick].label}" before HST
        <input value={val} onChange={(e) => setVal(e.target.value)} inputMode="decimal" autoFocus className="h-11 rounded-lg border border-[#c8d0e0] px-2 text-base" /></label>}
      {pick >= 0 && val && Number.isFinite(n) && <p className="text-sm text-[#4a5878]">Job total: ${(newSubtotal * 1.14).toFixed(2)} with HST (was ${(subtotal * 1.14).toFixed(2)})</p>}
      <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={tell} onChange={(e) => setTell(e.target.checked)} className="w-5 h-5" /> Text them the new price</label>
      {err && <p className="text-sm font-semibold text-[#9b1c1c]">{err}</p>}
      <div className="flex gap-2">
        <button onClick={() => setOpen(false)} className="h-10 px-3 rounded-lg border border-[#c8d0e0] font-bold text-sm">Cancel</button>
        <button disabled={busy || pick < 0 || !val || !Number.isFinite(n) || n < 0} onClick={async () => {
          setBusy(true); setErr("");
          const r = await fetch("/api/owner/manage", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bookingId: id, action: "price", price: newSubtotal, line: shown[pick].label, tell }) });
          const j = await r.json().catch(() => ({})); setBusy(false);
          if (!r.ok || !j.ok) { setErr(j.error || "Couldn't save"); return; }
          setNote(!tell ? "Price saved." : j.told?.sent ? "Price saved and texted to them." : j.told ? `Price saved. Not texted (${j.told.status === "no_phone" ? "no mobile on file, or a fleet" : j.told.status === "opted_out" ? "they opted out of texts" : "the text didn't send"}).` : "Price saved (same total, no text).");
          setOpen(false); onSaved();
        }} className="h-10 px-4 rounded-lg font-extrabold text-sm disabled:opacity-60" style={{ background: "#f2b01e", color: "#0d1b3e" }}>{busy ? "Saving…" : "Save price"}</button>
      </div>
    </div>
  );
}

/** Family discount: the price becomes just what the parts cost us (oil, filter, add-on parts) + $1 supplies, no labour or gas. */
function FamilyPrice({ id, on, onSaved }: { id: string; on?: boolean; onSaved: () => void }) {
  const [p, setP] = useState<{ lines: { label: string; amount: number }[]; subtotal: number; total: number; missing: string[] } | null>(null);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(""); const [tell, setTell] = useState(true);
  const call = async (body: object) => {
    setBusy(true); setErr("");
    const r = await fetch("/api/owner/manage", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bookingId: id, ...body }) });
    const j = await r.json().catch(() => ({})); setBusy(false);
    if (!r.ok || !j.ok) { setErr(j.error || "Couldn't do that"); return null; }
    return j;
  };
  if (on) return (
    <div className="self-start mt-2 flex flex-col gap-1">
      <button disabled={busy} onClick={async () => { if (await call({ action: "family", on: false, tell })) onSaved(); }} className="h-10 px-3 rounded-lg border border-[#c8d0e0] font-bold text-sm">Back to regular price</button>
      <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={tell} onChange={(e) => setTell(e.target.checked)} className="w-5 h-5" />Text them the new price</label>
      {err && <p className="text-sm font-semibold text-[#9b1c1c]">{err}</p>}
    </div>
  );
  if (!p) return (
    <div className="self-start mt-2 flex flex-col gap-1">
      <button disabled={busy} onClick={async () => { const j = await call({ action: "familyPreview" }); if (j) setP(j); }} className="h-10 px-3 rounded-lg border border-[#c8d0e0] font-bold text-sm">{busy ? "…" : "Family price"}</button>
      {err && <p className="text-sm font-semibold text-[#9b1c1c]">{err}</p>}
    </div>
  );
  return (
    <div className="mt-2 w-full flex flex-col gap-1.5 rounded-lg border-2 p-2.5 text-[15px]" style={{ borderColor: "#f2b01e" }}>
      <p className="font-bold">Family price: just the parts at our cost</p>
      {p.lines.map((l, i) => <div key={i} className="flex justify-between gap-3"><span className="text-[#4a5878]">{l.label}</span><span>${l.amount.toFixed(2)}</span></div>)}
      <div className="flex justify-between font-bold"><span>Total with HST</span><span>${p.total.toFixed(2)}</span></div>
      <p className="text-xs text-[#4a5878]">No labour and no gas. Parts are before tax and HST goes on top, so the total is about what the parts cost us.</p>
      {p.missing.length > 0 && <p className="text-sm font-semibold text-[#9b1c1c]">Missing {p.missing.join(" and ")}. Add it in Edit details first.</p>}
      <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={tell} onChange={(e) => setTell(e.target.checked)} className="w-5 h-5" />Text them the new price</label>
      {err && <p className="text-sm font-semibold text-[#9b1c1c]">{err}</p>}
      <div className="flex gap-2">
        <button onClick={() => setP(null)} className="h-10 px-3 rounded-lg border border-[#c8d0e0] font-bold text-sm">Cancel</button>
        <button disabled={busy || p.missing.length > 0} onClick={async () => { if (await call({ action: "family", tell })) { setP(null); onSaved(); } }}
          className="h-10 px-4 rounded-lg font-extrabold text-sm disabled:opacity-60" style={{ background: "#f2b01e", color: "#0d1b3e" }}>{busy ? "Saving…" : "Use family price"}</button>
      </div>
    </div>
  );
}

/** Add cars to a visit: more copies of the booked car, or another car. Each is its own booking, back to back, one travel fee. */
function AddCars({ id, onSaved }: { id: string; onSaved: () => void }) {
  const [open, setOpen] = useState(false); const [mode, setMode] = useState<"same" | "other">("same"); const [count, setCount] = useState(1);
  const [car, setCar] = useState({ year: "", make: "", model: "", engine: "" }); const [busy, setBusy] = useState(false); const [err, setErr] = useState(""); const [note, setNote] = useState(""); const [when, setWhen] = useState("");
  if (!open) return (
    <div className="self-start mt-2 flex flex-col gap-1">
      <button onClick={() => { setOpen(true); setErr(""); setNote(""); setWhen(""); }} className="self-start h-10 px-3 rounded-lg border border-[#c8d0e0] font-bold text-sm">Add cars to this visit</button>
      {note && <p className="text-sm font-semibold text-[#1d6b3a]" role="status">{note}</p>}
    </div>
  );
  return (
    <div className="mt-2 w-full flex flex-col gap-2 rounded-lg border border-[#c8d0e0] p-2">
      <p className="text-sm font-bold">Add cars to this visit</p>
      <div className="flex gap-2">
        {(["same", "other"] as const).map((m) => (
          <button key={m} type="button" onClick={() => setMode(m)} className={`h-10 flex-1 rounded-lg border text-sm font-bold ${mode === m ? "border-[#0d1b3e]" : "border-[#c8d0e0]"}`}>{m === "same" ? "Same car" : "Another car"}</button>
        ))}
      </div>
      {mode === "same" ? (
        <div className="flex items-center gap-3 text-sm font-semibold">
          <button type="button" onClick={() => setCount(Math.max(1, count - 1))} className="w-11 h-11 rounded-lg border border-[#c8d0e0] text-lg font-bold">−</button>
          <span className="min-w-[7rem] text-center">{count} more {count === 1 ? "car" : "cars"}</span>
          <button type="button" onClick={() => setCount(Math.min(5, count + 1))} className="w-11 h-11 rounded-lg border border-[#c8d0e0] text-lg font-bold">+</button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          {(["year", "make", "model", "engine"] as const).map((k) => (
            <input key={k} value={car[k]} onChange={(e) => setCar({ ...car, [k]: e.target.value })} placeholder={k === "engine" ? "Engine (optional)" : k[0].toUpperCase() + k.slice(1)}
              inputMode={k === "year" ? "numeric" : "text"} className={`h-11 rounded-lg border border-[#c8d0e0] px-2 text-base ${k === "engine" || k === "model" ? "col-span-2" : ""}`} />
          ))}
        </div>
      )}
      <label className="flex flex-col gap-1 text-sm font-semibold">Start time (optional)
        <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} className="h-11 rounded-lg border border-[#c8d0e0] px-2 text-base font-normal" />
        <span className="text-xs font-normal text-[#4a5878]">Leave empty to use the next free time after this visit. A time that clashes with another booking is refused.</span>
      </label>
      <p className="text-xs text-[#4a5878]">Each car is its own booking, back to back after this visit, priced on its own. One travel fee for the visit. No text goes out.</p>
      {err && <p className="text-sm font-semibold text-[#9b1c1c]">{err}</p>}
      <div className="flex gap-2">
        <button onClick={() => setOpen(false)} className="h-10 px-3 rounded-lg border border-[#c8d0e0] font-bold text-sm">Cancel</button>
        <button disabled={busy || (mode === "other" && (!car.year || !car.make.trim() || !car.model.trim()))} onClick={async () => {
          setBusy(true); setErr("");
          const start = when ? new Date(when).toISOString() : undefined;
          const body = mode === "same" ? { bookingId: id, action: "addCars", count, start } : { bookingId: id, action: "addCars", count: 1, start, car: { year: Number(car.year), make: car.make.trim(), model: car.model.trim(), engine: car.engine.trim() || undefined } };
          const r = await fetch("/api/owner/manage", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
          const j = await r.json().catch(() => ({})); setBusy(false);
          if (!r.ok || !j.ok) { setErr(j.error || "Couldn't add the cars"); return; }
          setNote(`Added ${j.added} ${j.added === 1 ? "car" : "cars"} to this visit.`); setOpen(false); onSaved();
        }} className="h-10 px-4 rounded-lg font-extrabold text-sm disabled:opacity-60" style={{ background: "#f2b01e", color: "#0d1b3e" }}>{busy ? "Adding…" : "Add"}</button>
      </div>
    </div>
  );
}
