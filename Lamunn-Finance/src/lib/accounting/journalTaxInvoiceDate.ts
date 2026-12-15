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

export function normalizeJournalTaxDocumentNo(value: unknown) {
  return String(value ?? "").trim().toLocaleUpperCase("th-TH").replace(/\s+/g, "");
}

/** สร้างแผนที่วันที่ต่อใบกำกับจากบรรทัดในแท็บภาษีซื้อ โดยใช้วันที่ส่วนหัวเป็นค่าเริ่มต้นสำหรับข้อมูลเก่า */
export function journalTaxInvoiceDatesByDocNo(
  lines: { docNo?: unknown; taxInvoiceDate?: unknown }[],
  fallback: Date,
) {
  const result: Record<string, string> = {};
  for (const line of lines) {
    const docNo = normalizeJournalTaxDocumentNo(line.docNo);
    if (!docNo) continue;
    const invoiceDate = parseJournalTaxInvoiceDate(line.taxInvoiceDate, fallback).toISOString().slice(0, 10);
    if (result[docNo] && result[docNo] !== invoiceDate) {
      throw new JournalTaxInvoiceDateError(`เลขที่ใบกำกับ ${String(line.docNo).trim()} ระบุวันที่ไม่ตรงกัน`);
    }
    result[docNo] = invoiceDate;
  }
  return result;
}
