import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createReceiptCertificateLines,
  formatReceiptCertificateDate,
  receiptCertificateTotalSatang,
  RECEIPT_CERTIFICATE_LINE_COUNT,
} from "../src/lib/accounting/receiptCertificate";

function check(name: string, actual: unknown, expected: unknown) {
  if (actual !== expected) throw new Error(`${name}: expected ${String(expected)}, received ${String(actual)}`);
  console.log(`PASS: ${name}`);
}

async function main() {
  const lines = createReceiptCertificateLines();
  check("จำนวนบรรทัดตรงกับไฟล์ต้นฉบับ", lines.length, RECEIPT_CERTIFICATE_LINE_COUNT);
  lines[0].amount = "1,250.50";
  lines[1].amount = "249.50";
  check("รวมจำนวนเงินเป็นสตางค์โดยไม่ใช้ float", receiptCertificateTotalSatang(lines), 150000);
  check("วันที่แสดงเป็น พ.ศ.", formatReceiptCertificateDate("2090-01-02"), "2/1/2633");

  const nav = await readFile(join(process.cwd(), "src/components/Nav.tsx"), "utf8");
  const page = await readFile(join(process.cwd(), "src/app/(app)/accounting/assistant/receipt-certificate/page.tsx"), "utf8");
  const artwork = await readFile(join(process.cwd(), "src/components/accounting/ReceiptCertificateArtwork.tsx"), "utf8");
  check("เมนูรีพอร์ตมีหมวด Assistant", nav.includes('{ label: "Assistant", items: assistantReportItems }'), true);
  check("เมนูเชื่อมไปหน้าใบรับรอง", nav.includes('/accounting/assistant/receipt-certificate'), true);
  check("หน้าจอตรวจสิทธิ์บัญชีเดิม", page.includes('requireSectionPage("ACCOUNTING")'), true);
  check("แบบพิมพ์มีผู้เบิกจ่ายและผู้อนุมัติ", artwork.includes("(ผู้เบิกจ่าย)") && artwork.includes("(ผู้อนุมัติ)"), true);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
