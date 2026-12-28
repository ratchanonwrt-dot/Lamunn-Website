/** ข้อมูลตัวอย่างของระบบตรวจสอบยอดโอน ให้พนักงานลองกดเล่นได้โดยไม่แตะข้อมูลจริง
 * รันได้เฉพาะฐานข้อมูล localhost: npx tsx scripts/demo-payables.ts แล้วเข้าสู่ระบบด้วยอีเมลด้านล่าง
 * ข้อมูลสมมติว่า "วันนี้" คือ TODAY (วันจันทร์ รอบโอน) */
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
const TODAY = "2092-01-07";

/** บิลจำลองเป็น PDF จริง ให้ลองดูบิลข้างข้อมูลได้ (ฟอนต์มาตรฐานของ PDF ไม่มีภาษาไทย จึงเป็นอังกฤษ) */
function billPdf(title: string, lines: string[]): Buffer {
  const text = [`BT /F1 26 Tf 50 770 Td (${title}) Tj ET`, ...lines.map((l, i) => `BT /F1 15 Tf 50 ${715 - i * 32} Td (${l}) Tj ET`)].join("\n");
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>",
    `<</Length ${text.length}>>\nstream\n${text}\nendstream`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
  ];
  let out = "%PDF-1.4\n";
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out, "latin1");
}

const bill = (payeeName: string, baht: number, purpose: string, over: Partial<ExtractedBill> = {}): ExtractedBill => ({
  payeeName: `[test] ${payeeName}`, amountSatang: baht * 100, whtSatang: 0, invoiceNo: null, invoiceDate: "2092-01-02", dueDate: "2092-01-10",
  payeeTaxId: null, payeeAddress: null, bankName: null, bankAccountNo: null, purpose, warnings: [], ...over,
});

