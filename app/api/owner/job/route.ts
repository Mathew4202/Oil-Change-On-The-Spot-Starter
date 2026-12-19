// GET ?booking=ID → job context. POST {action: start|finish|pay|resend, ...}
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { currentOwner } from "@/lib/os/auth";
import { sbPatch, sbGet, sbInsert, sbDelete, enc } from "@/lib/os/db";
import { jobContext, startJob, unstartJob, aheadNow, finishJob, recordPayment, sendReceipt, setCustomerNote, payVisit, reviewIfDue, editPayment, recostJob, fixCarFromVin } from "@/lib/os/jobs";
const PayMethod = z.enum(["card_terminal", "cash", "etransfer", "card_online"]);
import { payReady, claimByTxn } from "@/lib/os/payments";
import { payLink, textCustomer } from "@/lib/os/customer-texts";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const Check = z.object({ status: z.enum(["ok", "soon", "now"]), note: z.string().max(200).optional() });
const Finish = z.object({
  action: z.literal("finish"), bookingId: z.string().uuid(),
  km: z.number().int().min(0).max(2_000_000).nullable().optional(),
  vin: z.string().max(25).nullable().optional(),
  oilGrade: z.string().max(20).nullable().optional(), oilLitres: z.number().min(0).max(40).nullable().optional(),
  filterPart: z.string().max(20).nullable().optional(),
  inspection: z.record(z.string(), Check).optional(),
  extraLines: z.array(z.object({ label: z.string().max(80), amount: z.number().min(-2000).max(5000) })).max(10).optional(),
  doneBy: z.string().regex(/^[a-z0-9_-]{2,30}$/).optional(), notes: z.string().max(1000).optional(), customerNote: z.string().max(600).optional(),
  payMethod: z.enum(["card_terminal", "cash", "etransfer", "card_online"]).nullable().optional(),
  tip: z.number().min(0).max(1000).nullable().optional(),
  email: z.string().email().nullable().optional().or(z.literal("")), sendReceipt: z.boolean().optional(),
  bill: z.boolean().optional(),   // not paid on site: email the receipt with a Pay button and text them the pay link
  planBill: z.boolean().optional(),   // maintenance plan: put what's owed on their next monthly bill
});

export async function GET(req: NextRequest) {
  if (!currentOwner()) return NextResponse.json({ error: "Please sign in" }, { status: 401 });
  const id = req.nextUrl.searchParams.get("booking") || "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "bad id" }, { status: 400 });
  const ctx = await jobContext(id);
  const stores = ctx ? await (await import("@/lib/os/part-alias")).loadStores().catch(() => ({})) : {};
  // what was typed on the job before it's finished, on any phone or tablet (kept on our side, not just the device)
  const [d] = ctx && !ctx.job ? await sbGet<{ value: Record<string, unknown> }>(`app_secrets?select=value&key=eq.${enc(`jobdraft:${id}`)}`).catch(() => []) : [];
  return ctx ? NextResponse.json({ ...ctx, payOnline: payReady(), stores, draft: d?.value ?? null }) : NextResponse.json({ error: "Not found" }, { status: 404 });
}

