"use client";
// Money: profit for the week / month / year, HST to set aside, who still owes us, and the monthly bank statement check.
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { Route } from "next";
import OwnerNav from "../OwnerNav";
import { useRole } from "../RoleContext";

const NAVY = "#0d1b3e", GOLD = "#f2b01e", LINE = "#c8d0e0", MUTED = "#4a5878", GOOD = "#1d6b3a", BAD = "#9b1c1c";
type Kind = "week" | "month" | "year";
type Summary = { jobs: number; sales: number; hstCollected: number; spending: number; hstPaid: number; profit: number; hstOwing: number; avgJob: number; jobProfit: number; avgJobProfit: number;
  spendingByGroup: { group: string; name: string; amount: number }[]; doneBy: Record<string, number>; tips: number; jobsNoHst: number; expensesNoHst: number };
type Month = { month: string; sales: number; spending: number; profit: number };
type Data = { period: { kind: Kind; label: string; from: string; to: string; offset: number }; summary: Summary; months: Month[];
  unpaid: { id: string; date: string; name: string; amount: number; fee?: boolean }[]; bank: { needsLook: number; lastStatement: string | null; today: string };
  hourly: Hourly | null; hole: Hole | null;
  projection?: { note: string; periods: Record<string, { label: string; jobs: number; sales: number; profit: number; current: boolean }> } };
type Hole = { sales: number; spending: number; profit: number; shortBy: number; needed: number; perJob: number; gasPerJob: number; jobsThisMonth: number; onPace: number; booked?: number; basis?: "month" | "30days"; daysLeft: number; recentJobs: number };
type Bucket = { name: string; jobs: number; revenue: number; profit: number; hours: number | null; perHour: number | null };
type Hourly = { all: Bucket | null; areas: Bucket[]; services: Bucket[]; addons: { name: string; count: number; revenue: number }[]; untimed: number };
type BankLine = { id: string; account?: string; posted_on: string; amount: number; description: string; kind: string | null; category: string | null; note: string | null; status?: string; decided_by?: string | null };
type Upload = { ok: boolean; error?: string; account?: string; from?: string; to?: string; added?: number; skipped?: number; matched?: number; auto?: number; needsLook?: number };

const money = (n: number, cents = true) => `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-CA", { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 })}`;
const nice = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-CA", { month: "short", day: "numeric", timeZone: "UTC" });
const clean = (s: string) => s.replace(/^\[[A-Z]{2}\]\s*/, "");
const CATS: [string, string][] = [["fuel", "Gas"], ["parts", "Filters and parts"], ["oil", "Oil"], ["supply", "Supplies and tools"], ["software", "Phone and software"],
  ["insurance", "Insurance"], ["fees", "Bank and card fees"], ["marketing", "Marketing"], ["other", "Other"]];
const KIND_NAME: Record<string, string> = { receipt: "Receipt", napa_account: "NAPA account", payment: "Customer e-transfer", card_payout: "Card sales payout", bank_fee: "Bank fee",
  transfer: "Transfer", expense_no_receipt: "Added, no receipt", personal: "Not business", money_in: "Money in" };

type Health = { quo: { key: boolean; number: boolean; secret: boolean; lastEvent: { at: string; type: string } | null; usage?: { texts: number; segments: number; cost: number; top: { kind: string; texts: number; segments: number }[]; outOfCredits: boolean }; lastCall: { at: string; state: string | null } | null };
  push: { mine: number; myDevices: { device: string; lastOk: string | null; since: string }[]; everyone: [string, number][] }; cron: boolean; site: string | null;
  email: { ready: boolean; from: string | null }; webhookUrl: string; card?: { set: boolean; mode: "demo" | "prod" } };
const ago = (iso: string | null | undefined) => {
  if (!iso) return "never";
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};