async function main() {
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);
  const user = (email: string, name: string, role: "STAFF" | "SUPER_ADMIN") =>
    prisma.staffUser.upsert({ where: { email }, create: { email, name: `[test] ${name}`, role, passwordHash }, update: { passwordHash, name: `[test] ${name}` } });
  await user("owner@demo.test", "เจ้าของ", "SUPER_ADMIN");
  for (const section of ["ACCOUNTING", "DASHBOARD"] as const) {
    const access = { canView: true, canEdit: section === "ACCOUNTING" };
    await prisma.rolePermission.upsert({ where: { role_section: { role: "STAFF", section } }, create: { role: "STAFF", section, ...access }, update: access });
  }
  const people = [
    { staff: await user("bill@demo.test", "Milk", "STAFF"), duty: "APPROVER" as const },
    { staff: await user("transfer@demo.test", "Reiko", "STAFF"), duty: "PAYER" as const },
  ];
  // เช็คยอดไม่มอบหมายใคร = ใครก็อัป statement ได้
  await user("check@demo.test", "พนักงานบัญชี", "STAFF");
  for (const { staff, duty } of people) {
    await prisma.accPayableDuty.upsert({ where: { staffId_duty: { staffId: staff.id, duty } }, create: { staffId: staff.id, duty }, update: {} });
  }
  if ((await prisma.accPayable.count()) > 0) return console.log("มีข้อมูลตัวอย่างอยู่แล้ว");

  const [approver, payer] = people.map(({ staff }) => ({ staffId: staff.id, staffName: staff.name, role: "STAFF" as const }));
  // เวลาที่บิลเข้าคือตัวกำหนดรอบโอน จึงต้องย้อนวันให้บิลแต่ละใบ
  const arrived = (ids: string[], day: string) => prisma.accPayable.updateMany({ where: { id: { in: ids } }, data: { createdAt: new Date(`${day}T09:00:00+07:00`) } });
  const add = async (b: ExtractedBill, day: string, approve = false) => {
    const { id } = await createManualPayable(b, "[test]");
    await arrived([id], day);
    if (approve) await approvePayable(id, approver, false);
    return id;
  };
  let mail = 0;
  const receive = async (b: ExtractedBill, day: string, source: "LINE" | "EMAIL", sender: string, label: string) => {
    const pdf = billPdf("INVOICE", [`From: ${label}`, `Invoice no: ${b.invoiceNo ?? "-"}`, `Date: ${b.invoiceDate}    Due: ${b.dueDate ?? "-"}`, `Total: ${(b.amountSatang / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })} THB`, `Pay to: ${b.bankAccountNo ?? "-"}`, "(demo document)"]);
    const { id: inbox } = await storeInbox({ source, sourceRef: `[test]:demo:${(mail += 1)}`, data: pdf, fileName: `[test] ${label}.pdf`, sender });
    const created = await processInbox(inbox, async () => [b]);
    await arrived(created!.map((c) => c.id), day);
    return created![0].id;
  };

  // รอบวันพฤหัสก่อน: โอนครบแต่หาไม่เจอหนึ่งยอด ให้เห็นหน้าเช็คยอดที่มีงานค้าง
  const rent = bill("บริษัท ห้างบางนา จำกัด", 45000, "ค่าเช่าสาขาบางนา เดือน ธ.ค.", { whtSatang: 225000, invoiceNo: "R-2091-12" });
  const old = [await add(rent, "2092-01-01", true), await add(bill("ร้านแก๊สเจริญ", 2400, "ค่าแก๊สครัวกลาง"), "2092-01-02", true)];
  const round = await openRound("2092-01-03", old, payer);
  for (const id of old) await tickPayable(round, id, true, payer);
  await submitRound(round, payer);
  const statement = await storeStatement(Buffer.from("[test] demo"), "[test] statement-รอบก่อน.csv", "[test] พนักงานบัญชี");
  await processStatement(statement, async () => ({
    periodFrom: "2092-01-03", periodTo: "2092-01-05", warnings: [],
    lines: [
      { date: "2092-01-03", satang: 4275000, balanceSatang: 50000000, description: "โอนเงิน", counterparty: "บจก. [test] ห้างบางนา", accountHint: null },
      { date: "2092-01-04", satang: 243500, balanceSatang: 49756500, description: "โอนเงิน", counterparty: "[test] แก๊สเจริญ", accountHint: null },
    ],
  }));
  await prisma.accPayoutStatement.update({ where: { id: statement }, data: { createdAt: new Date("2092-01-06T09:00:00+07:00") } });

  // รอบวันนี้: Milk อนุมัติมาแล้ว Reiko กำลังตั้งโอน
  const current = [
    await add(bill("บริษัท แป้งไทย จำกัด", 18500, "ค่าแป้งและเนย งวดแรก ม.ค.", { bankName: "กสิกรไทย", bankAccountNo: "111-2-33333-4", invoiceNo: "FL-0098" }), "2092-01-04", true),
    await add(bill("บริษัท บรรจุภัณฑ์ดี จำกัด", 7280, "ค่ากล่องเค้ก 2,000 ใบ", { bankName: "ไทยพาณิชย์", bankAccountNo: "222-3-44444-5" }), "2092-01-05", true),
    await add(bill("ร้านช่างแอร์สมชาย", 3500, "ค่าล้างแอร์สาขาทองหล่อ", { bankName: "กรุงเทพ", bankAccountNo: "333-4-55555-6" }), "2092-01-05", true),
  ];
  const open = await openRound(TODAY, current, payer);
  await tickPayable(open, current[0], true, payer);
  await add(bill("บริษัท ไข่สดฟาร์ม จำกัด", 9600, "ค่าไข่ไก่ 80 แผง", { bankName: "กรุงไทย", bankAccountNo: "444-5-66666-7" }), "2092-01-06", true);

  // ให้ Milk ตรวจ: ปกติ / เลยกำหนด / บัญชีปลายทางเปลี่ยน / ซ้ำเลขที่บิล / ซ้ำแบบรายเดือน / อ่านไม่ออก
  await prisma.$transaction((tx) => savePurpose(tx, { payeeName: "[test] บริษัท ห้างบางนา จำกัด", address: null, purpose: "ค่าเช่าสาขาบางนา" }, "[test]"));
  const agency = "agency@example.test";
  const cleaning = bill("บริษัท คลีนนิ่งโปร จำกัด", 16050, "ค่าแม่บ้าน outsource เดือน ธ.ค.", { invoiceNo: "CP-1201", dueDate: "2092-01-15", bankName: "กสิกรไทย", bankAccountNo: "777-8-99999-0" });
  await receive(cleaning, "2092-01-04", "EMAIL", agency, "Cleaning Pro");
  await receive(cleaning, "2092-01-06", "EMAIL", agency, "Cleaning Pro");
  await receive({ ...cleaning, amountSatang: 1625000 }, TODAY, "EMAIL", agency, "Cleaning Pro");
  await receive(bill("บริษัท นมสดใหม่ จำกัด", 12840, "ค่านมสดสัปดาห์แรก ม.ค.", { invoiceNo: "INV-0101", bankName: "กรุงเทพ", bankAccountNo: "888-1-23456-7" }), TODAY, "LINE", "[test] กลุ่มบิล", "Fresh Milk");
  await receive(bill("ร้านซ่อมเตาอบ", 4200, "ค่าซ่อมเตาอบครัวกลาง", { invoiceNo: "OV-55", dueDate: "2092-01-06" }), "2092-01-05", "LINE", "[test] กลุ่มบิล", "Oven Repair");
  await receive(bill("บริษัท แป้งไทย จำกัด", 21300, "ค่าแป้งและเนย งวดสอง ม.ค.", { invoiceNo: "FL-0112", bankName: "กรุงเทพ", bankAccountNo: "999-8-77777-6" }), TODAY, "EMAIL", "flour@example.test", "Flour Thai");
  await receive({ ...rent, invoiceNo: "R-2092-01" }, TODAY, "EMAIL", "mall@example.test", "Bangna Mall");
  const { id: broken } = await storeInbox({ source: "EMAIL", sourceRef: "[test]:demo:broken", data: billPdf("???", ["unreadable"]), fileName: "[test] บิลเบลอ.pdf", subject: "ส่งบิลค่าไฟ", sender: "power@example.test" });
  await processInbox(broken, async () => { throw new Error("AI อ่านชื่อผู้รับเงินหรือยอดเงินไม่ได้ กรุณาเพิ่มรายการเอง"); });
  await prisma.accPayableInbox.update({ where: { id: broken }, data: { createdAt: new Date(`${TODAY}T08:00:00+07:00`) } });
  console.log("สร้างข้อมูลตัวอย่างแล้ว");
}

main().finally(() => prisma.$disconnect());
