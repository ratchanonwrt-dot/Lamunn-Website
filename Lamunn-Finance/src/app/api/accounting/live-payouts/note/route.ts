import { NextRequest, NextResponse } from "next/server";
import { requireLivePayoutApi } from "@/lib/livePayoutAccess";
import { canEditLivePayoutNote } from "@/lib/accounting/livePayoutNoteAccess";
import { fetchLivePayouts } from "@/lib/accounting/livePayouts";
import {
  normalizeLivePayoutNote,
  setExternalLivePayoutNote,
  setManualLivePayoutNote,
} from "@/lib/accounting/livePayoutWorkItems";

/** POST — บันทึกหมายเหตุของรายการทำจ่าย */
export async function POST(req: NextRequest) {
  const staff = await requireLivePayoutApi();
  if (!staff || !(await canEditLivePayoutNote(staff))) {
    return NextResponse.json({ error: "บัญชีนี้ไม่มีสิทธิ์แก้ไขหมายเหตุ" }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const note = typeof body?.note === "string" ? normalizeLivePayoutNote(body.note) : null;
  if (!note) return NextResponse.json({ error: "กรุณากรอกหมายเหตุก่อนบันทึก" }, { status: 400 });

  if (body.source === "MANUAL") {
    const id = String(body.workItemId ?? "").trim();
    if (!id) return NextResponse.json({ error: "ไม่พบรายการที่ต้องการแก้ไข" }, { status: 400 });
    const updated = await setManualLivePayoutNote(id, note);
    if (!updated) return NextResponse.json({ error: "ไม่พบรายการที่ต้องการแก้ไข" }, { status: 404 });
    return NextResponse.json({ ok: true, note });
  }

  const sourceId = String(body.sourceId ?? "").trim();
  const date = typeof body.date === "string" ? body.date : "";
  if (body.source !== "LIVE" || !sourceId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ error: "ไม่พบรายการจากเว็บ Live" }, { status: 400 });
  }
  const { rows, error } = await fetchLivePayouts(date, date);
  if (error) return NextResponse.json({ error }, { status: 502 });
  const payout = rows.find((row) => row.id === sourceId);
  if (!payout) return NextResponse.json({ error: "ไม่พบรายการจากเว็บ Live" }, { status: 404 });

  try {
    await setExternalLivePayoutNote(payout, note, staff.staffName ?? null);
    return NextResponse.json({ ok: true, note });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
}
