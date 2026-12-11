import { findSettlementLiabilityLine, primaryJournalTypeForPair } from "../src/lib/accounting/journalPairing";

function check(label: string, condition: boolean) {
  if (!condition) throw new Error(`ไม่ผ่าน: ${label}`);
  console.log(`ผ่าน  ${label}`);
}

const testDate = "2099-11-20";
const testDescription = "[test] ค่าแรงพนักงานหน้าร้าน";
void testDate;
void testDescription;

const accounts = [
  { id: "expense", code: "53011.01", type: "EXPENSE" },
  { id: "salary-payable", code: "2170", type: "LIABILITY" },
  { id: "bank", code: "11122.01", type: "ASSET" },
];
const primaryLines = [
  { accountId: "expense", debit: 264267, credit: 0, partnerId: "staff" },
  { accountId: "salary-payable", debit: 0, credit: 264267, partnerId: "staff" },
];
const paymentLines = [
  { accountId: "salary-payable", debit: 264267, credit: 0, partnerId: "staff-group" },
  { accountId: "bank", debit: 0, credit: 264267, partnerId: "staff-group" },
];

check("สมุดรายวันจ่ายที่มีแท็บ 1 และแท็บ 3 สร้างเอกสารหลักเป็น PV", primaryJournalTypeForPair("PAYMENT", true) === "PURCHASE");
check("สมุดรายวันจ่ายโดยตรงที่ไม่มีเอกสารคู่ยังคงเป็น PY", primaryJournalTypeForPair("PAYMENT", false) === "PAYMENT");
check("จับคู่เงินเดือนค้างจ่าย 2170 ระหว่างแท็บ 1 และแท็บ 3 แม้คู่ค้าต่างกัน", findSettlementLiabilityLine(primaryLines, paymentLines, accounts)?.accountId === "salary-payable");
check("ไม่จับบัญชีหนี้สินที่แท็บ 3 ไม่ได้เดบิตกลับ", !findSettlementLiabilityLine(primaryLines, [{ accountId: "bank", debit: 264267, credit: 0, partnerId: "staff" }], accounts));

console.log("✅ verify-journal-pv-py-pair ผ่านทั้งหมด");
