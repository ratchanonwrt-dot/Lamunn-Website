import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  createReceiptCertificateLines,
  formatReceiptCertificateDate,
  receiptCertificateTotalSatang,
  RECEIPT_CERTIFICATE_LINE_COUNT,
} from "../src/lib/accounting/receiptCertificate";
import { buildReceiptCertificatePostingInitial, findKasikornAccount } from "../src/lib/accounting/receiptCertificatePosting";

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
  const postingAccounts = [
    { id: "expense", code: "53010", nameTh: "ค่าใช้จ่ายสำนักงาน", type: "EXPENSE" as const },
    { id: "bank", code: "11122.01", nameTh: "S/A กสิกรไทย 2138517007", type: "ASSET" as const },
  ];
  const posting = buildReceiptCertificatePostingInitial({
    id: "[test]-receipt-2090",
    docNo: "RC-3301-0001",
    periodEnd: new Date("2090-01-31T00:00:00.000Z"),
    lines: [
      { detail: "[test] ค่าใช้จ่าย 1", amountSatang: 3000000, note: null },
      { detail: "[test] ค่าใช้จ่าย 2", amountSatang: 1800000, note: null },
    ],
  }, postingAccounts);
  check("เลือกบัญชีกสิกรจากผังบัญชี", findKasikornAccount(postingAccounts)?.id, "bank");
  check("วันที่ลงบัญชีใช้ช่องถึงวันที่", posting?.date, "2090-01-31");
  check("เตรียมสมุดรายวันจ่าย", posting?.journalType, "PAYMENT");
  check("เบิกเงินล่วงหน้าเป็นเดบิตยอดรวมบรรทัดเดียว", posting?.lines.length, 2);
  check("เดบิตให้ผู้ใช้เลือกบัญชีเงินทดรอง", posting?.lines[0].accountId, "");
  check("ยอดเดบิตตรงใบรับรอง", posting?.lines[0].debit, "48000.00");
  check("เครดิตเข้าบัญชีกสิกร", posting?.lines.at(-1)?.accountId, "bank");
  check("ยอดเครดิตตรงใบรับรอง", posting?.lines.at(-1)?.credit, "48000.00");

  const nav = await readFile(join(process.cwd(), "src/components/Nav.tsx"), "utf8");
  const page = await readFile(join(process.cwd(), "src/app/(app)/accounting/assistant/receipt-certificate/page.tsx"), "utf8");
  const artwork = await readFile(join(process.cwd(), "src/components/accounting/ReceiptCertificateArtwork.tsx"), "utf8");
  const builder = await readFile(join(process.cwd(), "src/components/accounting/ReceiptCertificateBuilder.tsx"), "utf8");
  const api = await readFile(join(process.cwd(), "src/app/api/accounting/receipt-certificates/route.ts"), "utf8");
  const journalApi = await readFile(join(process.cwd(), "src/app/api/accounting/journal/route.ts"), "utf8");
  const schema = await readFile(join(process.cwd(), "../packages/db-finance/prisma/schema.prisma"), "utf8");
  check("เมนูรีพอร์ตมีหมวด Assistant", nav.includes('{ label: "Assistant", items: assistantReportItems }'), true);
  check("เมนูเชื่อมไปหน้าใบรับรอง", nav.includes('/accounting/assistant/receipt-certificate'), true);
  check("หน้าจอตรวจสิทธิ์บัญชีเดิม", page.includes('requireSectionPage("ACCOUNTING")'), true);
  check("แบบพิมพ์มีผู้เบิกจ่ายและผู้อนุมัติ", artwork.includes("(ผู้เบิกจ่าย)") && artwork.includes("(ผู้อนุมัติ)"), true);
  check("แบบพิมพ์ใช้ฟอนต์ภาษาไทยและจัดหน้า A4", artwork.includes("Noto_Sans_Thai") && artwork.includes("min-h-[297mm]"), true);
  check("หน้ากรอกบันทึกและแก้ไขใบรับรองได้", builder.includes('method: initialData ? "PUT" : "POST"'), true);
  check("ช่องวันที่ใบรับรองแสดง DD/MM/YYYY", builder.includes('placeholder="DD/MM/YYYY"') && builder.includes('displayFormat="DD/MM/YYYY"'), true);
  check("ใบรับรองมีปุ่มสั่งลงบัญชี", builder.includes("สั่งลงบัญชี") && builder.includes("receiptCertificateId"), true);
  check("API ผูกใบสำคัญกับใบรับรองและกันรายการซ้ำ", journalApi.includes('sourceType: receiptCertificate ? "RECEIPT_CERTIFICATE"') && journalApi.includes("ใบรับรองนี้สั่งลงบัญชีแล้ว"), true);
  check("หน้ารวมมีปุ่มเพิ่มใบรับรอง", page.includes("เพิ่มใบรับรอง"), true);
  check("API สร้างเลขเอกสารแยกแต่ละใบ", api.includes("RC-") && api.includes("docNo"), true);
  check("ฐานข้อมูลเก็บหัวใบและหลายบรรทัด", schema.includes("model AccReceiptCertificate") && schema.includes("model AccReceiptCertificateLine"), true);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
