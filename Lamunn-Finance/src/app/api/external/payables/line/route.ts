import { fetchLineContent, isBillRoom, readsTextFrom, replyLine, verifyLineSignature } from "@/lib/accounting/payables/line";
import { fmtSatang } from "@/lib/accounting/money";
import { processInbox, storeInbox, TEXT_MIME } from "@/lib/accounting/payables/service";

export const runtime = "nodejs";
export const maxDuration = 60;

interface LineEvent {
  type: string;
  replyToken?: string;
  source?: { type: string; groupId?: string; roomId?: string; userId?: string };
  message?: { id: string; type: string; text?: string; fileName?: string };
}

async function handle(event: LineEvent): Promise<void> {
  const { message, replyToken, source } = event;
  if (event.type !== "message" || !message) return;
  const room = source?.groupId ?? source?.roomId ?? source?.userId ?? "";

  // พิมพ์ !id เพื่อเอารหัสไปตั้งค่า — LINE ไม่มีหน้าจอให้ดูเอง
  if (message.type === "text" && message.text?.trim() === "!id" && replyToken) return replyLine(replyToken, room);

  if (!isBillRoom(room) || !["image", "file", "text"].includes(message.type)) return;
  // ไม่มีตัวเลขเลย = ไม่มียอดเงิน เป็นแชตทั่วไป ไม่ต้องส่งให้ AI
  const text = message.type === "text" ? message.text?.trim() ?? "" : null;
  if (text !== null && (!readsTextFrom(room, source?.userId) || !/[\d๐-๙]{2}/.test(text))) return;
  if (message.type === "file" && !/\.(pdf|jpe?g|png)$/i.test(message.fileName ?? "")) return;

  const { id } = await storeInbox({
    source: "LINE",
    sourceRef: `line:${message.id}`,
    data: text === null ? await fetchLineContent(message.id) : Buffer.from(text),
    mimeType: text === null ? undefined : TEXT_MIME,
    fileName: message.fileName ?? `LINE-${message.id}.${text === null ? "jpg" : "txt"}`,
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
