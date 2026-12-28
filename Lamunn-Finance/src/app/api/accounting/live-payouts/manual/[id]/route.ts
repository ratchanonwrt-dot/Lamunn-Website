import { NextRequest, NextResponse } from "next/server";
import { requireLivePayoutApi } from "@/lib/livePayoutAccess";
import { parseManualLivePayoutInput, updateManualLivePayout } from "@/lib/accounting/livePayoutWorkItems";

/** PUT — Admin แก้ไขรายการที่เพิ่มเอง โดยไม่อนุญาตให้แก้รายการต้นทางจากเว็บ Live */
export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  const staff = await requireLivePayoutApi();
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (staff.role !== "SUPER_ADMIN") {
    return NextResponse.json({ error: "เฉพาะ Admin เท่านั้นที่แก้ไขรายการได้" }, { status: 403 });
  }

  const body = (await req.json().catch(() => null)) ?? {};
  const parsed = parseManualLivePayoutInput(body);
  if (!parsed.data) return NextResponse.json({ error: parsed.error }, { status: 400 });

  const updated = await updateManualLivePayout(params.id, parsed.data);
  if (!updated) return NextResponse.json({ error: "ไม่พบรายการที่เพิ่มเอง" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
