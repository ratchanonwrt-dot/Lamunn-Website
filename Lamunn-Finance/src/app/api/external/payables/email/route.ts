import { NextResponse } from "next/server";
import { z } from "zod";
import { safeEqual } from "@/lib/accounting/payables/line";
import { countWaitingInbox, PayableError, processInbox, processPendingInbox, storeInbox } from "@/lib/accounting/payables/service";

export const maxDuration = 60;

const bodySchema = z.object({
  messageId: z.string().min(1).max(200),
  index: z.number().int().min(0).max(100),
  from: z.string().max(500),
  subject: z.string().max(1000),
  fileName: z.string().min(1).max(500),
  data: z.string().min(1),
});

/** รับไฟล์แนบจากสคริปต์ใน Gmail (docs/payables-gmail.gs) ทีละไฟล์
 * ใช้สคริปต์ฝั่ง Gmail แทนการให้ระบบล็อกอินอีเมลเอง จึงไม่ต้องเก็บรหัสผ่านอีเมลไว้ที่นี่ */
export async function POST(req: Request) {
  const secret = process.env.PAYABLE_INBOX_SECRET?.trim();
  if (!secret || !safeEqual(req.headers.get("authorization") ?? "", `Bearer ${secret}`)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const json = await req.json().catch(() => null);
  if (json?.ping === true) return NextResponse.json({ retried: await processPendingInbox(), waiting: await countWaitingInbox() });
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) return NextResponse.json({ error: "ข้อมูลไม่ถูกต้อง" }, { status: 400 });
  const { messageId, index, from, subject, fileName, data } = parsed.data;
  try {
    const { id, isNew } = await storeInbox({
      source: "EMAIL",
      sourceRef: `email:${messageId}:${index}`,
      data: Buffer.from(data, "base64"),
      fileName,
      sender: from,
      subject,
    });
    if (isNew) await processInbox(id);
    return NextResponse.json({ stored: true, isNew });
  } catch (error) {
    if (error instanceof PayableError) return NextResponse.json({ stored: false, error: error.message });
    throw error;
  }
}
