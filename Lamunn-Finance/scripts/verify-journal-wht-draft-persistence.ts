/** พิสูจน์ว่าบรรทัดแท็บ 4 ที่ยังกรอกไม่ครบไม่หายเมื่อบันทึกร่าง
 * และข้อมูลที่จะใช้สร้าง ภ.ง.ด./50 ทวิยังต้องผ่านเงื่อนไขครบถ้วนก่อน
 *
 * รัน: npx tsx scripts/verify-journal-wht-draft-persistence.ts
 */
process.env.DATABASE_URL ||= "postgresql://test:test@127.0.0.1:5432/test";

let failures = 0;

function check(label: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? "ผ่าน" : "ไม่ผ่าน ❌"}  ${label}${ok ? "" : ` (ได้ ${JSON.stringify(actual)} ควรเป็น ${JSON.stringify(expected)})`}`);
  if (!ok) failures++;
}

async function main() {
  const { normalizePendingJournalWhtItems, parseJournalTaxMetadata } = await import("../src/lib/accounting/journalWht");
  const rows = [
    {
      formType: "PND53" as const,
      payDate: "2095-03-15",
      incomeType: "[test] ค่าบริการ",
      ratePercent: 3,
      baseAmountSatang: 100_000,
      partnerId: "[test]-supplier-complete",
    },
    {
      formType: "PND3" as const,
      payDate: "2095-03-15",
      incomeType: "",
      ratePercent: 3,
      baseAmountSatang: 0,
      partnerId: "[test]-supplier-incomplete",
    },
  ];

  const pending = normalizePendingJournalWhtItems(rows);
  check("ร่างเก็บบรรทัดแท็บ 4 ครบทั้งรายการสมบูรณ์และยังกรอกไม่ครบ", pending.length, 2);
  check("ร่างเก็บซัพพลายเออร์ของบรรทัดที่เพิ่ม", pending[1]?.partnerId, "[test]-supplier-incomplete");
  check("เปิดร่างกลับมาอ่าน pending ได้ครบ", parseJournalTaxMetadata({ pendingWhtItems: pending }).pendingWhtItems?.length, 2);
  check("รายการจริงรับเฉพาะบรรทัดที่ข้อมูลครบ", parseJournalTaxMetadata({ whtItems: rows }).whtItems?.length, 1);

  if (failures) throw new Error(`ไม่ผ่าน ${failures} ข้อ`);
  console.log("✅ verify-journal-wht-draft-persistence ผ่านทั้งหมด");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
