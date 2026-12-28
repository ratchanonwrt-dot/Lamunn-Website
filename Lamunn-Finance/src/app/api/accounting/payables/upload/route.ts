import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireSectionApi } from "@/lib/permissions";
import { readUpload, respond } from "@/lib/accounting/payables/http";
import { PayableError, processInbox, storeInbox } from "@/lib/accounting/payables/service";

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const staff = await requireSectionApi("ACCOUNTING", "edit");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return respond(async () => {
    const { data, name } = await readUpload(req);
    const sourceRef = `upload:${createHash("sha256").update(data).digest("hex")}`;
    const { id, isNew } = await storeInbox({ source: "UPLOAD", sourceRef, data, fileName: name, createdBy: staff.staffName });
    const created = await processInbox(id);
    if (created === null) throw new PayableError(isNew ? "AI อ่านไฟล์ไม่สำเร็จ ดูสาเหตุในแท็บ \"อ่านไม่สำเร็จ\"" : "ไฟล์นี้เคยอัปโหลดแล้ว");
    return { created };
  });
}
