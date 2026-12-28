/** ข้อมูลตัวอย่างของระบบตรวจสอบยอดโอน ให้พนักงานลองกดเล่นได้โดยไม่แตะข้อมูลจริง
 * รันได้เฉพาะฐานข้อมูล localhost: npx tsx scripts/demo-payables.ts แล้วเข้าสู่ระบบด้วยอีเมลด้านล่าง */
import bcrypt from "bcryptjs";
import { prisma } from "@lamunn/db-finance";
import type { ExtractedBill } from "../src/lib/accounting/payables/claude";
import { approvePayable, createManualPayable, processInbox, savePurpose, storeInbox } from "../src/lib/accounting/payables/service";
import { openRound, submitRound, tickPayable } from "../src/lib/accounting/payables/rounds";
import { processStatement, storeStatement } from "../src/lib/accounting/payables/statements";

if (!/^postgres(ql)?:\/\/[^@]*@(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? "")) {
  throw new Error("สคริปต์นี้รันได้เฉพาะฐานข้อมูล localhost");
}
// กันไม่ให้ข้อมูลตัวอย่างส่ง LINE หาเจ้าของจริง
delete process.env.PAYABLE_LINE_ACCESS_TOKEN;

const DEMO_PASSWORD = "demo-payables";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

const bill = (payeeName: string, baht: number, purpose: string, over: Partial<ExtractedBill> = {}): ExtractedBill => ({
  payeeName: `[test] ${payeeName}`, amountSatang: baht * 100, whtSatang: 0, invoiceNo: null, invoiceDate: "2092-01-02", dueDate: "2092-01-10",
  payeeTaxId: null, payeeAddress: null, bankName: null, bankAccountNo: null, purpose, warnings: [], ...over,
});

async function main() {
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);
  const user = (email: string, name: string, role: "STAFF" | "SUPER_ADMIN") =>
    prisma.staffUser.upsert({ where: { email }, create: { email, name: `[test] ${name}`, role, passwordHash }, update: { passwordHash } });
  await user("owner@demo.test", "เจ้าของ", "SUPER_ADMIN");
  for (const section of ["ACCOUNTING", "DASHBOARD"] as const) {
    const access = { canView: true, canEdit: section === "ACCOUNTING" };
    await prisma.rolePermission.upsert({ where: { role_section: { role: "STAFF", section } }, create: { role: "STAFF", section, ...access }, update: access });
  }
  const people = [
    { staff: await user("bill@demo.test", "คนตรวจบิล", "STAFF"), duty: "APPROVER" as const },
    { staff: await user("transfer@demo.test", "คนตั้งโอน", "STAFF"), duty: "PAYER" as const },
    { staff: await user("check@demo.test", "คนเช็คยอด", "STAFF"), duty: "RECONCILER" as const },
  ];
  for (const { staff, duty } of people) {
    await prisma.accPayableDuty.upsert({ where: { staffId_duty: { staffId: staff.id, duty } }, create: { staffId: staff.id, duty }, update: {} });
  }
  if ((await prisma.accPayable.count()) > 0) return console.log("มีข้อมูลตัวอย่างอยู่แล้ว");

  const [approver, payer] = people.map(({ staff }) => ({ staffId: staff.id, staffName: staff.name, role: "STAFF" as const }));
  const add = async (b: ExtractedBill, approve = false) => {
    const { id } = await createManualPayable(b, "[test]");
    if (approve) await approvePayable(id, approver, false);
    return id;
  };

  // รอบก่อน: โอนครบแต่หาไม่เจอหนึ่งยอด ให้เห็นหน้าเช็คยอดที่มีงานค้าง
  const old = await Promise.all([
    add(bill("บริษัท ห้างบางนา จำกัด", 45000, "ค่าเช่าสาขาบางนา เดือน ธ.ค.", { whtSatang: 225000 }), true),
    add(bill("ร้านแก๊สเจริญ", 2400, "ค่าแก๊สครัวกลาง"), true),
  ]);
  const round = await openRound("2092-01-01", old, payer);
  for (const id of old) await tickPayable(round, id, true, payer);
  await submitRound(round, payer);
  const statement = await storeStatement(Buffer.from("[test] demo"), "[test] statement-รอบก่อน.csv", "[test]");
  await processStatement(statement, async () => ({
    periodFrom: "2092-01-01", periodTo: "2092-01-03", warnings: [],
    lines: [
      { date: "2092-01-01", satang: 4275000, balanceSatang: 50000000, description: "โอนเงิน", counterparty: "บจก. [test] ห้างบางนา", accountHint: null },
      { date: "2092-01-02", satang: 243500, balanceSatang: 49756500, description: "โอนเงิน", counterparty: "[test] แก๊สเจริญ", accountHint: null },
    ],
  }));

  // รอบนี้: กำลังตั้งโอน + รอเข้ารอบ
  const current = await Promise.all([
    add(bill("บริษัท แป้งไทย จำกัด", 18500, "ค่าแป้งและเนย งวดแรก ม.ค.", { bankName: "กสิกรไทย", bankAccountNo: "111-2-33333-4" }), true),
    add(bill("บริษัท บรรจุภัณฑ์ดี จำกัด", 7280, "ค่ากล่องเค้ก 2,000 ใบ", { bankName: "ไทยพาณิชย์", bankAccountNo: "222-3-44444-5" }), true),
    add(bill("ร้านช่างแอร์สมชาย", 3500, "ค่าล้างแอร์สาขาทองหล่อ", { bankName: "กรุงเทพ", bankAccountNo: "333-4-55555-6" }), true),
  ]);
  const open = await openRound("2092-01-05", current, payer);
  await tickPayable(open, current[0], true, payer);
  await add(bill("บริษัท ไข่สดฟาร์ม จำกัด", 9600, "ค่าไข่ไก่ 80 แผง", { bankName: "กรุงไทย", bankAccountNo: "444-5-66666-7" }), true);

  // บิลใหม่รอตรวจ พร้อมกรณีซ้ำและกรณีบัญชีปลายทางเปลี่ยน
  await prisma.$transaction((tx) => savePurpose(tx, { payeeName: "[test] บริษัท ห้างบางนา จำกัด", address: null, purpose: "ค่าเช่าสาขาบางนา" }, "[test]"));
  const { id: inbox } = await storeInbox({ source: "LINE", sourceRef: "[test]:demo:1", data: PNG, fileName: "[test] บิลจากกลุ่ม.png" });
  await processInbox(inbox, async () => [
    bill("บริษัท นมสดใหม่ จำกัด", 12840, "ค่านมสดสัปดาห์แรก ม.ค.", { invoiceNo: "INV-0101" }),
    bill("บริษัท แป้งไทย จำกัด", 21300, "ค่าแป้งและเนย งวดสอง ม.ค.", { bankName: "กรุงเทพ", bankAccountNo: "999-8-77777-6" }),
    bill("บริษัท ห้างบางนา จำกัด", 45000, "ค่าเช่า", { invoiceNo: "R-2092-01" }),
  ]);
  const { id: broken } = await storeInbox({ source: "EMAIL", sourceRef: "[test]:demo:2", data: PNG, fileName: "[test] บิลเบลอ.png", subject: "ส่งบิลค่าไฟ" });
  await processInbox(broken, async () => { throw new Error("AI อ่านชื่อผู้รับเงินหรือยอดเงินไม่ได้ กรุณาเพิ่มรายการเอง"); });
  console.log("สร้างข้อมูลตัวอย่างแล้ว");
}

main().finally(() => prisma.$disconnect());
