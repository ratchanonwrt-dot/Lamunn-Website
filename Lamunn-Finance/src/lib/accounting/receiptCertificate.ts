import { signedInputToSatang } from "./money";

export const RECEIPT_CERTIFICATE_LINE_COUNT = 24;

export type ReceiptCertificateLine = {
  id: number;
  date: string;
  detail: string;
  amount: string;
  note: string;
};

export function createReceiptCertificateLines(): ReceiptCertificateLine[] {
  return Array.from({ length: RECEIPT_CERTIFICATE_LINE_COUNT }, (_, index) => ({
    id: index + 1,
    date: "",
    detail: "",
    amount: "",
    note: "",
  }));
}

export function receiptCertificateTotalSatang(lines: ReceiptCertificateLine[]): number {
  return lines.reduce((total, line) => total + Math.max(0, signedInputToSatang(line.amount)), 0);
}

/** input type=date เก็บเป็น ค.ศ. แต่เอกสารภาษาไทยต้องแสดงวัน/เดือน/ปี พ.ศ. */
export function formatReceiptCertificateDate(value: string): string {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return "";
  return `${Number(match[3])}/${Number(match[2])}/${Number(match[1]) + 543}`;
}
