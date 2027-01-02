// GET → how much is in the emergency fund. POST {saved} → set it (owners type it in from the bank).
import { NextRequest, NextResponse } from "next/server";
import { currentOwner } from "@/lib/os/auth";
import { sbGet, sbInsert } from "@/lib/os/db";

export const dynamic = "force-dynamic";
const KEY = "emergency_fund";

export async function GET() {
  if (!currentOwner()) return NextResponse.json({ error: "Please sign in" }, { status: 401 });
  const [row] = await sbGet<{ value: { saved?: number } | null }>(`app_secrets?select=value&key=eq.${KEY}`).catch(() => []);
  return NextResponse.json({ ok: true, saved: Number(row?.value?.saved) || 0 });
}

export async function POST(req: NextRequest) {
  if (!currentOwner()) return NextResponse.json({ error: "Please sign in" }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const saved = Math.round(Number(body.saved) * 100) / 100;
  if (!Number.isFinite(saved) || saved < 0 || saved > 1_000_000) return NextResponse.json({ ok: false, error: "Type the amount in the fund, in dollars" }, { status: 400 });
  const r = await sbInsert("app_secrets", { key: KEY, value: { saved } }, { upsertOn: "key" });
  return NextResponse.json(r.ok ? { ok: true, saved } : { ok: false, error: "Couldn't save it" }, { status: r.ok ? 200 : 500 });
}
