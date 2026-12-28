import { NextResponse } from "next/server";
import { z } from "zod";
import { isOurGmailScript } from "@/lib/accounting/payables/googleIdentity";
import { MAX_PARTS } from "@/lib/accounting/payables/http";
import { collectFile, countWaitingInbox, dropFileParts, PayableError, processInbox, processPendingInbox, recordRejectedFile, storeInbox } from "@/lib/accounting/payables/service";

export const maxDuration = 60;

const bodySchema = z.object({
  messageId: z.string().min(1).max(200),
  index: z.number().int().min(0).max(100),
  from: z.string().max(500),
  subject: z.string().max(1000),
  fileName: z.string().min(1).max(500),
  data: z.string(),
  // ไฟล์ใหญ่ถูกหั่นส่งทีละส่วน
  position: z.number().int().min(0).default(0),
  total: z.number().int().min(1).max(MAX_PARTS).default(1),
  // สคริปต์บอกว่าไฟล์ใหญ่เกินจะส่ง ให้ขึ้นเตือนในระบบแทน
  tooLarge: z.boolean().default(false),
});

/** รับไฟล์แนบจากสคริปต์ใน Gmail (docs/payables-gmail.gs) ทีละไฟล์
 * ใช้สคริปต์ฝั่ง Gmail แทนการให้ระบบล็อกอินอีเมลเอง จึงไม่ต้องเก็บรหัสผ่านอีเมลไว้ที่นี่ */
export async function POST(req: Request) {
  const expected = { email: process.env.PAYABLE_GMAIL_ACCOUNT, clientId: process.env.PAYABLE_GMAIL_CLIENT_ID };
  if (!(await isOurGmailScript(req.headers.get("authorization"), expected))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const json = await req.json().catch(() => null);
  if (json?.ping === true) return NextResponse.json({ retried: await processPendingInbox(), waiting: await countWaitingInbox() });
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 });
  const { messageId, index, from, subject, fileName, data, position, total, tooLarge } = parsed.data;
  const sourceRef = `email:${messageId}:${index}`;
  try {
    if (tooLarge) throw new PayableError("ไฟล์ใหญ่เกิน 20 MB");
    const file = await collectFile(sourceRef, position, total, Buffer.from(data, "base64"));
    if (!file) return NextResponse.json({ stored: false, partial: true });
    const { id, isNew } = await storeInbox({ source: "EMAIL", sourceRef, data: file, fileName, sender: from, subject });
    if (total > 1) await dropFileParts(sourceRef);
    // ไฟล์ใหญ่ไม่ให้ AI อ่านต่อในคำขอนี้ เวลาจะไม่พอ — คำขอ ping หลังส่งครบจะอ่านให้
    else if (isNew) await processInbox(id);
    return NextResponse.json({ stored: true, isNew });
  } catch (error) {
    if (!(error instanceof PayableError)) throw error;
    await recordRejectedFile({ sourceRef, fileName, sender: from, subject, reason: error.message });
    await dropFileParts(sourceRef);
    return NextResponse.json({ stored: false, error: error.message });
  }
}
