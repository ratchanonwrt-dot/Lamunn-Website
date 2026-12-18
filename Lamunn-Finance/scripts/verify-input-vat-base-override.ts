/** พิสูจน์ว่ารายการปรับปรุงภาษีซื้อกรอกฐานจากหน้ารายงานได้ โดยไม่เปลี่ยน VAT หรือเดบิต/เครดิตเดิม */
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

const YEAR = 2098;
const day = new Date(Date.UTC(YEAR, 10, 20));
const start = new Date(Date.UTC(YEAR, 10, 1));
const end = new Date(Date.UTC(YEAR, 10, 30));
const suffix = `${Date.now()}`;

let fails = 0;
function check(label: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`  ${ok ? "ผ่าน" : "ไม่ผ่าน ❌"} ${label}${ok ? "" : ` (ได้ ${JSON.stringify(actual)} ควรเป็น ${JSON.stringify(expected)})`}`);
  if (!ok) fails++;
}

async function main() {
  const [{ prisma }, { createEntry, updateInputVatReportBase }, { buildInputVatReport }] = await Promise.all([
    import("@lamunn/db-finance"),
    import("../src/lib/accounting/post"),
    import("../src/lib/accounting/taxReports"),
  ]);
  const accountIds: string[] = [];
  let entryId: string | null = null;
  let createdPeriodId: string | null = null;

  try {
    const periodBefore = await prisma.accPeriod.findUnique({ where: { year_month: { year: YEAR, month: 11 } }, select: { id: true } });
    const inputVat = await prisma.accAccount.create({ data: { code: `TEST-IV-${suffix}`, nameTh: "[test] ภาษีซื้อ", type: "ASSET", vatRole: "INPUT" } });
    accountIds.push(inputVat.id);
    const pendingVat = await prisma.accAccount.create({ data: { code: `TEST-PIV-${suffix}`, nameTh: "[test] ภาษีซื้อไม่ถึงกำหนด", type: "ASSET" } });
    accountIds.push(pendingVat.id);

    const entry = await createEntry({
      date: day,
      journalType: "ADJUST",
      description: "[test] ปรับปรุงภาษีซื้อกับภาษีซื้อไม่ถึงกำหนด",
      sourceType: "MANUAL_TAX",
      sourceKey: `TEST-INPUT-VAT-BASE-${suffix}`,
      taxMetadata: { claimPeriod: `${YEAR}-11`, invoiceDate: `${YEAR}-11-20` },
      status: "POSTED",
      lines: [
        { accountId: inputVat.id, debit: 70, docNo: `TEST-IV-${suffix}` },
        { accountId: pendingVat.id, credit: 70 },
      ],
    });
    entryId = entry.id;
    if (!periodBefore) createdPeriodId = (await prisma.accPeriod.findUniqueOrThrow({ where: { year_month: { year: YEAR, month: 11 } }, select: { id: true } })).id;

    const line = await prisma.accJournalLine.findFirstOrThrow({ where: { entryId: entry.id, accountId: inputVat.id }, select: { id: true, debit: true, credit: true } });
    const before = await buildInputVatReport(start, end);
    const beforeRow = before.rows.find((row) => row.id === line.id);
    check("ก่อนแก้ รายการปรับปรุงไม่มีฐานที่คำนวณได้", beforeRow?.base, 0);
    check("ยอดภาษีซื้อก่อนแก้เท่ากับ 70 บาท", beforeRow?.vat, 7000);

    await updateInputVatReportBase(entry.id, line.id, 100000);

    const after = await buildInputVatReport(start, end);
    const afterRow = after.rows.find((row) => row.id === line.id);
    check("หลังแก้ รายงานแสดงฐาน 1,000 บาท", afterRow?.base, 100000);
    check("ยอดภาษีซื้อยังเท่ากับ 70 บาท", afterRow?.vat, 7000);
    const unchangedLine = await prisma.accJournalLine.findUniqueOrThrow({ where: { id: line.id }, select: { debit: true, credit: true } });
    check("เดบิตเดิมไม่เปลี่ยน", Number(unchangedLine.debit), Number(line.debit));
    check("เครดิตเดิมไม่เปลี่ยน", Number(unchangedLine.credit), Number(line.credit));
  } finally {
    if (entryId) await prisma.accJournalEntry.delete({ where: { id: entryId } }).catch(() => undefined);
    for (const id of accountIds.reverse()) await prisma.accAccount.delete({ where: { id } }).catch(() => undefined);
    if (createdPeriodId) await prisma.accPeriod.delete({ where: { id: createdPeriodId } }).catch(() => undefined);
  }

  console.log(fails === 0 ? "\n✅ ผ่านทั้งหมด" : `\n❌ ไม่ผ่าน ${fails} ข้อ`);
  process.exit(fails === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