/** Owners: is everything connected? Calls and texts from Quo, phone notifications, the evening job, email. */
function HealthCard() {
  const [h, setH] = useState<Health | null>(null); const [test, setTest] = useState(""); const [busy, setBusy] = useState(false);
  const [card, setCard] = useState<{ ok: boolean; message: string } | null>(null); const [checking, setChecking] = useState(false);
  const load = useCallback(() => { fetch("/api/owner/health", { cache: "no-store" }).then((r) => r.json()).then((j) => j.quo && setH(j)).catch(() => {}); }, []);
  useEffect(() => { load(); }, [load]);
  if (!h) return null;
  const quoOk = h.quo.key && h.quo.number && h.quo.secret;
  const Row = ({ ok, title, children }: { ok: boolean; title: string; children: React.ReactNode }) => (
    <div className="flex gap-2 py-2 border-t first:border-t-0" style={{ borderColor: "#eef1f6" }}>
      <span aria-hidden className="mt-0.5 w-5 h-5 shrink-0 rounded-full flex items-center justify-center text-xs font-extrabold text-white" style={{ background: ok ? GOOD : BAD }}>{ok ? "✓" : "!"}</span>
      <div className="min-w-0"><p className="font-bold text-[15px]">{title}</p><div className="text-sm" style={{ color: MUTED }}>{children}</div></div>
    </div>
  );
  return (
    <section className="bg-white rounded-2xl p-4 flex flex-col">
      <h2 className="font-extrabold text-lg mb-1">Is everything connected?</h2>
      <Row ok={quoOk && !!h.quo.lastEvent && !h.quo.lastEvent.type.startsWith("rejected")} title="Calls and texts (Quo)">
        {!quoOk ? <>Missing in Vercel: {[!h.quo.key && "QUO_API_KEY", !h.quo.number && "QUO_FROM_NUMBER", !h.quo.secret && "QUO_WEBHOOK_SECRET"].filter(Boolean).join(", ")} (tick Production, then redeploy).</> : null}
        <>Last thing Quo sent HQ: <strong>{h.quo.lastEvent ? `${ago(h.quo.lastEvent.at)} (${h.quo.lastEvent.type || "event"})` : "nothing yet"}</strong>. Last call: {h.quo.lastCall ? ago(h.quo.lastCall.at) : "none"}.</>
        {h.quo.lastEvent?.type.startsWith("rejected") ? <> Quo is reaching HQ, but the signing secret doesn&apos;t match, so HQ ignores it. In Quo, open the webhook, copy its signing secret, paste it into QUO_WEBHOOK_SECRET in Vercel (Production ticked), then redeploy.</> : null}
        {h.quo.usage && <p className="mt-1">Automatic texts this month: <strong>{h.quo.usage.texts}</strong> ({h.quo.usage.segments} segments, about <strong>${h.quo.usage.cost.toFixed(2)}</strong> of Quo credits){h.quo.usage.top.length ? <>. Most: {h.quo.usage.top.map((t) => `${TEXT_NAMES[t.kind] ?? t.kind} ${t.texts}`).join(", ")}</> : null}.</p>}
        {h.quo.usage?.outOfCredits && <p className="mt-1 font-semibold" style={{ color: BAD }}>Quo is out of prepaid credits, so texts aren&apos;t sending. Top up in Quo: Settings, Plan &amp; billing, Voice &amp; messaging balance.</p>}
        <> If you just called and this didn&apos;t change, Quo isn&apos;t sending to the live site: in Quo, Settings → Webhooks, set the address to <span className="font-mono break-all">{h.webhookUrl}</span> for calls and messages.</>
      </Row>
      <Row ok={h.push.mine > 0} title="Notifications on your phone">
        {h.push.mine ? <>On for {h.push.mine} device{h.push.mine === 1 ? "" : "s"} ({h.push.myDevices.map((d) => `${d.device}, last delivered ${ago(d.lastOk)}`).join("; ")}).</>
          : <>Not on for your login on this site yet. On an iPhone: open oilchangeonthespot.ca/owner in Safari, Share → Add to Home Screen, open HQ from that icon, then tap the bell and turn notifications on.</>}
        {h.push.everyone.length > 0 && <> Everyone: {h.push.everyone.map(([o, n]) => `${o.charAt(0).toUpperCase() + o.slice(1)} ${n}`).join(", ")}.</>}
        <div className="mt-2 flex items-center gap-2">
          <button onClick={async () => { setBusy(true); setTest(""); const r = await fetch("/api/owner/health", { method: "POST" }).then((x) => x.json()).catch(() => null); setBusy(false);
            setTest(!r ? "Couldn't reach HQ." : r.sent ? `Sent to ${r.sent} device${r.sent === 1 ? "" : "s"}. It should buzz in a few seconds.` : r.failed ? "It failed on your devices: turn notifications off and on again with the bell." : "No device to send to: turn notifications on first."); load(); }}
            disabled={busy} className="h-10 px-3 rounded-lg border font-bold text-sm disabled:opacity-60" style={{ borderColor: LINE, color: NAVY }}>{busy ? "Sending…" : "Send me a test notification"}</button>
        </div>
        {test && <p className="mt-1 font-semibold" style={{ color: NAVY }} role="status">{test}</p>}
      </Row>
      <Row ok={h.cron} title="Evening job (reminders, route texts, backups)">{h.cron ? "Set up: runs every day at 5 pm." : "CRON_SECRET isn't set in Vercel (Production): the 5 pm reminders and backups won't run until it is."}</Row>
      <Row ok={!!h.site} title="Links in texts">{h.site ? <>Texts link to {h.site}.</> : "SITE_URL isn't set in Vercel (Production): links in texts may point to the wrong address."}</Row>
      {h.card && (
        <Row ok={h.card.set && (card ? card.ok : true)} title="Card payments (Converge)">
          {!h.card.set ? "Not set up: add CONVERGE_MERCHANT_ID, CONVERGE_USER_ID and CONVERGE_PIN in Vercel (Production), then redeploy."
            : <>Keys are in ({h.card.mode === "prod" ? "live" : "demo mode, test cards only"}).</>}
          {h.card.set && (
            <div className="mt-2 flex items-center gap-2">
              <button onClick={async () => { setChecking(true); setCard(null); const r = await fetch("/api/owner/health?check=converge", { cache: "no-store" }).then((x) => x.json()).catch(() => null); setChecking(false);
                setCard(r?.message ? r : { ok: false, message: "Couldn't reach HQ." }); }}
                disabled={checking} className="h-10 px-3 rounded-lg border font-bold text-sm disabled:opacity-60" style={{ borderColor: LINE, color: NAVY }}>{checking ? "Checking…" : "Check Converge (no charge)"}</button>
            </div>
          )}
          {card && <p className="mt-1 font-semibold" style={{ color: card.ok ? GOOD : BAD }} role="status">{card.message}</p>}
          {card?.ok && (
            <p className="mt-2">Last step: <a href="/api/owner/pay-test" className="font-bold underline" style={{ color: NAVY }}>Make a $1 test payment</a> with your own card on the real Converge page. It isn&apos;t linked to any customer, and you can void it in Converge after.</p>
          )}
        </Row>
      )}
      <Row ok={h.email.ready} title="Receipt and invoice emails">{h.email.ready ? <>Sent from {h.email.from}.</> : "Emails only reach your own inbox: verify your domain in Resend and set EMAIL_FROM (e.g. receipts@oilchangeonthespot.ca)."}</Row>
    </section>
  );
}

