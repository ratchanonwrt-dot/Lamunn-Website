/** ข้อมูลตัวอย่างของระบบตรวจสอบยอดโอน ให้พนักงานลองกดเล่นได้โดยไม่แตะข้อมูลจริง
 * รันได้เฉพาะฐานข้อมูล localhost: npx tsx scripts/demo-payables.ts แล้วเข้าสู่ระบบด้วยอีเมลด้านล่าง
 * ข้อมูลสมมติว่า "วันนี้" คือ TODAY (วันจันทร์ รอบโอน) */
import bcrypt from "bcryptjs";
import { prisma } from "@lamunn/db-finance";
import type { ExtractedBill } from "../src/lib/accounting/payables/claude";
import { approvePayable, createManualPayable, processInbox, savePartnerBilling, storeInbox, type PayableItemInput } from "../src/lib/accounting/payables/service";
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
    if (approve) await approvePayable(id, approver);
    return id;
  };
  const advance = async (name: string, items: [string, string, number][], day: string, approve: boolean, over: Partial<ExtractedBill> = {}) => {
    const rows: PayableItemInput[] = items.map(([description, category, baht]) => ({ description, category, amountSatang: baht * 100 }));
    const { id } = await createManualPayable(bill(name, items.reduce((sum, i) => sum + i[2], 0), "คืนเงินสำรองจ่าย", { dueDate: null, ...over }), "[test]", { isAdvance: true, items: rows });
    await arrived([id], day);
    if (approve) await approvePayable(id, approver);
    return id;
  };
  // สาขาและยอดขายเดือนก่อน ให้บิลค่าเช่ามีตัวเลขเทียบ
  const branch = async (code: string, name: string, storefront: number, delivery: number, rentConfig: { gpPercentStorefront: number; gpPercentDelivery: number; minAmount?: number }) => {
    const { id } = await prisma.branch.upsert({ where: { code }, create: { code, name, type: "CASH", rentConfig: { create: { rentType: "GP", ...rentConfig } } }, update: {} });
    const days = Array.from({ length: 31 }, (_, i) => new Date(Date.UTC(2091, 11, i + 1)));
    await prisma.dailySales.createMany({ data: days.map((date) => ({ branchId: id, date, cashPos: storefront, transfer: storefront, grab: delivery, lineman: delivery })), skipDuplicates: true });
  };
  await branch("T01", "[test] Bangna Mall", 3000, 500, { gpPercentStorefront: 0.2, gpPercentDelivery: 0.1 });
  await branch("T02", "[test] Riverside Plaza", 4200, 800, { gpPercentStorefront: 0.25, gpPercentDelivery: 0.1 });
  await branch("T03", "[test] Station Square", 1500, 300, { gpPercentStorefront: 0.2, gpPercentDelivery: 0.1, minAmount: 30000 });
  let mail = 0;
  const receive = async (b: ExtractedBill, day: string, source: "LINE" | "EMAIL", sender: string, label: string) => {
    const pdf = billPdf("INVOICE", [`From: ${label}`, `Invoice no: ${b.invoiceNo ?? "-"}`, `Date: ${b.invoiceDate}    Due: ${b.dueDate ?? "-"}`, `Total: ${(b.amountSatang / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })} THB`, `Pay to: ${b.bankAccountNo ?? "-"}`, "(demo document)"]);
    const { id: inbox } = await storeInbox({ source, sourceRef: `[test]:demo:${(mail += 1)}`, data: pdf, fileName: `[test] ${label}.pdf`, sender });
    const created = await processInbox(inbox, async () => [b]);
    await arrived(created!.map((c) => c.id), day);
    return created![0].id;
  };

  // รอบวันพฤหัสก่อน: โอนครบแต่หาไม่เจอหนึ่งยอด ให้เห็นหน้าเช็คยอดที่มีงานค้าง
  const rent = bill("บริษัท ห้างบางนา จำกัด", 45000, "ค่าส่วนกลางสาขาบางนา เดือน ธ.ค.", { whtSatang: 225000, invoiceNo: "R-2091-12", category: "branch.utility" });
  // ยอดที่โอนแล้วหลายหมวด ให้หน้าสรุปค่าใช้จ่ายมีของให้ดู
  const settled: [string, number, string, string][] = [
    ["บริษัท เนยพรีเมียม จำกัด", 68400, "ค่าเนยและครีม เดือน ธ.ค.", "cogs.ingredient"],
    ["ร้านถุงไทย", 9150, "ค่าถุงกระดาษ", "cogs.packaging"],
    ["บริษัท โฆษณาออนไลน์ จำกัด", 25000, "ค่าโฆษณา Facebook เดือน ธ.ค.", "marketing.ads"],
    ["คุณรีวิวขนม", 8000, "ค่ารีวิวเค้กปีใหม่", "marketing.kol"],
    ["บริษัท ระบบขายหน้าร้าน จำกัด", 3745, "ค่าระบบ POS เดือน ม.ค.", "hq.software"],
    ["สำนักงานบัญชีดี", 12000, "ค่าทำบัญชี เดือน ธ.ค.", "hq.professional"],
    ["บริษัท ตกแต่งร้าน จำกัด", 95000, "งวดแรกตกแต่งสาขาใหม่", "separate.capex"],
  ];
  const old = [await add(rent, "2092-01-01", true), await add(bill("ร้านแก๊สเจริญ", 2400, "ค่าแก๊สครัวกลาง", { category: "branch.utility" }), "2092-01-02", true)];
  for (const [name, baht, purpose, category] of settled) old.push(await add(bill(name, baht, purpose, { category }), "2092-01-02", true));
  const round = await openRound("2092-01-03", old, payer);
  for (const id of old) await tickPayable(round, id, true, payer);
  await submitRound(round, payer);
  const statement = await storeStatement(Buffer.from("[test] demo"), "[test] statement-รอบก่อน.csv", "[test] พนักงานบัญชี");
  await processStatement(statement, async () => ({
    periodFrom: "2092-01-03", periodTo: "2092-01-05", warnings: [],
    lines: [
      { date: "2092-01-03", satang: 4275000, balanceSatang: 50000000, description: "โอนเงิน", counterparty: "บจก. [test] ห้างบางนา", accountHint: null },
      ...settled.map(([name, baht], i) => ({ date: "2092-01-03", satang: baht * 100, balanceSatang: 49900000 - i, description: "โอนเงิน", counterparty: `[test] ${name}`, accountHint: null })),
      { date: "2092-01-04", satang: 243500, balanceSatang: 49756500, description: "โอนเงิน", counterparty: "[test] แก๊สเจริญ", accountHint: null },
    ],
  }));
  await prisma.accPayoutStatement.update({ where: { id: statement }, data: { createdAt: new Date("2092-01-06T09:00:00+07:00") } });

  // รอบวันนี้: Milk อนุมัติมาแล้ว Reiko กำลังตั้งโอน
  const current = [
    await add(bill("บริษัท แป้งไทย จำกัด", 18500, "ค่าแป้งและเนย งวดแรก ม.ค.", { bankName: "กสิกรไทย", bankAccountNo: "111-2-33333-4", invoiceNo: "FL-0098", category: "cogs.ingredient" }), "2092-01-04", true),
    await add(bill("บริษัท บรรจุภัณฑ์ดี จำกัด", 7280, "ค่ากล่องเค้ก 2,000 ใบ", { bankName: "ไทยพาณิชย์", bankAccountNo: "222-3-44444-5", category: "cogs.packaging" }), "2092-01-05", true),
    await add(bill("ร้านช่างแอร์สมชาย", 3500, "ค่าล้างแอร์สาขาทองหล่อ", { bankName: "กรุงเทพ", bankAccountNo: "333-4-55555-6", category: "branch.repair" }), "2092-01-05", true),
    await advance("คุณกรรมการ", [["ค่าน้ำมันไปดูสาขา", "hq.travel", 1500], ["ซื้อถ้วยชิมหน้าร้าน", "branch.supplies", 640], ["ค่าที่พักทีมเปิดสาขา", "hq.travel", 2800]], "2092-01-05", true, { bankName: "กสิกรไทย", bankAccountNo: "123-4-56789-0" }),
  ];
  const open = await openRound(TODAY, current, payer);
  await tickPayable(open, current[0], true, payer);
  await add(bill("บริษัท ไข่สดฟาร์ม จำกัด", 9600, "ค่าไข่ไก่ 80 แผง", { bankName: "กรุงไทย", bankAccountNo: "444-5-66666-7", category: "cogs.ingredient" }), "2092-01-06", true);

  // ให้ Milk ตรวจ: ปกติ / เลยกำหนด / บัญชีปลายทางเปลี่ยน / ซ้ำเลขที่บิล / ซ้ำแบบรายเดือน / อ่านไม่ออก
  const vendor = async (name: string, companyName: string, category: string, bankName: string | null = null, bankAccountNo: string | null = null, purpose: string | null = null) => {
    const { id } = await prisma.accPartner.create({ data: { name: `[test] ${companyName}`, type: "CREDITOR" }, select: { id: true } });
    await savePartnerBilling(id, { nickname: name === companyName ? null : `[test] ${name}`, bankName, bankAccountNo, payCategory: category, payPurpose: purpose, storeIds: [] });
  };
  await vendor("ห้างบางนา", "บริษัท ห้างบางนา จำกัด", "branch.rent", "ไทยพาณิชย์", "101-2-02020-3", "ค่าเช่าสาขาบางนา");
  await vendor("แป้งไทย", "บริษัท แป้งไทย จำกัด", "cogs.ingredient", "กสิกรไทย", "111-2-33333-4");
  await vendor("นมสดใหม่", "บริษัท นมสดใหม่ จำกัด", "cogs.ingredient", "กรุงเทพ", "888-1-23456-7");
  await vendor("คุณกรรมการ", "คุณกรรมการ", "hq.travel", "กสิกรไทย", "123-4-56789-0");
  await advance("คุณกรรมการ", [["ค่าจอดรถและทางด่วน", "hq.travel", 420], ["ซื้อดอกไม้ตกแต่งหน้าร้าน", "marketing.promotion", 1290]], TODAY, false);
  const agency = "agency@example.test";
  const cleaning = bill("บริษัท คลีนนิ่งโปร จำกัด", 16050, "ค่าแม่บ้าน outsource เดือน ธ.ค.", { invoiceNo: "CP-1201", dueDate: "2092-01-15", bankName: "กสิกรไทย", bankAccountNo: "777-8-99999-0", category: "branch.supplies" });
  await receive(cleaning, "2092-01-04", "EMAIL", agency, "Cleaning Pro");
  // รายเดือนยอดเท่าเดิมทุกเดือน ระบบถามว่าซ้ำไหม พนักงานปล่อยได้
  await receive(bill("สำนักงานบัญชีดี", 12000, "ค่าทำบัญชี เดือน ม.ค.", { invoiceNo: "ACC-01", category: "hq.professional" }), TODAY, "EMAIL", "account@example.test", "Good Accounting");
  await receive(cleaning, "2092-01-06", "EMAIL", agency, "Cleaning Pro");
  await receive({ ...cleaning, amountSatang: 1625000 }, TODAY, "EMAIL", agency, "Cleaning Pro");
  await receive(bill("บริษัท นมสดใหม่ จำกัด", 12840, "ค่านมสดสัปดาห์แรก ม.ค.", { invoiceNo: "INV-0101", bankName: "กรุงเทพ", bankAccountNo: "888-1-23456-7" }), TODAY, "LINE", "[test] กลุ่มบิล", "Fresh Milk");
  await receive(bill("ร้านซ่อมเตาอบ", 4200, "ค่าซ่อมเตาอบครัวกลาง", { invoiceNo: "OV-55", dueDate: "2092-01-06" }), "2092-01-05", "LINE", "[test] กลุ่มบิล", "Oven Repair");
  await receive(bill("บริษัท แป้งไทย จำกัด", 21300, "ค่าแป้งและเนย งวดสอง ม.ค.", { invoiceNo: "FL-0112", bankName: "กรุงเทพ", bankAccountNo: "999-8-77777-6" }), TODAY, "EMAIL", "flour@example.test", "Flour Thai");
  // ค่าเช่าเดือน ธ.ค.: ตรง / เก็บเกิน / เท่า Minimum / ไม่บอกสาขา
  const mallBill = (name: string, baht: number, rentBranch: string | null, invoiceNo: string) =>
    bill(name, baht, "ค่าเช่าพื้นที่ เดือน ธ.ค.", { category: "branch.rent", rentBranch, rentMonth: rentBranch && "2091-12", invoiceNo, dueDate: "2092-01-18", bankName: "กรุงเทพ", bankAccountNo: "555-1-22222-3" });
  await receive(mallBill("บริษัท ห้างบางนา จำกัด", 40300, "[test] Bangna Mall", "BN-9112"), TODAY, "EMAIL", "mall@example.test", "Bangna Mall");
  await receive(mallBill("บริษัท ริเวอร์ไซด์ พลาซ่า จำกัด", 73860, "[test] Riverside Plaza", "RV-0045"), TODAY, "EMAIL", "ar@riverside.test", "Riverside Plaza");
  await receive(mallBill("บริษัท สเตชั่น สแควร์ จำกัด", 30000, "[test] Station Square", "ST-1201"), "2092-01-06", "EMAIL", "ar@station.test", "Station Square");
  await receive(mallBill("บริษัท ตลาดกลางเมือง จำกัด", 12000, null, "MK-77"), TODAY, "EMAIL", "market@example.test", "City Market");
  const { id: broken } = await storeInbox({ source: "EMAIL", sourceRef: "[test]:demo:broken", data: billPdf("???", ["unreadable"]), fileName: "[test] บิลเบลอ.pdf", subject: "ส่งบิลค่าไฟ", sender: "power@example.test" });
  await processInbox(broken, async () => { throw new Error("AI อ่านชื่อผู้รับเงินหรือยอดเงินไม่ได้ กรุณาเพิ่มรายการเอง"); });
  await prisma.accPayableInbox.update({ where: { id: broken }, data: { createdAt: new Date(`${TODAY}T08:00:00+07:00`) } });
  console.log("สร้างข้อมูลตัวอย่างแล้ว");
}

main().finally(() => prisma.$disconnect());
