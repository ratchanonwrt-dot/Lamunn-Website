import {
  isPurchasePaymentAccountCode,
  purchasePaymentAccountCodeWhere,
} from "../src/lib/accounting/purchasePaymentAccounts";

function check(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
  console.log(`✓ ${message}`);
}

check(isPurchasePaymentAccountCode("11110"), "บัญชีเงินสด 11110 ยังเลือกใช้จ่ายได้");
check(isPurchasePaymentAccountCode("11201"), "บัญชีหมวด 112 ยังเลือกใช้จ่ายได้");
check(isPurchasePaymentAccountCode("11310"), "บัญชีลูกหนี้การค้า 11310 เลือกใช้จ่ายได้");
check(!isPurchasePaymentAccountCode("11311"), "ไม่เปิดบัญชีลูกหนี้อื่นเกินขอบเขตที่สั่ง");
check(!isPurchasePaymentAccountCode("2110"), "บัญชีเจ้าหนี้ไม่ปะปนในตัวเลือกใช้จ่าย");

const where = purchasePaymentAccountCodeWhere();
check(
  where.OR.some((condition) => "code" in condition && condition.code === "11310"),
  "เงื่อนไขฐานข้อมูลมีรหัส 11310 แบบเจาะจง",
);