/** Owners: the weekly backup email, and a button to send one now. */
function BackupCard() {
  const [state, setState] = useState<"idle" | "busy" | "sent" | "failed">("idle"); const [msg, setMsg] = useState("");
  async function go() {
    setState("busy");
    const r = await fetch("/api/owner/backup", { method: "POST" }).then((x) => x.json()).catch(() => ({ sent: false }));
    setState(r.sent ? "sent" : "failed"); setMsg(r.sent ? `Sent: ${r.rows} records, ${r.kb} KB.` : r.reason || "It didn't send. Try again in a minute.");
  }
  return (
    <section className="bg-white rounded-2xl p-4 flex flex-col gap-2">
      <h2 className="font-extrabold text-lg">Backup</h2>
      <p className="text-sm" style={{ color: MUTED }}>Every Sunday evening HQ emails the business inbox a copy of everything (jobs, customers, expenses, bookings, fleets). Keep those emails: if anything is ever lost, it can all be put back from them.</p>
      <button onClick={go} disabled={state === "busy"} className="h-11 rounded-xl border font-bold disabled:opacity-60" style={{ borderColor: LINE }}>{state === "busy" ? "Sending…" : "Email me a backup now"}</button>
      {msg && <p className="text-sm font-semibold" style={{ color: state === "sent" ? GOOD : BAD }} role="status">{msg}</p>}
    </section>
  );
}

/** Where the money comes from: profit per hour (time at the stop plus the drive out) by area and service, and add-ons sold. */
function PerHour({ h }: { h: Hourly }) {
  const [tab, setTab] = useState<"areas" | "services" | "addons">("areas");
  const list = tab === "addons" ? [] : h[tab];
  const best = Math.max(1, ...list.map((b) => b.perHour ?? 0));
  return (
    <section className="bg-white rounded-2xl p-4 flex flex-col gap-3">
      <div>
        <h2 className="font-extrabold text-lg">Money per hour</h2>
        <p className="text-sm" style={{ color: MUTED }}>{h.all?.perHour != null ? <>Overall <strong className="text-[#0d1b3e]">{money(h.all.perHour, false)}</strong> profit per hour, counting all the driving.</> : "Shows once jobs are finished in HQ."}</p>
      </div>
      <div className="grid grid-cols-3 gap-1 bg-[#eef1f6] rounded-xl p-1" role="tablist" aria-label="Group by">
        {([["areas", "Area"], ["services", "Service"], ["addons", "Add-ons"]] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className="h-9 rounded-lg text-sm font-bold"
            style={tab === k ? { background: NAVY, color: "#fff" } : { color: NAVY }}>{l}</button>
        ))}
      </div>
      {tab !== "addons" ? list.map((b) => (
        <div key={b.name} className="flex flex-col gap-1">
          <div className="flex justify-between gap-2 text-[15px]">
            <span className="font-semibold min-w-0 truncate">{b.name} <span className="font-normal text-sm" style={{ color: MUTED }}>· {b.jobs} job{b.jobs === 1 ? "" : "s"}</span></span>
            <span className="font-bold shrink-0">{b.perHour != null ? `${money(b.perHour, false)}/h` : "no times"}</span>
          </div>
          {b.perHour != null && <div className="h-2 rounded-full bg-[#eef1f6]"><div className="h-2 rounded-full" style={{ width: `${Math.max(2, (b.perHour / best) * 100)}%`, background: b.perHour < best * 0.6 ? GOLD : NAVY }} /></div>}
          <p className="text-xs" style={{ color: MUTED }}>{money(b.profit, false)} profit{b.hours != null ? ` over ${b.hours} h` : ""}</p>
        </div>
      )) : h.addons.length ? h.addons.map((a) => (
        <div key={a.name} className="flex justify-between text-[15px]"><span className="font-semibold">{a.name}</span><span><strong>{a.count}</strong> sold{a.revenue ? ` · ${money(a.revenue, false)}` : ""}</span></div>
      )) : <p className="text-sm" style={{ color: MUTED }}>No add-ons sold in this period.</p>}
      <p className="text-xs" style={{ color: MUTED }}>Hours are the booked time plus each day&apos;s driving: out to the first job, between jobs and back home, slower from 3 to 6 pm. The drive to a job counts toward that job, and the drive home toward the last one. {h.untimed ? `${h.untimed} older job${h.untimed === 1 ? "" : "s"} from the trackers had no booked time, so they count in profit but not per hour.` : ""}</p>
    </section>
  );
}

