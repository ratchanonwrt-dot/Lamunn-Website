import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { splitForLine } from "./logic";

/** ใช้ LINE OA แยกจากบอทแปลภาษา เพราะหนึ่ง channel มี webhook ได้ที่เดียว */
const token = () => process.env.PAYABLE_LINE_ACCESS_TOKEN?.trim() ?? "";

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function verifyLineSignature(rawBody: string, signature: string | null): boolean {
  const secret = process.env.PAYABLE_LINE_CHANNEL_SECRET?.trim();
  if (!secret || !signature) return false;
  return safeEqual(createHmac("sha256", secret).update(rawBody).digest("base64"), signature);
}

export async function fetchLineContent(messageId: string): Promise<Buffer> {
  const response = await fetch(`https://api-data.line.me/v2/bot/message/${encodeURIComponent(messageId)}/content`, {
    headers: { Authorization: `Bearer ${token()}` },
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`ดึงไฟล์จาก LINE ไม่ได้ (${response.status})`);
  return Buffer.from(await response.arrayBuffer());
}

/** ตอบกลับในห้องเดิม (ไม่กินโควตาข้อความ) — ล้มเหลวได้โดยไม่กระทบการรับบิลที่บันทึกไปแล้ว */
export async function replyLine(replyToken: string, text: string): Promise<void> {
  await fetch("https://api.line.me/v2/bot/message/reply", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token()}` },
    body: JSON.stringify({ replyToken, messages: [{ type: "text", text: text.slice(0, 4500) }] }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined);
}

/** ส่งหาเจ้าของ คืนข้อความผิดพลาดแทนการ throw เพราะงานหลัก (ปิดรอบ/กระทบยอด) สำเร็จไปแล้ว ให้กดส่งซ้ำได้ */
export async function pushToOwner(text: string): Promise<string | null> {
  const to = process.env.PAYABLE_LINE_OWNER_ID?.trim();
  if (!token() || !to) return "ยังไม่ได้ตั้งค่า LINE ของเจ้าของ";
  const messages = splitForLine(text).map((chunk) => ({ type: "text", text: chunk }));
  try {
    for (let i = 0; i < messages.length; i += 5) {
      const response = await fetch("https://api.line.me/v2/bot/message/push", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token()}`, "X-Line-Retry-Key": randomUUID() },
        body: JSON.stringify({ to, messages: messages.slice(i, i + 5) }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) return `LINE ตอบผิดพลาด (${response.status})`;
    }
    return null;
  } catch {
    return "เชื่อมต่อ LINE ไม่ได้";
  }
}
