// Owners: POST {bookingId, action: "cancel"|"cancelFee"|"move"|"price"|"edit", start?, reason?, tellCustomer?, price? (before HST), edit?}
// GET ?bookingId= → the details the edit screen fills in
import { NextRequest, NextResponse } from "next/server";
import { familyPrice, setFamilyPrice } from "@/lib/os/family-price";
import { currentOwner } from "@/lib/os/auth";
import { bookingById, cancelBooking, setCancelFee, removeDiagnostic, addOilChange, moveBooking, setPrice, editBooking, bookingForEdit, addCarsToVisit, removeCarFromVisit } from "@/lib/os/manage";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!currentOwner()) return NextResponse.json({ error: "Please sign in" }, { status: 401 });
  const id = req.nextUrl.searchParams.get("bookingId") || "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "bad id" }, { status: 400 });
  const d = await bookingForEdit(id);
  return d ? NextResponse.json(d) : NextResponse.json({ error: "Booking not found" }, { status: 404 });
}

export async function POST(req: NextRequest) {
  const owner = currentOwner();
  if (!owner) return NextResponse.json({ error: "Please sign in" }, { status: 401 });
  const { bookingId, action, start, reason, chargeFee, price, edit, tell, on, line, count, car } = await req.json().catch(() => ({}));
  if (!/^[0-9a-f-]{36}$/i.test(String(bookingId || ""))) return NextResponse.json({ error: "bad id" }, { status: 400 });
  const b = await bookingById(bookingId);
  if (!b) return NextResponse.json({ error: "Booking not found" }, { status: 404 });
  const r = action === "cancel" ? await cancelBooking(b, owner, String(reason || "").slice(0, 200), { chargeFee: typeof chargeFee === "number" ? chargeFee : chargeFee === true })
    : action === "cancelFee" ? await setCancelFee(b.id, Number(price))
    : action === "removeDiagnostic" ? await removeDiagnostic(b.id)
    : action === "addOil" ? await addOilChange(b.id)
    : action === "move" ? await moveBooking(b, String(start || ""), owner)
    : action === "familyPreview" ? await familyPrice(b.id)
    : action === "family" ? await setFamilyPrice(b.id, owner, on !== false, tell === true)
    : action === "price" ? await setPrice(b.id, Number(price), owner, tell === true, typeof line === "string" && line ? line.slice(0, 200) : undefined)
    : action === "edit" ? await editBooking(b.id, edit && typeof edit === "object" ? edit : {}, owner)
    : action === "removeCar" ? await removeCarFromVisit(b, owner)
    : action === "addCars" ? await addCarsToVisit(b, Number(count), car && typeof car === "object" ? car : null, owner, typeof start === "string" && start ? start : null)
    : { ok: false, error: "Unknown action" };
  return NextResponse.json(r, { status: r.ok ? 200 : 400 });
}
