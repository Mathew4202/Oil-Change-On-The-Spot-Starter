"use client";
// What's on the shelf, what the next 7 days need, and what to buy.
import { useEffect, useMemo, useState } from "react";
import OwnerNav from "../OwnerNav";
import { useRole } from "../RoleContext";

const NAVY = "#0d1b3e", GOLD = "#f2b01e", LINE = "#c8d0e0";
type Part = { id: string; part_number: string; also?: string[]; canon?: string; brand: string | null; description: string | null; category: string | null; on_hand: number; unit: string | null; oil_grade: string | null; reorder_at: number | null; paid?: number | null; retail?: number | null; store?: string | null; fits?: string[] };
type Buy = { kind: string; label: string; need: number; have: number; buy: number; unit: string };
type Restock = { part: string; name: string; category: string; buy: number; unit: string; perMonth: number; onHand: number; boxSize: number | null };
const CAT: Record<string, string> = { oil: "Oil", oil_filter: "Oil filters", cabin_filter: "Cabin filters", engine_filter: "Engine air filters", wiper: "Wipers", battery: "Batteries", gloves: "Gloves (boxes)", shop_towels: "Shop towels", washer_fluid: "Washer fluid (litres)", coolant: "Coolant (litres)" };

export default function StockScreen() {
  const { can } = useRole();
  const [carsOpen, setCarsOpen] = useState<string | null>(null);
  const [parts, setParts] = useState<Part[]>([]); const [toBuy, setToBuy] = useState<Buy[]>([]); const [count, setCount] = useState(0); const [missing, setMissing] = useState<string[]>([]);
  const [q, setQ] = useState(""); const [showEmpty, setShowEmpty] = useState(false); const [loading, setLoading] = useState(true);
  const [restock, setRestock] = useState<Restock[]>([]); const [restockMonths, setRestockMonths] = useState(0);
  const load = () => fetch("/api/owner/stock", { cache: "no-store" }).then((r) => r.json()).then((d) => { setParts(d.parts || []); setToBuy(d.toBuy || []); setRestock(d.restock || []); setRestockMonths(d.restockMonths || 0); setCount(d.bookingsCounted || 0); setMissing(d.missing || []); setLoading(false); });
  useEffect(() => { load(); }, []);

  // Oil approvals (dexos, VW 508 00...) for cars we've done: the sheet never recorded them, so they're looked up once
  const [specs, setSpecs] = useState<{ total: number; left: number } | null>(null);
  const [engines, setEngines] = useState<number | null>(null); const [loadingEngines, setLoadingEngines] = useState(false); const [engMsg, setEngMsg] = useState("");
  async function loadEngines() {
    setLoadingEngines(true); setEngMsg("");
    const d = await fetch("/api/owner/engines-import", { method: "POST" }).then((r) => r.json()).catch(() => ({ ok: false, error: "No answer. Try again." }));
    setLoadingEngines(false);
    if (d.ok) { setEngines(d.rows); setEngMsg(`Loaded ${Number(d.rows).toLocaleString()} engines.`); } else setEngMsg(d.error || "That didn't work.");
  }
  const [ai, setAi] = useState<{ paid: { spent: number; left: number; requests: number } | null; free: boolean } | null>(null);
  const [filling, setFilling] = useState(false); const [specErr, setSpecErr] = useState("");
  useEffect(() => { if (!can.settings) return; fetch("/api/owner/specs", { cache: "no-store" }).then((r) => r.json()).then((d) => { if (d.total != null) setSpecs(d); setEngines(d.engines ?? 0); setAi({ paid: d.paid ?? null, free: !!d.free }); }).catch(() => {}); }, [can.settings]);
  async function fillSpecs() {
    setFilling(true); setSpecErr("");
    for (let i = 0; i < 40; i++) {
      const d = await fetch("/api/owner/specs", { method: "POST" }).then((r) => r.json()).catch(() => null);
      if (!d) { setSpecErr("Lost connection. Tap again to carry on."); break; }
      if (d.error) { setSpecErr(d.error); break; }
      setSpecs({ total: d.total, left: d.left });
      if (d.note) { setSpecErr(d.note); break; }
      if (!d.left || !d.tried) break;
    }
    setFilling(false);
  }

  async function setCountTo(p: Part) {
    const v = window.prompt(`How many ${p.unit === "L" ? `litres of ${p.oil_grade ?? (p.category === "coolant" ? "coolant" : "washer fluid")}` : p.part_number} do you have?`, String(Number(p.on_hand)));
    if (v == null || v.trim() === "" || !Number.isFinite(Number(v)) || Number(v) < 0) return;
    await fetch("/api/owner/stock", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ partId: p.id, setTo: Number(v) }) });
    load();
  }
  async function setPaid(p: Part) {
    const oilRow = p.part_number.startsWith("OIL-");
    const v = window.prompt(oilRow ? `What we pay for one litre of ${p.oil_grade ?? "this oil"}, with tax:` : `What we paid for one ${p.part_number}, with tax:`, p.paid != null ? String(p.paid) : "");
    if (v == null || v.trim() === "" || !(Number(v) > 0)) return;
    await fetch("/api/owner/stock", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "paid", partId: p.id, paid: Number(v) }) });
    load();
  }
  async function setRetail(p: Part) {
    const v = window.prompt(`Store's retail price for one ${p.part_number}, before tax (what customers pay for the part, with tax added + labour):`, p.retail != null ? String(p.retail) : "");
    if (v == null || v.trim() === "" || !(Number(v) > 0)) return;
    await fetch("/api/owner/stock", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "retail", partId: p.id, retail: Number(v) }) });
    load();
  }
  async function adjust(p: Part, delta: number) {
    setParts((ps) => ps.map((x) => x.id === p.id ? { ...x, on_hand: Math.max(0, Number(x.on_hand) + delta) } : x));
    await fetch("/api/owner/stock", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ partId: p.id, delta }) });
  }

  const groups = useMemo(() => {
    // a car works too ("2020 escape"): every word has to match the part or a car it fits; a car search shows empty ones too
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const hay = (p: Part) => `${p.part_number} ${(p.also ?? []).join(" ")} ${p.brand} ${p.description} ${p.oil_grade} ${(p.fits ?? []).join(" | ")}`.toLowerCase();
    const carHit = (p: Part) => words.length > 0 && (p.fits ?? []).some((c) => words.every((w) => c.toLowerCase().includes(w) || (/^\d{4}$/.test(w) && yearIn(c, Number(w)))));
    const f = parts.filter((p) => (showEmpty || Number(p.on_hand) > 0 || carHit(p)) && (!q || words.every((w) => hay(p).includes(w)) || carHit(p)));
    const g: Record<string, Part[]> = {};
    for (const p of f) (g[p.category || "other"] ||= []).push(p);
    return Object.entries(g).sort(([a], [b]) => (a === "oil" ? -1 : b === "oil" ? 1 : a.localeCompare(b)));
  }, [parts, q, showEmpty]);
  const buying = toBuy.filter((b) => b.buy > 0);

  return (
    <div className="min-h-dvh flex flex-col bg-[#eef1f6] text-[#0d1b3e] max-w-xl md:max-w-3xl lg:max-w-4xl mx-auto">
      <header className="sticky top-0 z-10 text-white px-4 pt-[max(14px,env(safe-area-inset-top))] pb-4" style={{ background: NAVY }}>
        <p className="text-sm text-[#c9d3ea] font-semibold">Filters and oil</p>
        <h1 className="text-[30px] leading-none font-extrabold" style={{ fontFamily: "var(--font-condensed)" }}>Stock</h1>
      </header>
      <div className="flex-1 p-4 flex flex-col gap-4 pb-28">
        {loading && <p className="text-center text-[#4a5878] py-8">Loading…</p>}

        {engines != null && (engines < 1000 || engMsg) && (
          <section className="rounded-2xl p-4 flex flex-col gap-2 border bg-white" style={{ borderColor: LINE }}>
            <h2 className="font-extrabold text-lg">Engine list for every car</h2>
            <p className="text-sm text-[#4a5878]">Loads the engine sizes of every car since 1995 from the free US EPA list, so the engine dropdown fills in instantly on the website and in HQ. Takes about 30 seconds. Free.</p>
            {engines < 1000 && <button onClick={loadEngines} disabled={loadingEngines} className="h-12 rounded-xl font-bold text-white disabled:opacity-60" style={{ background: NAVY }}>{loadingEngines ? "Loading… about 30 seconds" : "Load the engine list"}</button>}
            {engMsg && <p className="text-sm font-semibold" style={{ color: engMsg.startsWith("Loaded") ? "#1d6b3a" : "#9b1c1c" }}>{engMsg}</p>}
          </section>
        )}
        {ai && (
          <p className="text-[13px] text-[#4a5878] px-1">AI: {ai.free ? "free Gemini first" : "free Gemini not set up"}{ai.paid ? ` · paid backup this month $${ai.paid.spent.toFixed(2)} (${ai.paid.requests} uses), $${ai.paid.left.toFixed(2)} left` : ""}</p>
        )}
        {specs && specs.left > 0 && (
          <section className="rounded-2xl p-4 flex flex-col gap-2 border bg-white" style={{ borderColor: LINE }}>
            <h2 className="font-extrabold text-lg">Oil approvals for cars we&apos;ve done</h2>
            <p className="text-sm text-[#4a5878]">{specs.total - specs.left} of {specs.total} have the oil approval (dexos, VW, MB). The rest get looked up once and saved (free), up to 25 cars a day. Our oil, litres and filters stay as we recorded them.</p>
            <button onClick={fillSpecs} disabled={filling} className="h-12 rounded-xl font-bold text-white disabled:opacity-60" style={{ background: NAVY }}>
              {filling ? `Looking up… ${specs.left} left` : `Fill in the ${specs.left} left`}</button>
            {specErr && <p className="text-sm font-semibold text-[#b3261e]">{specErr}</p>}
          </section>
        )}

        {!loading && missing.length > 0 && (
          <section className="rounded-2xl p-4 flex flex-col gap-2 border" style={{ background: "#fdecea", borderColor: "#e8a29b" }}>
            <h2 className="font-extrabold text-lg text-[#9b1c1c]">Part # missing for {missing.length} part{missing.length === 1 ? "" : "s"}</h2>
            <p className="text-sm text-[#4a5878]">Look these up and buy them. HQ can&apos;t check Stock for a part it has no number for. Add the number in Edit details or Edit car and it moves to the list below.</p>
            {missing.map((m) => <p key={m} className="text-[15px] font-semibold">{m}</p>)}
          </section>
        )}
        {!loading && (
          <section className="rounded-2xl p-4 flex flex-col gap-2 border" style={{ background: "#eef3fb", borderColor: "#c8d0e0" }}>
            <h2 className="font-extrabold text-lg">Restock for next month</h2>
            <p className="text-sm text-[#4a5878]">{restock.length ? `Next month's need is whichever is more: what's booked or what we used per month over the last ${restockMonths} month${restockMonths === 1 ? "" : "s"}. Buy when the shelf is down to that plus one spare box. Oil is in boxes of 4 × 5 L.` : "Not enough use logged yet. It fills in as jobs are finished."}</p>
            {restock.map((r) => (
              <div key={r.part} className="flex justify-between gap-3 text-[15px]">
                <span className="font-semibold">{r.name} <span className="text-[#4a5878] font-normal">· {r.part}</span></span>
                <span className="whitespace-nowrap"><strong>buy {r.buy} {r.unit}</strong> <span className="text-[#4a5878]">(need {r.perMonth}, have {r.onHand})</span></span>
              </div>
            ))}
          </section>
        )}
        {!loading && (
          <section className="rounded-2xl p-4 flex flex-col gap-2 border" style={{ background: buying.length ? "#fff6dd" : "#dff3e6", borderColor: buying.length ? GOLD : "#9fd3b2" }}>
            <h2 className="font-extrabold text-lg">{buying.length ? "Buy for the next 7 days" : missing.length ? "Everything else is covered for the next 7 days" : "You're covered for the next 7 days"}</h2>
            <p className="text-sm text-[#4a5878]">Based on {count} upcoming booking{count === 1 ? "" : "s"}.</p>
            {buying.map((b) => (
              <div key={b.label} className="flex justify-between gap-3 text-[15px]">
                <span className="font-semibold">{b.label}</span>
                <span className="whitespace-nowrap"><strong>buy {b.buy}{b.unit && ` ${b.unit}`}</strong> <span className="text-[#4a5878]">(need {b.need}, have {b.have})</span></span>
              </div>
            ))}
          </section>
        )}

        <AddStock onAdded={load} />

        <div className="flex gap-2">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search part #, oil or a car" className="h-11 flex-1 rounded-xl border px-3 bg-white" style={{ borderColor: LINE }} />
          <button onClick={() => setShowEmpty((s) => !s)} className="h-11 px-3 rounded-xl border bg-white text-sm font-bold" style={{ borderColor: LINE }}>{showEmpty ? "Hide empty" : "Show empty"}</button>
        </div>

        {!loading && groups.length === 0 && <p className="text-sm text-[#4a5878]">Nothing on the shelf yet. Add what you have with the button above, or snap your parts receipts.</p>}
        {groups.map(([cat, ps]) => (
          <section key={cat} className="bg-white rounded-2xl p-3 flex flex-col gap-1">
            <h2 className="font-extrabold px-1">{CAT[cat] || "Other"}</h2>
            {ps.map((p) => {
              const low = p.reorder_at != null && Number(p.reorder_at) > 0 && Number(p.on_hand) <= Number(p.reorder_at);
              const step = p.unit === "L" ? 1 : 1;
              return (
                <div key={p.id} className="flex items-center justify-between gap-2 py-2 px-1 border-t first:border-t-0" style={{ borderColor: "#eef1f6" }}>
                  <div className="min-w-0">
                    <p className="font-bold truncate">{p.unit === "L" ? (p.oil_grade ? `${p.oil_grade} oil` : p.category === "coolant" ? "Coolant" : "Washer fluid") : (p.canon ?? p.part_number)}</p>
                    <p className="text-xs text-[#4a5878] truncate">{[p.store && !(p.brand || "").toLowerCase().includes(p.store.toLowerCase()) ? `from ${p.store}` : null, p.brand].filter(Boolean).join(" · ")}{low ? " · low" : ""}</p>
                    {(p.also?.length ?? 0) > 0 && <p className="text-xs text-[#4a5878]">Also counts as {p.also!.join(", ")}</p>}
                    {(p.fits?.length ?? 0) > 0 && <p className="text-xs text-[#1e6b3a]">Fits {p.fits!.slice(0, 6).join(", ")}{p.fits!.length > 6 ? ` and ${p.fits!.length - 6} more` : ""}</p>}
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs font-semibold">
                      <button onClick={() => setPaid(p)} className="underline decoration-dotted text-[#4a5878]">
                        {p.paid != null ? `paid $${Number(p.paid).toFixed(2)}${p.unit === "L" ? "/L" : " ea"}` : "add paid"}
                      </button>
                      {["cabin_filter", "engine_filter", "wiper", "battery"].includes(p.category ?? "") && (
                        <button onClick={() => setRetail(p)} className="underline decoration-dotted" style={{ color: p.retail != null ? NAVY : "#9b1c1c" }}>
                          {p.retail != null ? `retail $${Number(p.retail).toFixed(2)}` : "add retail"}
                        </button>
                      )}
                      {["oil_filter", "cabin_filter", "engine_filter"].includes(p.category ?? "") && (
                        <button onClick={() => setCarsOpen(carsOpen === p.id ? null : p.id)} className="underline decoration-dotted text-[#4a5878]">
                          {carsOpen === p.id ? "hide cars" : `cars${(p.fits?.length ?? 0) > 0 ? ` (${p.fits!.length})` : ""}`}
                        </button>
                      )}
                    </div>
                    {carsOpen === p.id && <FitCars part={p} onChanged={load} />}
                  </div>
                  <div className="flex items-center gap-2">
                    <button onClick={() => adjust(p, -step)} aria-label={`One less ${p.part_number}`} className="w-10 h-10 rounded-lg border font-bold text-lg" style={{ borderColor: LINE }}>−</button>
                    <button onClick={() => setCountTo(p)} aria-label={`Type the count for ${p.part_number}`} className="w-16 text-center font-extrabold underline decoration-dotted" style={{ color: low ? "#9b1c1c" : NAVY }}>{Number(p.on_hand)}{p.unit === "L" ? " L" : ""}</button>
                    <button onClick={() => adjust(p, step)} aria-label={`One more ${p.part_number}`} className="w-10 h-10 rounded-lg border font-bold text-lg" style={{ borderColor: LINE }}>+</button>
                  </div>
                </div>
              );
            })}
          </section>
        ))}
        <p className="text-xs text-[#4a5878] text-center">Stock goes up when you save a receipt and down when you finish a job. Use − / + to fix a count, or tap a count to type it.</p>
      </div>
      <OwnerNav />
    </div>
  );
}

