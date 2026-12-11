/** พิสูจน์ว่าแท็บ 4 รองรับหลายรายการ เลือกซัพพลายเออร์แยกบรรทัด และออก 50 ทวิครบทุกใบ
 *
 * รัน: npx tsx scripts/verify-multiple-journal-wht.ts
 */
import { randomUUID } from "node:crypto";
import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

const YEAR = 2094;
const payDate = new Date(Date.UTC(YEAR, 1, 15));
let failures = 0;

function check(label: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? "ผ่าน" : "ไม่ผ่าน ❌"}  ${label}${ok ? "" : ` (ได้ ${JSON.stringify(actual)} ควรเป็น ${JSON.stringify(expected)})`}`);
  if (!ok) failures++;
}

async function main() {
  const [{ prisma }, posting, chart] = await Promise.all([
    import("@lamunn/db-finance"),
    import("../src/lib/accounting/post"),
    import("../src/lib/accounting/chartOfAccounts"),
  ]);
  const suffix = randomUUID().slice(0, 8);
  const sourceKey = `[test]-multi-wht-${suffix}`;
  const partnerIds: string[] = [];
  const accountIds: string[] = [];
  const certificateIds: string[] = [];
  let entryId: string | null = null;
  let createdPeriodId: string | null = null;

  try {
    const periodBefore = await prisma.accPeriod.findUnique({ where: { year_month: { year: YEAR, month: 2 } } });
    const [tradePayable, pnd53Account, pnd3Account] = await Promise.all([
      prisma.accAccount.findUnique({ where: { code: chart.SYSTEM_ACCOUNTS.TRADE_PAYABLE } }),
      prisma.accAccount.findUnique({ where: { code: chart.SYSTEM_ACCOUNTS.WHT_PND53_PAYABLE } }),
      prisma.accAccount.findFirst({ where: { code: { in: [chart.SYSTEM_ACCOUNTS.WHT_PND3_PAYABLE, chart.SYSTEM_ACCOUNTS.WHT_PAYABLE] } }, orderBy: { code: "desc" } }),
    ]);
    if (!tradePayable || !pnd53Account || !pnd3Account) throw new Error("ผังบัญชี dev ต้องมี 2110 และบัญชีภาษีหัก ณ ที่จ่าย ภ.ง.ด.3/53 ก่อนรันสคริปต์นี้");

    const bank = await prisma.accAccount.create({ data: { code: `ZZMWHT-${suffix}`, nameTh: `[test] ธนาคารหลาย WHT ${suffix}`, type: "ASSET" } });
    accountIds.push(bank.id);
    const supplierA = await prisma.accPartner.create({ data: { name: `[test] ผู้ขาย A ${suffix}`, type: "CREDITOR", taxId: `0${suffix.replace(/\D/g, "").padEnd(12, "1").slice(0, 12)}`, branchTag: "สำนักงานใหญ่", address: `[test] 1 ถนนทดสอบ กรุงเทพฯ` } });
    const supplierB = await prisma.accPartner.create({ data: { name: `[test] ผู้ขาย B ${suffix}`, type: "CREDITOR", taxId: `0${suffix.replace(/\D/g, "").padEnd(12, "2").slice(0, 12)}`, address: `[test] 2 ถนนทดสอบ กรุงเทพฯ` } });
    partnerIds.push(supplierA.id, supplierB.id);

    const whtItems = [
      { formType: "PND53" as const, payDate: "2094-02-15", incomeType: "[test] ค่าบริการ A1", ratePercent: 3, baseAmountSatang: 100_000, partnerId: supplierA.id },
      { formType: "PND53" as const, payDate: "2094-02-15", incomeType: "[test] ค่าบริการ A2", ratePercent: 3, baseAmountSatang: 50_000, partnerId: supplierA.id },
      { formType: "PND3" as const, payDate: "2094-02-15", incomeType: "[test] ค่าบริการ B", ratePercent: 3, baseAmountSatang: 100_000, partnerId: supplierB.id },
    ];
    const entry = await posting.createEntry({
      date: payDate,
      journalType: "PAYMENT",
      status: "POSTED",
      description: `[test] จ่ายหลายรายการหัก ณ ที่จ่าย ${suffix}`,
      sourceType: "VERIFY_MULTI_WHT",
      sourceKey,
      taxMetadata: { wht: whtItems[0], whtItems },
      lines: [
        { accountId: tradePayable.id, debit: 2575, partnerId: supplierA.id, memo: "[test] ตัดเจ้าหนี้" },
        { accountId: bank.id, credit: 2500, partnerId: supplierA.id, memo: "[test] จ่ายสุทธิ" },
        { accountId: pnd53Account.id, credit: 30, partnerId: supplierA.id, memo: "[test] ภ.ง.ด.53 A1" },
        { accountId: pnd53Account.id, credit: 15, partnerId: supplierA.id, memo: "[test] ภ.ง.ด.53 A2" },
        { accountId: pnd3Account.id, credit: 30, partnerId: supplierB.id, memo: "[test] ภ.ง.ด.3 B" },
      ],
    });
    entryId = entry.id;
    if (!periodBefore) createdPeriodId = (await prisma.accPeriod.findUnique({ where: { year_month: { year: YEAR, month: 2 } } }))?.id ?? null;

    const certificates = await prisma.accWhtCertificate.findMany({ where: { entryId: entry.id, voided: false }, orderBy: [{ partnerId: "asc" }, { baseAmount: "desc" }] });
    certificateIds.push(...certificates.map((certificate) => certificate.id));
    check("ออกหนังสือรับรองครบ 3 รายการ", certificates.length, 3);
    check("ผู้ขาย A มีหนังสือรับรอง 2 ใบ", certificates.filter((certificate) => certificate.partnerId === supplierA.id).length, 2);
    check("ผู้ขาย B มีหนังสือรับรอง 1 ใบ", certificates.filter((certificate) => certificate.partnerId === supplierB.id).length, 1);
    check("ยอดหักรวมตรงกับรายการบัญชี", certificates.reduce((sum, certificate) => sum + Number(certificate.whtAmount), 0), 75);
    check("ที่อยู่ถูก snapshot ตามซัพพลายเออร์", [...new Set(certificates.map((certificate) => certificate.payeeAddress))].sort(), [supplierA.address, supplierB.address].sort());
  } finally {
    if (!entryId) entryId = (await prisma.accJournalEntry.findUnique({ where: { sourceType_sourceKey: { sourceType: "VERIFY_MULTI_WHT", sourceKey } }, select: { id: true } }))?.id ?? null;
    if (entryId) {
      const remaining = await prisma.accWhtCertificate.findMany({ where: { entryId }, select: { id: true } });
      for (const certificate of remaining) if (!certificateIds.includes(certificate.id)) certificateIds.push(certificate.id);
    }
    for (const id of certificateIds.reverse()) await prisma.accWhtCertificate.delete({ where: { id } }).catch(() => undefined);
    if (entryId) await prisma.accJournalEntry.delete({ where: { id: entryId } }).catch(() => undefined);
    for (const id of partnerIds.reverse()) await prisma.accPartner.delete({ where: { id } }).catch(() => undefined);
    for (const id of accountIds.reverse()) await prisma.accAccount.delete({ where: { id } }).catch(() => undefined);
    if (createdPeriodId) await prisma.accPeriod.delete({ where: { id: createdPeriodId } }).catch(() => undefined);
    await prisma.$disconnect();
  }

  if (failures) throw new Error(`ไม่ผ่าน ${failures} ข้อ`);
  console.log("✅ verify-multiple-journal-wht ผ่านทั้งหมด");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
