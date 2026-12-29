import { fetchLineContent, replyLine, verifyLineSignature } from "@/lib/accounting/payables/line";
import { fmtSatang } from "@/lib/accounting/money";
import { processInbox, storeInbox } from "@/lib/accounting/payables/service";

export const runtime = "nodejs";
export const maxDuration = 60;

interface LineEvent {
  type: string;
  replyToken?: string;
  source?: { type: string; groupId?: string; roomId?: string; userId?: string };
  message?: { id: string; type: string; text?: string; fileName?: string };
}

const allowedRooms = () => (process.env.PAYABLE_LINE_GROUP_IDS ?? "").split(",").map((id) => id.trim()).filter(Boolean);

async function handle(event: LineEvent): Promise<void> {
  const { message, replyToken, source } = event;
  if (event.type !== "message" || !message) return;
  const room = source?.groupId ?? source?.roomId ?? source?.userId ?? "";

  // พิมพ์ !id เพื่อเอารหัสไปตั้งค่า (รหัสกลุ่มบิล / รหัส LINE ของเจ้าของ) — LINE ไม่มีหน้าจอให้ดูเอง
  if (message.type === "text" && message.text?.trim() === "!id" && replyToken) return replyLine(replyToken, room);

  // รับบิลเฉพาะกลุ่มที่ตั้งค่าไว้ ไม่งั้นใครก็แอดบอทแล้วส่งบิลปลอมเข้าคิวได้
  if (!allowedRooms().includes(room) || !["image", "file"].includes(message.type)) return;
  if (message.type === "file" && !/\.(pdf|jpe?g|png)$/i.test(message.fileName ?? "")) return;

  const { id } = await storeInbox({
    source: "LINE",
    sourceRef: `line:${message.id}`,
    data: await fetchLineContent(message.id),
    fileName: message.fileName ?? `LINE-${message.id}.jpg`,
    sender: source?.userId ?? room,
  });
  // รับบิลเงียบๆ ไม่ให้รกกลุ่ม ทักเฉพาะบิลซ้ำเพราะคนส่งช่วยยืนยันได้ทันที ที่เหลือดูผลในเว็บ
  const duplicates = (await processInbox(id))?.filter((p) => p.duplicate) ?? [];
  if (!duplicates.length || !replyToken) return;
  await replyLine(replyToken, duplicates.map((p) => `สงสัยว่าซ้ำ รอบัญชีตรวจ\n${p.payeeName} — ${fmtSatang(p.amountSatang)} บาท`).join("\n\n"));
}

export async function POST(req: Request): Promise<Response> {
  const rawBody = await req.text();
  if (!verifyLineSignature(rawBody, req.headers.get("x-line-signature"))) return new Response("Invalid signature", { status: 401 });
  let events: LineEvent[];
  try {
    events = JSON.parse(rawBody).events ?? [];
  } catch {
    return new Response("Bad request", { status: 400 });
  }
  const results = await Promise.allSettled(events.map(handle));
  for (const result of results) if (result.status === "rejected") console.error("payables line event failed", result.reason);
  // เก็บไฟล์ไม่ได้ต้องตอบไม่สำเร็จ เพื่อให้ LINE ส่งซ้ำ (ส่งซ้ำได้ปลอดภัยเพราะ sourceRef ไม่ซ้ำ)
  return new Response("OK", { status: results.some((r) => r.status === "rejected") ? 500 : 200 });
}