/** Add stock by hand: what's already on the shelf, or bought without a receipt to snap. */
function AddStock({ onAdded }: { onAdded: () => void }) {
  const KINDS: [string, string][] = [["oil_filter", "Oil filter"], ["oil", "Oil"], ["cabin_filter", "Cabin filter"], ["engine_filter", "Engine air filter"], ["wiper", "Wiper"], ["battery", "Battery"], ["washer_fluid", "Washer fluid (litres)"], ["coolant", "Coolant (litres)"], ["gloves", "Gloves (boxes)"], ["shop_towels", "Shop towels (count of towels)"], ["other", "Other"]];
  const [open, setOpen] = useState(false); const [kind, setKind] = useState("oil_filter");
  const [pn, setPn] = useState(""); const [grade, setGrade] = useState(""); const [brand, setBrand] = useState(""); const [qty, setQty] = useState(""); const [cost, setCost] = useState(""); const [retail, setRetail] = useState("");
  const [busy, setBusy] = useState(false); const [msg, setMsg] = useState(""); const [ok, setOk] = useState(true);
  const field = "h-11 rounded-lg border px-2 text-base w-full bg-white";
  const fluid = kind === "washer_fluid" || kind === "coolant";
  const oil = kind === "oil", supply = kind === "gloves" || kind === "shop_towels" || fluid;
  if (!open) return <button onClick={() => { setOpen(true); setMsg(""); }} className="h-12 rounded-xl font-extrabold" style={{ background: GOLD, color: NAVY }}>+ Add stock</button>;
  async function save() {
    setBusy(true); setMsg("");
    const r = await fetch("/api/owner/stock", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "add", category: kind, partNumber: pn, oilGrade: grade, brand, qty: Number(qty), unitCost: cost === "" ? null : Number(cost), retail: retail === "" ? null : Number(retail) }) });
    const j = await r.json().catch(() => ({})); setBusy(false); setOk(!!j.ok);
    if (!j.ok) { setMsg(j.error || "Couldn't add it"); return; }
    setMsg(`Added. ${oil ? `${j.partNumber.replace("OIL-", "")} oil` : j.partNumber}: ${j.onHand}${oil || fluid ? " L" : ""} on hand now.`);
    setPn(""); setQty(""); setCost(""); onAdded();
  }
  return (
    <section className="bg-white rounded-2xl p-3 flex flex-col gap-2 border-2" style={{ borderColor: NAVY }}>
      <h2 className="font-extrabold text-lg">Add stock</h2>
      <label className="text-sm font-semibold flex flex-col gap-1">What
        <select value={kind} onChange={(e) => setKind(e.target.value)} className={field} style={{ borderColor: LINE }}>{KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      {oil ? (
        <label className="text-sm font-semibold flex flex-col gap-1">Oil grade<input value={grade} onChange={(e) => setGrade(e.target.value)} placeholder="0W-20" autoCapitalize="characters" className={field} style={{ borderColor: LINE }} /></label>
      ) : supply ? null : (
        <label className="text-sm font-semibold flex flex-col gap-1">Part number<input value={pn} onChange={(e) => setPn(e.target.value)} placeholder="e.g. 27356" autoCapitalize="characters" className={field} style={{ borderColor: LINE }} /></label>
      )}
      <div className="grid grid-cols-2 gap-2">
        <label className="text-sm font-semibold flex flex-col gap-1">{oil || fluid ? "Litres" : kind === "gloves" ? "Boxes" : kind === "shop_towels" ? "Towels" : "How many"}<input value={qty} onChange={(e) => setQty(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" placeholder={oil ? "e.g. 18.9" : fluid ? "e.g. 3.78 a jug" : "e.g. 6"} className={field} style={{ borderColor: LINE }} /></label>
        <label className="text-sm font-semibold flex flex-col gap-1">{oil || fluid ? "Cost per litre" : kind === "gloves" ? "Cost per box" : kind === "shop_towels" ? "Cost per towel" : "Cost each"} <span className="font-normal text-[#4a5878] text-xs">with HST, if you know</span>
          <input value={cost} onChange={(e) => setCost(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" placeholder="optional" className={field} style={{ borderColor: LINE }} /></label>
      </div>
      {["cabin_filter", "engine_filter", "wiper", "battery"].includes(kind) && (
        <label className="text-sm font-semibold flex flex-col gap-1">Retail price each <span className="font-normal text-[#4a5878] text-xs">the store&apos;s regular price, before tax. It&apos;s what customers pay for this part</span>
          <input value={retail} onChange={(e) => setRetail(e.target.value.replace(/[^\d.]/g, ""))} inputMode="decimal" placeholder="optional, e.g. 34.99" className={field} style={{ borderColor: LINE }} /></label>
      )}
      <label className="text-sm font-semibold flex flex-col gap-1">Brand <span className="font-normal text-[#4a5878] text-xs">optional</span><input value={brand} onChange={(e) => setBrand(e.target.value)} placeholder={oil ? "e.g. East Coast Lubricants" : "NAPA ProFormer"} className={field} style={{ borderColor: LINE }} /></label>
      {msg && <p className="text-sm font-semibold" style={{ color: ok ? "#1d6b3a" : "#9b1c1c" }} role="status">{msg}</p>}
      <div className="grid grid-cols-2 gap-2">
        <button onClick={() => setOpen(false)} className="h-11 rounded-lg border font-bold" style={{ borderColor: LINE }}>Done</button>
        <button onClick={save} disabled={busy || !qty || (oil ? !grade : !supply && !pn)} className="h-11 rounded-lg font-extrabold disabled:opacity-60" style={{ background: GOLD, color: NAVY }}>{busy ? "Adding…" : "Add"}</button>
      </div>
      <p className="text-xs text-[#4a5878]">Add one thing at a time; the form stays open for the next one. A cost you enter updates the prices HQ uses for quotes and profit.</p>
    </section>
  );
}

/** "2017-2021 Honda Civic 1.5L" covers 2019. */
function yearIn(car: string, y: number) {
  const m = car.match(/^(\d{4})(?:-(\d{4}))?/);
  return !!m && y >= Number(m[1]) && y <= Number(m[2] ?? m[1]);
}

/** Which cars this filter goes on: the cars that take it now (remove), and a search to add more. Changes the car's spec row. */
function FitCars({ part, onChanged }: { part: Part; onChanged: () => void }) {
  const [now, setNow] = useState<{ id: string; label: string }[] | null>(null);
  const [q, setQ] = useState(""); const [found, setFound] = useState<{ id: string; label: string; current: string | null }[]>([]);
  const [busy, setBusy] = useState(""); const [err, setErr] = useState("");
  const post = (body: object) => fetch("/api/owner/stock", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ partId: part.id, ...body }) }).then((r) => r.json());
  const loadNow = () => post({ action: "cars" }).then((d) => { if (d.ok) setNow(d.cars); else setErr(d.error || "Couldn't load the cars"); });
  useEffect(() => { loadNow(); }, [part.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  async function search() {
    setErr(""); const d = await post({ action: "carFind", q });
    if (d.ok) setFound(d.found); else setErr(d.error || "Couldn't search");
  }
  async function switchModel(c: { id: string; label: string; current: string | null }) {
    if (!window.confirm(`Put ${part.part_number} on every ${c.label.replace(/\s*\(.*$/, "")} that takes ${c.current}? Only those rows change.`)) return;
    setBusy(c.id); setErr("");
    const d = await post({ action: "carSetModel", specId: c.id });
    setBusy("");
    if (!d.ok) { setErr(d.error || "Couldn't switch them"); return; }
    setErr(`Switched ${d.changed} car${d.changed === 1 ? "" : "s"} from ${d.from} to ${d.value}.`);
    await loadNow(); await search(); onChanged();
  }
  async function set(specId: string, on: boolean) {
    setBusy(specId); setErr("");
    const d = await post({ action: "carSet", specId, on });
    setBusy("");
    if (!d.ok) { setErr(d.error || "Couldn't save"); return; }
    await loadNow(); await search(); onChanged();
  }
  return (
    <div className="mt-2 flex flex-col gap-2 rounded-lg border p-2 bg-white" style={{ borderColor: LINE }}>
      <p className="text-sm font-bold">Cars that take {part.part_number}</p>
      {now == null && !err && <p className="text-xs text-[#4a5878]">Loading…</p>}
      {now && now.length === 0 && <p className="text-xs text-[#4a5878]">No cars yet. Search below to add one.</p>}
      {(now ?? []).map((c) => (
        <div key={c.id} className="flex items-center justify-between gap-2 text-sm">
          <span className="min-w-0 truncate">{c.label}</span>
          <button disabled={busy === c.id} onClick={() => set(c.id, false)} className="h-9 px-3 rounded-lg border text-xs font-bold disabled:opacity-60" style={{ borderColor: LINE }}>Remove</button>
        </div>
      ))}
      <div className="flex gap-2 pt-1 border-t" style={{ borderColor: "#eef1f6" }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") search(); }} placeholder="Add a car: 2020 escape" className="h-10 flex-1 rounded-lg border px-2 text-sm" style={{ borderColor: LINE }} />
        <button onClick={search} className="h-10 px-3 rounded-lg border text-sm font-bold" style={{ borderColor: LINE }}>Find</button>
      </div>
      {found.map((c) => {
        const has = (now ?? []).some((x) => x.id === c.id);
        return (
          <div key={c.id} className="flex items-center justify-between gap-2 text-sm">
            <span className="min-w-0 truncate">{c.label}{c.current && !has ? <span className="text-xs text-[#4a5878]"> · takes {c.current}</span> : null}</span>
            {has ? <span className="text-xs text-[#1e6b3a] font-bold">on</span>
              : <div className="flex flex-col items-end gap-1 shrink-0">
                  <button disabled={busy === c.id} onClick={() => set(c.id, true)} className="h-9 px-3 rounded-lg text-xs font-bold disabled:opacity-60" style={{ background: GOLD, color: NAVY }}>{c.current ? "Switch this car" : "Add"}</button>
                  {c.current && <button disabled={busy === c.id} onClick={() => switchModel(c)} className="h-9 px-3 rounded-lg border text-xs font-bold disabled:opacity-60" style={{ borderColor: LINE }}>Switch all of this model</button>}
                </div>}
          </div>
        );
      })}
      {err && <p className="text-xs font-semibold text-[#9b1c1c]">{err}</p>}
    </div>
  );
}