/** This month so far: everything spent vs what came in. Behind → how many more jobs get it back to $0. */
function HoleCard({ h }: { h: Hole }) {
  const behind = h.shortBy > 0;
  return (
    <section className="bg-white rounded-2xl p-4 flex flex-col gap-3">
      <h2 className="font-extrabold text-lg">{behind ? "Jobs to get this month into profit" : "This month is in profit"}</h2>
      <div className="rounded-xl p-3" style={{ background: behind ? "#fff6dd" : "#dff3e6" }}>
        {behind ? (
          <>
            <p className="text-xs font-semibold" style={{ color: MUTED }}>More jobs needed to cover what&apos;s been spent</p>
            <p className="text-[40px] leading-none font-extrabold" style={{ fontFamily: "var(--font-condensed)" }}>{h.perJob > 0 ? h.needed : "?"}</p>
          </>
        ) : (
          <>
            <p className="text-xs font-semibold" style={{ color: MUTED }}>Ahead this month</p>
            <p className="text-[40px] leading-none font-extrabold" style={{ fontFamily: "var(--font-condensed)", color: GOOD }}>{money(h.profit)}</p>
          </>
        )}
      </div>
      <p className="text-[15px]">
        So far this month: <strong>{money(h.sales)}</strong> in, <strong>{money(h.spending)}</strong> spent{behind ? <>, so <strong>{money(h.shortBy)}</strong> behind.</> : "."}
        {behind && h.perJob > 0 && <> At about {money(h.perJob)} a job, {h.needed} more job{h.needed === 1 ? "" : "s"} cover{h.needed === 1 ? "s" : ""} it.</>}
      </p>
      <p className="text-[15px] font-semibold" style={{ color: !behind || h.onPace - h.jobsThisMonth >= h.needed ? GOOD : BAD }}>
        {h.jobsThisMonth} job{h.jobsThisMonth === 1 ? "" : "s"} finished so far, on pace for about {h.onPace} this month{behind ? (h.onPace - h.jobsThisMonth >= h.needed ? ", enough to cover it." : `, ${h.needed - Math.max(0, h.onPace - h.jobsThisMonth)} short at this pace. Push bookings and fleets.`) : "."}
      </p>
      {!!h.booked && <p className="text-sm" style={{ color: MUTED }}>{h.booked} more booked this month. They only count once they&apos;re finished, since bookings can still cancel.</p>}
      <p className="text-xs" style={{ color: MUTED }}>
        Only finished jobs count. The pace is what&apos;s finished plus the rest of the month at the last 30 days&apos; rate. Uses what was actually spent this month (receipts and bank lines), before HST. Each job leaves about {money(h.perJob)} after oil, filter and {money(h.gasPerJob)} gas ({h.basis === "month" ? "this month's jobs" : "last 30 days, until this month has 5 finished jobs"}). New spending changes the number right away.
      </p>
    </section>
  );
}

const TEXT_NAMES: Record<string, string> = { fill_in: "in your area", day_before: "day before", two_hours: "2-hour", booking_confirmation: "confirmations", bill_sent: "bills", receipt_text: "receipts", pay_request: "pay links", hold_link: "booking links", hold_nudge_1: "link reminders", hold_nudge_2: "link reminders", oil_due: "oil due", review_request: "review asks", reply: "replies" };

