import { parseDateOnly } from "@/lib/dates";

export class JournalTaxInvoiceDateError extends Error {}

/** วันที่ใบกำกับต้องเป็นวันจริง เพราะใช้ทั้งจัดลำดับรายงานและตรวจเอกสารซ้ำ */
export function parseJournalTaxInvoiceDate(value: unknown, fallback: Date): Date {
  const raw = String(value ?? "").trim() || fallback.toISOString().slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) throw new JournalTaxInvoiceDateError("กรอกวันที่ตามใบกำกับภาษีให้ถูกต้อง");

  const parsed = parseDateOnly(raw);
  if (
    parsed.getUTCFullYear() !== Number(match[1])
    || parsed.getUTCMonth() + 1 !== Number(match[2])
    || parsed.getUTCDate() !== Number(match[3])
  ) {
    throw new JournalTaxInvoiceDateError("กรอกวันที่ตามใบกำกับภาษีให้ถูกต้อง");
  }
  return parsed;
}

export function journalTaxInvoiceDate(metadataDate: string | null | undefined, entryDate: Date): Date {
  try {
    return parseJournalTaxInvoiceDate(metadataDate, entryDate);
  } catch {
    // ข้อมูลเก่าที่ไม่มี/เคยเก็บวันที่ผิดต้องยังเปิดรายงานได้ โดยย้อนกลับไปใช้วันที่ใบสำคัญเดิม
    return entryDate;
  }
}
