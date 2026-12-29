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

const accountingRoom = () => process.env.PAYABLE_LINE_TEAM_ID?.trim() ?? "";
const purchasingRoom = () => process.env.PAYABLE_LINE_PURCHASING_ID?.trim() ?? "";

/** รับบิลเฉพาะสองกลุ่มนี้ ไม่งั้นใครก็แอดบอทแล้วส่งบิลปลอมเข้าคิวได้ */
export const isBillRoom = (room: string) => Boolean(room) && [accountingRoom(), purchasingRoom()].includes(room);

/** ข้อความที่พิมพ์อ่านเฉพาะของเจ้าของในกลุ่มบัญชี ไม่งั้นแชตคุยงานของทุกคนในกลุ่มจะถูกส่งให้ AI */
export function readsTextFrom(room: string, userId: string | undefined): boolean {
  const owner = process.env.PAYABLE_LINE_OWNER_ID?.trim();
  return Boolean(owner) && userId === owner && Boolean(room) && room === accountingRoom();
}

/** ส่งเข้ากลุ่มบัญชี */
export async function pushToAccounting(text: string): Promise<string | null> {
  const to = accountingRoom();
  return to ? push(to, text) : "ยังไม่ได้ตั้งค่ากลุ่มบัญชี";
}

/** ส่งเข้าทั้งกลุ่มบัญชีและกลุ่มจัดซื้อ กลุ่มหนึ่งล้มเหลวอีกกลุ่มต้องยังได้รับ */
export async function pushToAllRooms(text: string): Promise<string | null> {
  const to = purchasingRoom();
  const [accounting, purchasing] = await Promise.all([pushToAccounting(text), to ? push(to, text) : "ยังไม่ได้ตั้งค่ากลุ่มจัดซื้อ"]);
  return [accounting && `กลุ่มบัญชี: ${accounting}`, purchasing && `กลุ่มจัดซื้อ: ${purchasing}`].filter(Boolean).join(" / ") || null;
}

/** คืนข้อความผิดพลาดแทนการ throw เพราะงานหลัก (ปิดรอบ/กระทบยอด) สำเร็จไปแล้ว ให้กดส่งซ้ำได้ */
async function push(to: string, text: string): Promise<string | null> {
  if (!token()) return "ยังไม่ได้ตั้งค่า LINE";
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
