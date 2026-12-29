import { NextResponse } from "next/server";
import { isIsoDate, parseBaht } from "./logic";
import { PayableError, type PayableEdit, type PartnerBilling, type PayableItemInput } from "./service";

/** ครอบทุก route: ข้อผิดพลาดที่ผู้ใช้แก้ได้ตอบ 409 พร้อมข้อความ ส่วนที่เหลือปล่อยเป็น 500 ให้เห็นใน log */
export async function respond(work: () => Promise<unknown>): Promise<NextResponse> {
  try {
    return NextResponse.json((await work()) ?? { ok: true });
  } catch (error) {
    if (error instanceof PayableError) return NextResponse.json({ error: error.message }, { status: 409 });
    throw error;
  }
}

export const forbidden = (message = "คุณไม่มีหน้าที่ทำรายการนี้") => NextResponse.json({ error: message }, { status: 403 });

export function requiredText(value: unknown, label: string, max = 500): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) throw new PayableError(`กรุณากรอก${label}`);
  return text.slice(0, max);
}

const optionalText = (value: unknown, max = 500) => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null);

export function requiredIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 500 || value.some((id) => typeof id !== "string")) {
    throw new PayableError("กรุณาเลือกอย่างน้อย 1 รายการ");
  }
  return value as string[];
}

/** ตรวจแค่ว่าเลือกมา ส่วนหมวดมีจริงไหม service ตรวจกับฐานข้อมูล */
export const requiredCategory = (value: unknown) => {
  if (typeof value !== "string" || !value) throw new PayableError("กรุณาเลือกหมวดค่าใช้จ่าย");
  return value;
};

export function parseItems(value: unknown): PayableItemInput[] {
  if (!Array.isArray(value)) return [];
  if (value.length > 100) throw new PayableError("แยกได้ไม่เกิน 100 รายการต่อใบ");
  return value.map((item, i) => {
    const amountSatang = parseBaht(item?.amount);
    if (!amountSatang) throw new PayableError(`รายการย่อยที่ ${i + 1} ยอดเงินต้องมากกว่า 0 บาท`);
    if (typeof item.category !== "string" || !item.category) throw new PayableError(`รายการย่อยที่ ${i + 1} ยังไม่เลือกหมวด`);
    return { description: requiredText(item.description, `ว่ารายการย่อยที่ ${i + 1} เป็นค่าอะไร`, 255), category: item.category, amountSatang, rentExtra: item.rentExtra === true };
  });
}

export function parseBilling(body: Record<string, unknown>): PartnerBilling {
  const storeIds = body.storeIds ?? [];
  if (!Array.isArray(storeIds) || storeIds.length > 200 || storeIds.some((id) => typeof id !== "string")) throw new PayableError("สาขาที่เลือกไม่ถูกต้อง");
  return {
    nickname: optionalText(body.nickname, 255),
    bankName: optionalText(body.bankName, 100),
    bankAccountNo: optionalText(body.bankAccountNo, 50),
    payCategory: body.payCategory ? requiredCategory(body.payCategory) : null,
    payPurpose: optionalText(body.payPurpose),
    storeIds: Array.from(new Set(storeIds as string[])),
  };
}

export function parseEdit(body: Record<string, unknown>): PayableEdit {
  const amountSatang = parseBaht(body.amount);
  const whtSatang = body.whtAmount === "" || body.whtAmount === undefined ? 0 : parseBaht(body.whtAmount);
  if (!amountSatang) throw new PayableError("จำนวนเงินต้องมากกว่า 0 บาท");
  if (whtSatang === null || whtSatang >= amountSatang) throw new PayableError("ภาษีหัก ณ ที่จ่ายต้องน้อยกว่ายอดบิล");
  return {
    payeeName: requiredText(body.payeeName, "ชื่อผู้รับเงิน", 255),
    amountSatang,
    whtSatang,
    purpose: requiredText(body.purpose, "ว่าเป็นค่าอะไร"),
    invoiceNo: optionalText(body.invoiceNo, 100),
    dueDate: isIsoDate(body.dueDate) ? body.dueDate : null,
    bankName: optionalText(body.bankName, 100),
    bankAccountNo: optionalText(body.bankAccountNo, 50),
    payeeAddress: optionalText(body.payeeAddress),
    category: body.category ? requiredCategory(body.category) : null,
    items: parseItems(body.items),
  };
}

/** อ่านไฟล์จากฟอร์ม — จำกัด 4 MB เพราะ Vercel ตัดคำขอที่ใหญ่กว่า 4.5 MB ก่อนถึงโค้ดเรา */
export async function readUpload(req: Request): Promise<{ data: Buffer; name: string }> {
  const file = (await req.formData()).get("file");
  if (!(file instanceof File) || file.size === 0) throw new PayableError("กรุณาเลือกไฟล์");
  if (file.size > 4 * 1024 * 1024) throw new PayableError("ไฟล์ใหญ่เกิน 4 MB");
  return { data: Buffer.from(await file.arrayBuffer()), name: file.name || "ไฟล์" };
}

export const MAX_PARTS = 7; // ส่วนละ 3 MB ครอบคลุม 20 MB

/** อ่านไฟล์หนึ่งส่วนจากหน้าอัปโหลดบิล */
export async function readPart(req: Request): Promise<{ uploadId: string; position: number; total: number; name: string; data: Buffer }> {
  const form = await req.formData();
  const file = form.get("file");
  const [position, total] = [Number(form.get("position")), Number(form.get("total"))];
  if (!(file instanceof File) || file.size === 0) throw new PayableError("กรุณาเลือกไฟล์");
  if (!Number.isInteger(total) || total < 1 || total > MAX_PARTS || !Number.isInteger(position) || position < 0 || position >= total) throw new PayableError("ไฟล์ใหญ่เกิน 20 MB");
  return { uploadId: requiredText(form.get("uploadId"), "รหัสไฟล์", 100), position, total, name: requiredText(form.get("name"), "ชื่อไฟล์"), data: Buffer.from(await file.arrayBuffer()) };
}