export default function MoneyScreen() {
  const { can } = useRole();
  const [kind, setKind] = useState<Kind>("month"); const [offset, setOffset] = useState(0);
  const [data, setData] = useState<Data | null>(null); const [err, setErr] = useState("");
  const [bank, setBank] = useState<{ needsLook: BankLine[]; recent: BankLine[] }>({ needsLook: [], recent: [] });
  const [pick, setPick] = useState<number | null>(null);

  const load = useCallback(() => {
    fetch(`/api/owner/money?kind=${kind}&offset=${offset}`, { cache: "no-store" }).then((r) => r.json())
      .then((d) => { if (d.error) setErr(d.error); else { setData(d); setErr(""); } }).catch(() => setErr("Couldn't load. Check your connection."));
  }, [kind, offset]);
  const loadBank = useCallback(() => fetch("/api/owner/bank", { cache: "no-store" }).then((r) => r.json()).then((d) => setBank({ needsLook: d.needsLook || [], recent: d.recent || [] })).catch(() => {}), []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { loadBank(); }, [loadBank]);
  useEffect(() => { setPick(null); }, [kind, offset]);

  const s = data?.summary;
  return (
    <div className="min-h-dvh flex flex-col bg-[#eef1f6] text-[#0d1b3e] max-w-xl md:max-w-3xl lg:max-w-4xl mx-auto">
      <header className="sticky top-0 z-10 text-white px-4 pt-[max(14px,env(safe-area-inset-top))] pb-3" style={{ background: NAVY }}>
        <p className="text-sm text-[#c9d3ea] font-semibold">Profit, HST and the bank</p>
        <div className="flex items-end justify-between gap-2">
          <h1 className="text-[30px] leading-none font-extrabold" style={{ fontFamily: "var(--font-condensed)" }}>Money</h1>
          {can.team && <Link href={"/owner/team" as Route} className="h-9 px-3 rounded-lg border border-[#3b4d7a] text-sm font-bold flex items-center no-underline text-white">Team logins</Link>}
        </div>
        <div className="mt-3 grid grid-cols-3 gap-1 bg-white/10 rounded-xl p-1" role="tablist" aria-label="Time period">
          {(["week", "month", "year"] as Kind[]).map((k) => (
            <button key={k} role="tab" aria-selected={kind === k} onClick={() => { setKind(k); setOffset(0); }}
              className="h-9 rounded-lg text-sm font-bold capitalize" style={kind === k ? { background: GOLD, color: NAVY } : { color: "#fff" }}>{k}</button>
          ))}
        </div>
        <div className="mt-2 flex items-center justify-between">
          <button onClick={() => setOffset((o) => o - 1)} aria-label="Earlier" className="w-11 h-10 rounded-lg text-2xl font-bold">‹</button>
          <p className="font-extrabold text-lg">{data?.period.label ?? " "}</p>
          <button onClick={() => setOffset((o) => Math.min(0, o + 1))} disabled={offset === 0} aria-label="Later" className="w-11 h-10 rounded-lg text-2xl font-bold disabled:opacity-30">›</button>
        </div>
      </header>

      <div className="flex-1 p-4 flex flex-col gap-4 pb-28">
        {err && <p className="rounded-xl p-3 bg-[#fde8e8] text-[#9b1c1c] font-semibold">{err}</p>}
        {!data && !err && <p className="text-center text-[#4a5878] py-8">Loading…</p>}

        {s && data && (
          <>
            <section className="bg-white rounded-2xl p-4 flex flex-col gap-3">
              <div>
                <p className="text-sm font-semibold" style={{ color: MUTED }}>Profit</p>
                <p className="text-[44px] leading-none font-extrabold" style={{ fontFamily: "var(--font-condensed)", color: s.profit < 0 ? BAD : NAVY }}>{money(s.profit)}</p>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl p-3 bg-[#f4f6fa]"><p className="text-xs font-semibold" style={{ color: MUTED }}>Money in</p><p className="text-xl font-extrabold">{money(s.sales)}</p>{s.tips > 0 && <p className="text-xs" style={{ color: MUTED }}>incl. {money(s.tips)} tips</p>}</div>
                <div className="rounded-xl p-3 bg-[#f4f6fa]"><p className="text-xs font-semibold" style={{ color: MUTED }}>Money out</p><p className="text-xl font-extrabold">{money(s.spending)}</p></div>
              </div>
              <p className="text-sm" style={{ color: MUTED }}>
                {s.jobs ? <>{s.jobs} job{s.jobs === 1 ? "" : "s"} · {money(s.avgJob)} average · {money(s.avgJobProfit)} left per job after the oil and filter recorded on it (before gas)</> : "No jobs in this period yet."}
              </p>
              {s.jobs > 0 && Object.entries(s.doneBy).some(([k, v]) => k !== "both" && v > 0) && (
                <p className="text-sm" style={{ color: MUTED }}>Done by: {Object.entries(s.doneBy).filter(([, v]) => v > 0).map(([k, v]) => `${k === "both" ? "both of you" : k[0].toUpperCase() + k.slice(1)} ${v}`).join(", ")}</p>
              )}
              <p className="text-xs" style={{ color: MUTED }}>All amounts before HST. Money out is everything spent: receipts, bank fees and lines added from the bank statement.</p>
            </section>

            {data.projection && offset === 0 && (
              <section className="bg-white rounded-2xl p-4 flex flex-col gap-3">
                <div>
                  <p className="font-extrabold text-lg">Projected</p>
                  <p className="text-xs text-[#4a5878]">{data.projection.note} Money in is jobs × average price. Profit is jobs × profit per job, less fixed costs.</p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {(kind === "week" ? ["week", "nextWeek"] : kind === "month" ? ["month", "nextMonth"] : ["year", "nextYear"]).map((k) => {
                    const p = data.projection!.periods[k];
                    return (
                      <div key={k} className="rounded-xl p-3 bg-[#f4f6fa]">
                        <p className="text-xs font-semibold" style={{ color: MUTED }}>{p.label} · about {Math.round(p.jobs)} jobs</p>
                        <p className="text-lg font-extrabold">{money(p.sales)} in</p>
                        <p className="text-sm font-bold" style={{ color: p.profit < 0 ? BAD : NAVY }}>{money(p.profit)} profit</p>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {data.hole && <HoleCard h={data.hole} />}

            <MonthChart months={data.months} year={data.period.from.slice(0, 4)} pick={pick} setPick={setPick} />

            {data.hourly?.all && <PerHour h={data.hourly} />}

            {s.spendingByGroup.length > 0 && (
              <section className="bg-white rounded-2xl p-4 flex flex-col gap-2">
                <h2 className="font-extrabold text-lg">Where the money went</h2>
                {s.spendingByGroup.map((g) => (
                  <div key={g.group} className="flex flex-col gap-1">
                    <div className="flex justify-between text-[15px]"><span className="font-semibold">{g.name}</span><span className="font-bold">{money(g.amount)}</span></div>
                    <div className="h-2 rounded-full bg-[#eef1f6]"><div className="h-2 rounded-full" style={{ width: `${Math.max(2, (g.amount / s.spendingByGroup[0].amount) * 100)}%`, background: NAVY }} /></div>
                  </div>
                ))}
              </section>
            )}

            <section className="bg-white rounded-2xl p-4 flex flex-col gap-2">
              <h2 className="font-extrabold text-lg">HST</h2>
              <Row label="Collected from customers" value={money(s.hstCollected)} />
              <Row label="Paid on your receipts" value={`− ${money(s.hstPaid)}`} />
              <div className="border-t pt-2 flex justify-between items-baseline" style={{ borderColor: "#eef1f6" }}>
                <span className="font-bold">{s.hstOwing >= 0 ? "Set aside for CRA" : "CRA owes you back"}</span>
                <span className="text-xl font-extrabold">{money(Math.abs(s.hstOwing))}</span>
              </div>
              {(s.jobsNoHst > 0 || s.expensesNoHst > 0) && (
                <p className="text-xs rounded-lg p-2 bg-[#fff6dd]">
                  Not counted: {[s.jobsNoHst ? `${s.jobsNoHst} job${s.jobsNoHst === 1 ? "" : "s"}` : "", s.expensesNoHst ? `${s.expensesNoHst} expense${s.expensesNoHst === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ")} from the old trackers, which didn&apos;t record HST. Jobs finished in HQ and snapped receipts always include it.
                </p>
              )}
              <p className="text-xs" style={{ color: MUTED }}>An estimate to plan with, not your filed return. You only get HST back on purchases you have a receipt for, so snap every receipt.</p>
            </section>

            <FundCard hstOwing={s.hstOwing} profit={s.profit} label={data.period.label} />

            {data.unpaid.length > 0 && (
              <section className="rounded-2xl p-4 flex flex-col gap-2 border" style={{ background: "#fff6dd", borderColor: GOLD }}>
                <h2 className="font-extrabold text-lg">Waiting on payment</h2>
                {data.unpaid.map((u) => u.fee
                  ? <FeeRow key={u.id} u={u} done={load} />
                  : (
                  <Link key={u.id} href={`/owner?date=${u.date}`} className="flex justify-between gap-3 text-[15px] py-1">
                    <span><span className="font-semibold">{u.name}</span> <span style={{ color: MUTED }}>· {nice(u.date)}</span></span>
                    <span className="font-bold whitespace-nowrap">{money(u.amount)} ›</span>
                  </Link>
                ))}
                <p className="text-xs" style={{ color: MUTED }}>Finished jobs and same-day cancellation fees with no payment entered. Tap a job to open it and mark it paid.</p>
              </section>
            )}

            <BankSection status={data.bank} lines={bank.needsLook} recent={bank.recent} reload={() => { loadBank(); load(); }} />
            {can.team && <HealthCard />}
            {can.team && <BackupCard />}
          </>
        )}
      </div>
      <OwnerNav />
    </div>
  );
}

/** The $5,000 emergency fund (typed in from the bank) and what to put aside for taxes this period: HST owing plus about 12% of profit. */
const TAX_RATE = 0.12, FUND_TARGET = 5000;
function FundCard({ hstOwing, profit, label }: { hstOwing: number; profit: number; label: string }) {
  const [saved, setSaved] = useState<number | null>(null); const [err, setErr] = useState("");
  useEffect(() => { fetch("/api/owner/fund", { cache: "no-store" }).then((r) => r.json()).then((d) => setSaved(Number(d.saved) || 0)).catch(() => setSaved(0)); }, []);
  async function update() {
    setErr("");
    const v = window.prompt("How much is in the emergency fund now?", saved != null ? String(saved) : "");
    if (v == null || v.trim() === "" || !(Number(v) >= 0)) return;
    const r = await fetch("/api/owner/fund", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ saved: Number(v) }) }).then((x) => x.json()).catch(() => ({ ok: false }));
    if (r.ok) setSaved(Number(r.saved)); else setErr(r.error || "Couldn't save it. Try again.");
  }
  const fund = saved ?? 0;
  const pct = Math.min(100, (fund / FUND_TARGET) * 100);
  const hst = Math.max(0, hstOwing), income = Math.max(0, profit) * TAX_RATE, taxes = hst + income;
  return (
    <section className="bg-white rounded-2xl p-4 flex flex-col gap-4">
      <div>
        <h2 className="font-extrabold text-lg">Emergency fund and taxes</h2>
        <p className="text-xs" style={{ color: MUTED }}>Owner pay isn&apos;t in here yet.</p>
      </div>
      <div className="flex flex-col gap-2">
        <div className="flex justify-between items-baseline gap-2">
          <span className="font-bold">Emergency fund</span>
          <span className="text-[15px]"><strong>{money(fund, false)}</strong> of {money(FUND_TARGET, false)}</span>
        </div>
        <div className="h-3 rounded-full bg-[#eef1f6]"><div className="h-3 rounded-full" style={{ width: `${Math.max(2, pct)}%`, background: GOOD }} /></div>
        <p className="text-sm" style={{ color: MUTED }}>{fund >= FUND_TARGET ? "Full. Extra money goes to the next step." : `${money(FUND_TARGET - fund, false)} to go.`}</p>
        <button onClick={update} className="h-11 rounded-xl border font-bold" style={{ borderColor: LINE, color: NAVY }}>Update the amount in the fund</button>
        {err && <p className="text-sm font-semibold" style={{ color: BAD }} role="status">{err}</p>}
      </div>
      <div className="flex flex-col gap-2 border-t pt-3" style={{ borderColor: "#eef1f6" }}>
        <span className="font-bold">Put aside for taxes · {label}</span>
        <Row label="HST owing (from above)" value={money(hst)} />
        <Row label={`Income tax, about ${TAX_RATE * 100}% of profit`} value={money(income)} />
        <div className="border-t pt-2 flex justify-between items-baseline" style={{ borderColor: "#eef1f6" }}>
          <span className="font-bold">Move to tax savings</span>
          <span className="text-xl font-extrabold">{money(taxes)}</span>
        </div>
        <p className="text-xs" style={{ color: MUTED }}>An estimate. Profit here is before tax and before owner pay.</p>
      </div>
    </section>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return <div className="flex justify-between text-[15px]"><span style={{ color: MUTED }}>{label}</span><span className="font-bold">{value}</span></div>;
}

function MonthChart({ months, year, pick, setPick }: { months: Month[]; year: string; pick: number | null; setPick: (n: number | null) => void }) {
  const max = Math.max(1, ...months.map((m) => Math.abs(m.profit)));
  const hasNeg = months.some((m) => m.profit < 0);
  const H = 120, zero = hasNeg ? H / 2 : H;
  const scale = (hasNeg ? H / 2 : H) / max;
  const sel = pick != null ? months[pick] : null;
  if (months.every((m) => m.sales === 0 && m.spending === 0)) return null;
  return (
    <section className="bg-white rounded-2xl p-4 flex flex-col gap-3">
      <h2 className="font-extrabold text-lg">Profit by month, {year}</h2>
      <div className="relative" style={{ height: H }} role="img" aria-label={`Profit by month for ${year}`}>
        <div className="absolute inset-x-0 border-t" style={{ top: zero, borderColor: LINE }} />
        <div className="absolute inset-0 grid grid-cols-12 gap-[2px]">
          {months.map((m, i) => {
            const h = Math.abs(m.profit) * scale;
            const neg = m.profit < 0;
            return (
              <button key={m.month} onClick={() => setPick(pick === i ? null : i)} aria-label={`${m.month}: profit ${money(m.profit, false)}`}
                className="relative h-full" style={{ outline: pick === i ? `2px solid ${GOLD}` : undefined, borderRadius: 6 }}>
                {h > 0 && <span className="absolute left-1/2 -translate-x-1/2 w-[60%] max-w-[18px]" style={{
                  height: Math.max(2, h), background: neg ? BAD : NAVY, opacity: pick == null || pick === i ? 1 : 0.35,
                  ...(neg ? { top: zero, borderRadius: "0 0 4px 4px" } : { top: zero - Math.max(2, h), borderRadius: "4px 4px 0 0" }) }} />}
              </button>
            );
          })}
        </div>
      </div>
      <div className="grid grid-cols-12 gap-[2px] -mt-1">
        {months.map((m, i) => <span key={m.month} className="text-[10px] text-center font-semibold" style={{ color: pick === i ? NAVY : MUTED }}>{m.month.slice(0, 1)}</span>)}
      </div>
      <p className="text-sm min-h-[20px]" style={{ color: MUTED }}>
        {sel ? <><strong style={{ color: NAVY }}>{sel.month}:</strong> in {money(sel.sales, false)} · out {money(sel.spending, false)} · profit <strong style={{ color: sel.profit < 0 ? BAD : NAVY }}>{money(sel.profit, false)}</strong></>
          : "Tap a month to see its numbers."}
      </p>
    </section>
  );
}

function BankSection({ status, lines, recent, reload }: { status: Data["bank"]; lines: BankLine[]; recent: BankLine[]; reload: () => void }) {
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false); const [res, setRes] = useState<Upload | null>(null); const [showDone, setShowDone] = useState(false);
  const [uploads, setUploads] = useState<{ id: string; file_name: string; from_date: string; to_date: string; lines: number }[]>([]);
  const loadUploads = useCallback(() => fetch("/api/owner/bank", { cache: "no-store" }).then((r) => r.json()).then((d) => setUploads(d.imports || [])).catch(() => {}), []);
  useEffect(() => { loadUploads(); }, [loadUploads, status.lastStatement]);
  const daysSince = status.lastStatement ? Math.round((Date.parse(status.today) - Date.parse(status.lastStatement)) / 86400000) : null;

  async function upload(f: File) {
    setBusy(true); setRes(null);
    const dataUrl = await new Promise<string>((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = bad; r.readAsDataURL(f); });
    const r = await fetch("/api/owner/bank", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ file: dataUrl, name: f.name }) })
      .then((x) => x.json()).catch(() => ({ ok: false, error: "Upload failed. Check your connection." }));
    setRes(r.error ? { ok: false, error: r.error } : r); setBusy(false); if (file.current) file.current.value = ""; reload();
  }

  return (
    <section className="bg-white rounded-2xl p-4 flex flex-col gap-3">
      <div>
        <h2 className="font-extrabold text-lg">Bank statement check</h2>
        <p className="text-sm" style={{ color: MUTED }}>
          {status.lastStatement ? <>Checked up to <strong style={{ color: NAVY }}>{nice(status.lastStatement)}</strong>.{daysSince != null && daysSince > 35 ? " Time to upload the next one." : ""}</> : "No statement uploaded yet."}
          {" "}Once a month, upload your BMO statement. Every line gets matched to a receipt, a NAPA account bill or a customer payment, and anything without a receipt shows up here.
        </p>
      </div>
      <input ref={file} type="file" accept=".csv,.pdf,text/csv,application/pdf" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
      <button onClick={() => file.current?.click()} disabled={busy} className="h-12 rounded-xl font-extrabold disabled:opacity-60" style={{ background: GOLD, color: NAVY }}>
        {busy ? "Reading the statement…" : "Upload statement (CSV or PDF)"}
      </button>
      <p className="text-xs" style={{ color: MUTED }}>CSV is best: in BMO online banking open the account, pick the dates, and download the transactions as CSV. A PDF statement works too (the AI reads it, a few cents). Chequing and Mastercard both work. Uploading the same month twice won&apos;t double anything.</p>

      {res && (res.ok
        ? <p className="rounded-xl p-3 bg-[#dff3e6] text-[15px]"><strong>{res.account}, {nice(res.from!)} to {nice(res.to!)}.</strong> {res.added} new line{res.added === 1 ? "" : "s"}: {res.matched} matched, {res.auto} sorted on their own, {res.needsLook} need a look.{res.skipped ? ` ${res.skipped} were already in from before.` : ""}</p>
        : <p className="rounded-xl p-3 bg-[#fde8e8] text-[#9b1c1c] font-semibold">{res.error}</p>)}

      {uploads.length > 0 && (
        <details className="rounded-xl border border-[#c8d0e0] p-3">
          <summary className="font-bold text-sm cursor-pointer">Uploaded statements ({uploads.length})</summary>
          <div className="flex flex-col gap-2 mt-2">
            {uploads.map((u) => (
              <div key={u.id} className="flex items-center justify-between gap-2 text-sm">
                <span>{u.file_name} · {nice(u.from_date)} to {nice(u.to_date)} · {u.lines} lines</span>
                <button onClick={async () => {
                  if (!window.confirm(`Remove ${u.file_name}? Its lines and any fees made from them are taken out. You can upload it again after.`)) return;
                  const r = await fetch(`/api/owner/bank?import=${encodeURIComponent(u.id)}`, { method: "DELETE" });
                  const d = await r.json().catch(() => ({}));
                  if (!r.ok || !d.ok) { window.alert(d.error || "Couldn't remove it. Try again."); return; }
                  loadUploads(); reload();
                }} className="shrink-0 h-9 px-3 rounded-lg border border-[#c8d0e0] font-bold text-[#9b1c1c]">Remove</button>
              </div>
            ))}
          </div>
        </details>
      )}

      {lines.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="font-extrabold">Needs a look ({lines.length})</h3>
          {lines.map((l) => <LineCard key={l.id} l={l} done={reload} />)}
        </div>
      )}
      {lines.length === 0 && status.lastStatement && <p className="rounded-xl p-3 bg-[#dff3e6] font-semibold">Everything on the bank statement is sorted.</p>}

      {recent.length > 0 && (
        <div>
          <button onClick={() => setShowDone((x) => !x)} className="text-sm font-bold underline" style={{ color: NAVY }}>{showDone ? "Hide" : "Show"} sorted lines</button>
          {showDone && <div className="mt-2 flex flex-col">
            {recent.map((l) => (
              <div key={l.id} className="flex items-center justify-between gap-2 py-2 border-t text-sm" style={{ borderColor: "#eef1f6" }}>
                <div className="min-w-0"><p className="font-semibold truncate">{clean(l.description)}</p><p className="text-xs" style={{ color: MUTED }}>{nice(l.posted_on)} · {KIND_NAME[l.kind || ""] ?? l.kind}{l.note ? ` · ${l.note}` : ""}</p></div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-bold" style={{ color: l.amount > 0 ? GOOD : NAVY }}>{l.amount > 0 ? "+" : ""}{money(l.amount)}</span>
                  {l.status === "done" && <button onClick={async () => { await fetch("/api/owner/bank", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: l.id, action: "undo" }) }); reload(); }}
                    className="text-xs font-bold underline" style={{ color: MUTED }}>Undo</button>}
                </div>
              </div>
            ))}
          </div>}
        </div>
      )}
    </section>
  );
}

function LineCard({ l, done }: { l: BankLine; done: () => void }) {
  const out = l.amount < 0;
  const [adding, setAdding] = useState(false);
  const [cat, setCat] = useState(CATS.find(([k]) => k === l.category || (l.category === "supplies" && k === "supply") || (l.category === "phone" && k === "software") || (l.category === "bank_fees" && k === "fees"))?.[0] ?? "other");
  const [busy, setBusy] = useState(false);
  async function act(action: string) {
    setBusy(true);
    await fetch("/api/owner/bank", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: l.id, action, category: cat }) });
    setBusy(false); done();
  }
  const btn = "h-10 px-3 rounded-lg border text-sm font-bold bg-white disabled:opacity-50";
  return (
    <div className="rounded-xl border p-3 flex flex-col gap-2" style={{ borderColor: LINE }}>
      <div className="flex justify-between gap-3">
        <div className="min-w-0">
          <p className="font-bold truncate">{clean(l.description)}</p>
          <p className="text-xs" style={{ color: MUTED }}>{nice(l.posted_on)}{l.account ? ` · ${l.account}` : ""}</p>
        </div>
        <span className="font-extrabold whitespace-nowrap" style={{ color: out ? NAVY : GOOD }}>{out ? "" : "+"}{money(l.amount)}</span>
      </div>
      {l.note && <p className="text-xs" style={{ color: MUTED }}>{l.note}</p>}
      {out ? (
        adding ? (
          <div className="flex gap-2">
            <select value={cat} onChange={(e) => setCat(e.target.value)} className="h-10 flex-1 rounded-lg border px-2 bg-white text-sm" style={{ borderColor: LINE }} aria-label="What was it for">
              {CATS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}
            </select>
            <button disabled={busy} onClick={() => act("expense")} className="h-10 px-4 rounded-lg text-sm font-extrabold disabled:opacity-50" style={{ background: NAVY, color: "#fff" }}>Add</button>
            <button onClick={() => setAdding(false)} className={btn} style={{ borderColor: LINE }}>Back</button>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Link href="/owner/receipt" className={`${btn} inline-flex items-center`} style={{ borderColor: GOLD, background: "#fff6dd" }}>Snap the receipt</Link>
            <button disabled={busy} onClick={() => setAdding(true)} className={btn} style={{ borderColor: LINE }}>No receipt, add it</button>
            <button disabled={busy} onClick={() => act("personal")} className={btn} style={{ borderColor: LINE }}>Not business</button>
          </div>
        )
      ) : (
        <div className="flex flex-wrap gap-2">
          <button disabled={busy} onClick={() => act("ok")} className={btn} style={{ borderColor: LINE }}>That&apos;s fine</button>
          <button disabled={busy} onClick={() => act("personal")} className={btn} style={{ borderColor: LINE }}>Not business</button>
        </div>
      )}
    </div>
  );
}

/** A same-day cancellation fee waiting on payment: mark it paid right here (the booking is cancelled, so it's not on the calendar). */
function FeeRow({ u, done }: { u: { id: string; date: string; name: string; amount: number }; done: () => void }) {
  const [busy, setBusy] = useState(false);
  async function paid(method: string) {
    setBusy(true);
    await fetch("/api/owner/job", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ bookingId: u.id, action: "pay", method, sendReceipt: false }) });
    setBusy(false); done();
  }
  return (
    <div className="flex flex-col gap-2 py-2 border-t" style={{ borderColor: "#f2d58a" }}>
      <div className="flex justify-between gap-3 text-[15px]">
        <span><span className="font-semibold">{u.name}</span> <span style={{ color: MUTED }}>· {nice(u.date)} · same-day cancellation fee</span></span>
        <span className="font-bold whitespace-nowrap">{money(u.amount)}</span>
      </div>
      <div className="flex gap-2 text-sm">
        {[["etransfer", "E-transfer"], ["card_terminal", "Card"], ["cash", "Cash"]].map(([k, n]) => (
          <button key={k} disabled={busy} onClick={() => paid(k)} className="h-9 px-3 rounded-lg border font-bold bg-white disabled:opacity-50" style={{ borderColor: LINE }}>Paid by {n}</button>
        ))}
      </div>
    </div>
  );
}
