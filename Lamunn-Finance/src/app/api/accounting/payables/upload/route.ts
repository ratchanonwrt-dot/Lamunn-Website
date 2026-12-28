import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireSectionApi } from "@/lib/permissions";
import { readPart, respond } from "@/lib/accounting/payables/http";
import { collectFile, dropFileParts, storeInbox } from "@/lib/accounting/payables/service";

export const maxDuration = 60;

/** รับไฟล์อย่างเดียว ส่วนสุดท้ายคืน id ให้หน้าเว็บสั่ง AI อ่านแยกอีกคำขอ (inbox/[id])
 * ไฟล์ใหญ่ถ้ารับและอ่านในคำขอเดียวจะเกิน 60 วินาทีของ Vercel */
export async function POST(req: NextRequest) {
  const staff = await requireSectionApi("ACCOUNTING", "edit");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return respond(async () => {
    const { uploadId, position, total, name, data: part } = await readPart(req);
    const ref = `upload:${staff.staffId}:${uploadId}`;
    const data = await collectFile(ref, position, total, part);
    if (!data) return { id: null };
    const sourceRef = `upload:${createHash("sha256").update(data).digest("hex")}`;
    const { id, isNew } = await storeInbox({ source: "UPLOAD", sourceRef, data, fileName: name, createdBy: staff.staffName });
    await dropFileParts(ref);
    return { id, isNew };
  });
}