export async function POST(req: NextRequest) {
  const owner = currentOwner();
  if (!owner) return NextResponse.json({ error: "Please sign in" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  // "we're ahead" is about the day, not one visit: no booking id
  if (body.action === "ahead") return NextResponse.json({ ok: await aheadNow(String(body.date ?? ""), body.from ?? null) });
  const id = String(body.bookingId || "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "bad id" }, { status: 400 });
  try {
    if (body.action === "start") return NextResponse.json({ ok: await startJob(id) });
    if (body.action === "unstart") return NextResponse.json({ ok: await unstartJob(id) });
    if (body.action === "draft") {   // the job form as it's being filled in: saved so any device picks it up
      const draft = body.draft && typeof body.draft === "object" ? body.draft : null;
      if (!draft || JSON.stringify(draft).length > 20000) return NextResponse.json({ error: "bad draft" }, { status: 400 });
      const r = await sbInsert("app_secrets", { key: `jobdraft:${id}`, value: { ...draft, at: Date.now(), by: owner } }, { upsertOn: "key" });
      return NextResponse.json({ ok: r.ok });
    }
    if (body.action === "finish") {
      const p = Finish.safeParse(body);
      if (!p.success) return NextResponse.json({ error: "Please check the job details", details: p.error.flatten() }, { status: 400 });
      const r = await finishJob({ ...p.data, email: p.data.email || null }, owner);
      if (r.ok) await sbDelete("app_secrets", `key=eq.${enc(`jobdraft:${id}`)}`).catch(() => null);
      return NextResponse.json(r, { status: r.ok ? 200 : 400 });
    }
    if (body.action === "pay") {
      const method = z.enum(["card_terminal", "cash", "etransfer", "card_online"]).safeParse(body.method);
      const ctx = await jobContext(id);
      if (!method.success || !ctx?.job) return NextResponse.json({ error: "Finish the job first, then pick how they paid" }, { status: 400 });
      if (ctx.job.imported_from === "job_tracker") return NextResponse.json({ error: "This job is already in your Job Tracker sheet, so it's already counted." }, { status: 400 });
      const tip = Math.min(1000, Math.max(0, Number(body.tip) || 0));
      const due = Math.max(0, Math.round((Number(ctx.job.total) + Number(ctx.job.late_fee ?? 0) + Number(ctx.job.late_interest ?? 0) - (ctx.paid - Number(ctx.job.tip ?? 0))) * 100) / 100);   // late charges included
      // several cars on one visit: every car gets paid the same way
      if (!(ctx.group && await payVisit(id, method.data, owner, tip, { noReview: true }))) await recordPayment(id, due, method.data, owner, tip, { noReview: true });
      const receipt = body.sendReceipt === false ? null : await sendReceipt(String(ctx.job.id), body.email || null);
      await reviewIfDue(id).catch(() => null);   // receipt first, then the thank-you
      return NextResponse.json({ ok: true, receipt });
    }
    if (body.action === "vin") {   // a VIN typed or snapped on the job: read it, and fix the car if it was booked wrong
      const r = await fixCarFromVin(id, String(body.vin || ""));
      return NextResponse.json(r, { status: r.ok ? 200 : 400 });
    }
    if (body.action === "recost") {   // work the costs out again from today's prices
      const r = await recostJob(id);
      return NextResponse.json(r, { status: r.ok ? 200 : 400 });
    }
    if (body.action === "fixPay") {   // wrong tip or payment type on a paid job
      const m = body.method == null ? null : PayMethod.safeParse(body.method);
      if (m && !m.success) return NextResponse.json({ error: "Pick how they paid" }, { status: 400 });
      const r = await editPayment(id, { tip: body.tip == null ? null : Number(body.tip), method: m?.success ? m.data : null }, owner);
      return NextResponse.json(r, { status: r.ok ? 200 : 400 });
    }
    if (body.action === "close") {   // job already logged in the sheet: just close the booking
      const ctx = await jobContext(id);
      if (ctx?.job?.imported_from !== "job_tracker") return NextResponse.json({ error: "Use Finish job for this one" }, { status: 400 });
      const at = String(ctx.job.done_at || new Date().toISOString());
      await sbPatch("bookings", `id=eq.${id}`, { status: "done", finished_at: at, ...(ctx.booking.paid_at ? {} : { paid_at: at }) });
      return NextResponse.json({ ok: true });
    }
    if (body.action === "addCar") {   // on site: they want another car done too
      const A = z.object({ year: z.number().int().min(1980).max(2030), make: z.string().trim().min(1).max(40), model: z.string().trim().min(1).max(60), engine: z.string().trim().max(20).optional(),
        job: z.enum(["oil_change", "seasonal", "parts", "diagnostic", "tires", "rotation"]).optional(), addons: z.array(z.enum(["wipers", "cabin_filter", "engine_filter", "battery", "tires", "rotation", "oil_change", "coolant", "washer_fluid"])).max(7).optional() }).safeParse(body.car);
      if (!A.success) return NextResponse.json({ error: "Add the car's year, make and model" }, { status: 400 });
      const { addCarToVisit } = await import("@/lib/os/add-car");
      const r = await addCarToVisit(id, A.data, owner);
      return NextResponse.json(r, { status: r.ok ? 200 : 400 });
    }
    if (body.action === "claim") {   // paid by card online, but HQ didn't hear back: check the Converge transaction ID
      const r = await claimByTxn(id, String(body.txnId || ""), body.force === true);
      return NextResponse.json(r, { status: r.ok ? 200 : 400 });
    }
    if (body.action === "paylink") {   // text them a link to pay online
      const ctx = await jobContext(id);
      if (!ctx?.job || !ctx.job.receipt_token) return NextResponse.json({ error: "Finish the job first" }, { status: 400 });
      if (!ctx.customer?.phone) return NextResponse.json({ error: "No phone number on file" }, { status: 400 });
      const due = Math.max(0, Math.round((Number(ctx.job.total) + Number(ctx.job.late_fee ?? 0) + Number(ctx.job.late_interest ?? 0) - (ctx.paid - Number(ctx.job.tip ?? 0))) * 100) / 100);   // late charges included
      if (due <= 0) return NextResponse.json({ error: "Nothing left to pay" }, { status: 400 });
      const vars = { total: `$${due.toFixed(2)}`, pay_link: payLink(String(ctx.job.receipt_token)) };
      let r = await textCustomer("pay_request", ctx.customer, vars, id);
      if (r.status === "template_off") {   // the saved wording is missing or switched off: send the standard one
        const { sendSms, fill } = await import("@/lib/os/sms");
        r = await sendSms(ctx.customer.phone, fill("Hi {first_name}, thanks for having us! Your total is {total}. E-transfer preferred, or pay by card here: {pay_link}\n- Mathew, Oil Change On The Spot",
          { first_name: ctx.customer.first_name?.trim() || "there", ...vars }), { kind: "pay_request", customerId: ctx.customer.id, bookingId: id });
      }
      return NextResponse.json({ ok: true, sms: r });
    }
    if (body.action === "resend") {
      const ctx = await jobContext(id);
      if (!ctx?.job) return NextResponse.json({ error: "No receipt yet" }, { status: 400 });
      if (typeof body.customerNote === "string") await setCustomerNote(String(ctx.job.id), body.customerNote);
      return NextResponse.json({ ok: true, receipt: await sendReceipt(String(ctx.job.id), body.email || null) });
    }
    return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: "Something went wrong", detail: String(e) }, { status: 500 });
  }
}
