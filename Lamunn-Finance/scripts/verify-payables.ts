/** พิสูจน์ระบบตรวจสอบยอดโอนทั้งวงจร: รับบิล → กันซ้ำ → อนุมัติ → ตั้งโอน → กระทบ statement → แก้ยอดค้าง
 *
 * ใช้ได้กับฐานข้อมูลในเครื่อง (localhost) เท่านั้น เพราะการจับคู่ทำกับทุกรายการที่รอ statement ในฐาน
 * ถ้ารันกับฐานจริง ข้อมูลทดสอบจะไปเปลี่ยนสถานะรายการจริงได้
 *   DATABASE_URL=postgresql://...@localhost:5432/... npx tsx scripts/verify-payables.ts */
import type { ExtractedBill, ExtractedStatement } from "../src/lib/accounting/payables/claude";
import { checkStatementTotals, mergeStatements, sniffMime, statementContent } from "../src/lib/accounting/payables/claude";
import { billTiming, dayLabel, invoiceKeyOf, matchTransfers, morningNotice, nextPayoutDate, payoutWeek, normalizePayee, parseBaht, pickPurpose, normalizeAddress, roundNotice, splitForLine, type MatchItem, type MatchLine } from "../src/lib/accounting/payables/logic";

const host = (() => { try { return new URL(process.env.DATABASE_URL ?? "").hostname; } catch { return ""; } })();
if (!["localhost", "127.0.0.1"].includes(host)) throw new Error("หยุด: สคริปต์นี้รันได้เฉพาะ DATABASE_URL ที่เป็น localhost");
// กันไม่ให้การทดสอบส่ง LINE หาเจ้าของจริง
delete process.env.PAYABLE_LINE_ACCESS_TOKEN;
delete process.env.PAYABLE_LINE_OWNER_ID;

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`FAIL: ${message}`);
  console.log(`PASS: ${message}`);
}
async function rejects(work: Promise<unknown>, expected: string, message: string) {
  const error = await work.then(() => null, (e: Error) => e);
  check(error?.message.includes(expected), `${message}${error ? "" : " (ไม่ถูกปฏิเสธ)"}`);
}

function pure() {
  check(normalizePayee("บริษัท เอบีซี จำกัด (สำนักงานใหญ่)") === normalizePayee("บจก. เอบีซี"), "บริษัท...จำกัด กับ บจก. เป็นรายเดียวกัน");
  check(normalizePayee("ABC Co., Ltd.") === normalizePayee("abc company limited"), "Co., Ltd. กับ Company Limited เป็นรายเดียวกัน");
  check(normalizePayee("นางสาวสมศรี ใจดี") === normalizePayee("คุณสมศรี ใจดี"), "คำนำหน้าชื่อไม่มีผล");
  check(normalizePayee("บริษัท เอ จำกัด") !== normalizePayee("บริษัท บี จำกัด"), "คนละบริษัทไม่ปนกัน");
  check(parseBaht("1,070.5") === 107050 && parseBaht("0.29") === 29 && parseBaht("-5") === null && parseBaht("1.234") === null, "แปลงเงินเป็นสตางค์แม่นยำ และไม่รับค่าผิดรูป");
  // 2091-01-05 เป็นวันศุกร์
  const rounds = ["05", "06", "07", "08", "09", "10", "11", "12"].map((d) => nextPayoutDate(`2091-01-${d}`).slice(8));
  check(rounds.join() === "08,08,08,08,11,11,11,15", "บิล ศ-ส-อา-จ โอนวันจันทร์ บิล อ-พ-พฤ โอนวันพฤหัส");
  check(payoutWeek("2091-01-10").map((g) => `${g.payout.slice(8)}:${g.days.map((d) => d.slice(8)).join("/")}`).join() === "08:05/06/07/08,11:09/10/11", "ปฏิทินแบ่งสัปดาห์ตามรอบโอน");
  check(dayLabel("2091-01-08") === "จันทร์ 8 ม.ค.", "ชื่อวันถูกต้อง");
  const timing = (arrivedOn: string, dueDate: string | null, today: string) => billTiming({ arrivedOn, dueDate, today });
  check(timing("2091-01-09", "2091-01-10", "2091-01-09").level === "late", "ครบกำหนดวันพุธ แต่รอบโอนวันพฤหัส ต้องเตือนก่อนสาย");
  check(timing("2091-01-09", "2091-01-11", "2091-01-09").level === "ok" && timing("2091-01-09", null, "2091-01-11").level === "ok", "ครบกำหนดวันโอนพอดี หรือไม่มีวันครบกำหนด ไม่เตือน");
  check(timing("2091-01-08", null, "2091-01-09").label === "ตกรอบวันจันทร์ 8 ม.ค.", "บิลวันจันทร์ที่ยังไม่โอนในวันอังคาร ขึ้นว่าตกรอบ");
  check(invoiceKeyOf("INV-0101") === invoiceKeyOf("inv 0101") && invoiceKeyOf("1") === null, "เลขที่บิลเทียบโดยไม่สนขีดและช่องว่าง");
  const work = { toReview: 2, late: 1, duplicate: 0, failed: 0, toPay: { count: 3, satang: 100000 }, waitingStatement: 0 };
  check(morningNotice({ ...work, today: "2091-01-08" })!.includes("วันนี้วันโอน") && !morningNotice({ ...work, today: "2091-01-09" })!.includes("วันนี้วันโอน"), "แจ้ง Reiko เฉพาะวันจันทร์และพฤหัส");
  check(morningNotice({ ...work, toReview: 0, toPay: { count: 0, satang: 0 }, today: "2091-01-08" }) === null, "ไม่มีงานค้าง ไม่ส่ง LINE");
  const purposes = [
    { addressKey: normalizeAddress("ห้างทดสอบ สาขาบางนา กรุงเทพ 10260"), purpose: "ค่าเช่าบางนา" },
    { addressKey: normalizeAddress("ห้างทดสอบ สาขาเชียงใหม่ 50000"), purpose: "ค่าเช่าเชียงใหม่" },
  ];
  check(pickPurpose(purposes, "ห้างทดสอบ สาขาเชียงใหม่ 50000") === "ค่าเช่าเชียงใหม่", "ชื่อเดียวหลายที่อยู่ เลือกตามที่อยู่ในบิล");
  check(pickPurpose(purposes, "ภูเก็ต 83000") === null && pickPurpose(purposes, null) === null, "ที่อยู่ไม่ตรงที่ไหน ไม่เดาสาขา");

  const item = (id: string, over: Partial<MatchItem> = {}): MatchItem => ({ id, roundId: "r", payeeKey: normalizePayee(id), bankAccountNo: null, netSatang: 10000, plannedDate: "2091-01-05", ...over });
  const line = (id: string, over: Partial<MatchLine> = {}): MatchLine => ({ id, date: "2091-01-05", satang: 10000, description: "โอนเงิน", counterparty: null, accountHint: null, ...over });
  let r = matchTransfers([item("ร้านกาแฟ"), item("ร้านดอกไม้")], [line("L1", { counterparty: "ร้านดอกไม้" })]);
  check(r.matches.length === 1 && r.matches[0].itemId === "ร้านดอกไม้", "ยอดเท่ากันสองราย ใช้ชื่อผู้รับชี้ขาด");
  r = matchTransfers([item("ร้านกาแฟ"), item("ร้านดอกไม้")], [line("L1")]);
  check(r.matches.length === 0 && Object.keys(r.hints).length === 2, "ยอดเท่ากันสองราย โอนครั้งเดียว ไม่มีชื่อ → ไม่เดา");
  r = matchTransfers([item("ร้านกาแฟ", { bankAccountNo: "123-4-56789-0" })], [line("L1", { accountHint: "x-9999" })]);
  check(r.matches.length === 0 && r.hints["ร้านกาแฟ"].includes("ไม่ตรงกับบิล"), "ยอดตรงแต่เลขบัญชีคนละเลข → ไม่ถือว่าตรง");
  r = matchTransfers([item("ร้านกาแฟ", { bankAccountNo: "123-4-56789-0" })], [line("L1", { accountHint: "xxx-x-x6789-x" })]);
  check(r.matches.length === 1 && r.matches[0].note === null, "เลขบัญชีที่ปิดบางส่วนยังยืนยันได้");
  r = matchTransfers([item("ก", { netSatang: 100 }), item("ข", { netSatang: 250 })], [line("L1", { satang: 350 })]);
  check(r.matches.length === 2 && r.matches.every((m) => m.lineId === "L1"), "ธนาคารตัดทั้งรอบเป็นก้อนเดียว");
  r = matchTransfers([item("ร้านกาแฟ")], [line("L1", { satang: 10001 }), line("L2", { date: "2091-02-20" })]);
  check(r.matches.length === 0, "ต่างหนึ่งสตางค์หรือเลยช่วงวัน ไม่ถือว่าตรง");

  const totals = { isBankStatement: true, periodFrom: null, periodTo: null, openingBalance: "100", closingBalance: "80", totalDeposits: "30", totalWithdrawals: null, withdrawals: [] };
  check(checkStatementTotals(totals, 5000).length === 0 && checkStatementTotals(totals, 4000).length === 1, "จับได้เมื่อ AI อ่าน statement ตกบรรทัด");
  const row = (amount: string) => ({ date: "2091-01-05", amount, balanceAfter: null, description: "", counterparty: null, accountHint: null });
  const part = { ...totals, isBankStatement: false, openingBalance: null, closingBalance: null, totalDeposits: null };
  const merged = mergeStatements([
    { ...part, isBankStatement: true, periodFrom: "2091-01-01", openingBalance: "100", totalWithdrawals: "10.00", withdrawals: [row("10.00")] },
    { ...part, periodTo: "2091-01-31", closingBalance: "70", totalWithdrawals: "20.00", withdrawals: [row("20.00")] },
  ]);
  check(merged.isBankStatement && merged.withdrawals.length === 2 && merged.periodFrom === "2091-01-01" && merged.periodTo === "2091-01-31" && merged.openingBalance === "100" && merged.closingBalance === "70", "รวม statement ที่แบ่งอ่านหลายส่วน");
  check(checkStatementTotals(merged, 3000).length === 0 && checkStatementTotals({ ...merged, totalWithdrawals: "20.00" }, 3000).length === 1, "ยอดรวมรายหน้าใช้ตรวจทานทั้งเล่มได้");
  const long = roundNotice("2091-01-05", Array.from({ length: 200 }, (_, i) => ({ payeeName: `ร้าน ${i}`, purpose: "ค่าวัตถุดิบ", netSatang: 123456 })));
  const chunks = splitForLine(long);
  check(chunks.length > 1 && chunks.every((c) => c.length <= 4500) && chunks.join("\n") === long, "ข้อความ LINE ยาวถูกแบ่งโดยไม่หาย");
}

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const stamp = Date.now();
const bill = (payeeName: string, amountSatang: number, over: Partial<ExtractedBill> = {}): ExtractedBill => ({
  payeeName: `[test] ${payeeName}`, amountSatang, whtSatang: 0, invoiceNo: null, invoiceDate: "2091-01-01", dueDate: null, payeeTaxId: null,
  payeeAddress: null, bankName: null, bankAccountNo: null, purpose: `[test] ค่า${payeeName}`, warnings: [], ...over,
});

async function database() {
  const { prisma } = await import("@lamunn/db-finance");
  const service = await import("../src/lib/accounting/payables/service");
  const rounds = await import("../src/lib/accounting/payables/rounds");
  const statements = await import("../src/lib/accounting/payables/statements");
  const approver = { staffId: `[test]-a-${stamp}`, staffName: "[test] ผู้อนุมัติ", role: "STAFF" as const };
  const payer = { staffId: `[test]-p-${stamp}`, staffName: "[test] ผู้โอน", role: "STAFF" as const };
  const inboxIds: string[] = [];
  const roundIds: string[] = [];
  const statementIds: string[] = [];
  const staffIds: string[] = [];
  const payableIds = new Set<string>();
  const get = (id: string) => prisma.accPayable.findUniqueOrThrow({ where: { id } });
  let n = 0;
  const ingest = async (...bills: ExtractedBill[]) => {
    const { id } = await service.storeInbox({ source: "LINE", sourceRef: `[test]:${stamp}:${(n += 1)}`, data: PNG, fileName: "[test].png" });
    inboxIds.push(id);
    const created = (await service.processInbox(id, async () => bills)) ?? [];
    created.forEach((c) => payableIds.add(c.id));
    return created;
  };
  const statement = async (name: string, data: ExtractedStatement) => {
    const id = await statements.storeStatement(Buffer.from(`[test] ${stamp} ${name}`), `${name}.csv`, "[test]");
    statementIds.push(id);
    return statements.processStatement(id, async () => data);
  };

  try {
    // รับบิล
    const ref = `[test]:${stamp}:dup`;
    const stored = await Promise.all([1, 2, 3].map(() => service.storeInbox({ source: "LINE", sourceRef: ref, data: PNG, fileName: "[test].png" })));
    inboxIds.push(stored[0].id);
    check(stored.filter((s) => s.isNew).length === 1 && new Set(stored.map((s) => s.id)).size === 1, "LINE ส่งข้อความเดิมซ้ำพร้อมกัน เก็บไฟล์เดียว");
    const runs = await Promise.all([1, 2, 3].map(() => service.processInbox(stored[0].id, async () => [bill("ร้านพร้อมกัน", 5000)])));
    runs.forEach((r) => r?.forEach((c) => payableIds.add(c.id)));
    check(runs.filter(Boolean).length === 1, "ไฟล์เดียวถูกอ่านพร้อมกันหลายคำสั่ง สร้างรายการครั้งเดียว");
    await rejects(service.storeInbox({ source: "EMAIL", sourceRef: "x", data: Buffer.from("<html>"), fileName: "a.pdf" }), "รองรับเฉพาะ", "ไฟล์ปลอมนามสกุลถูกปฏิเสธ");

    const failing = await service.storeInbox({ source: "EMAIL", sourceRef: `[test]:${stamp}:fail`, data: PNG, fileName: "[test].png" });
    inboxIds.push(failing.id);
    await service.processInbox(failing.id, async () => { throw new Error("AI ล่ม"); });
    check((await prisma.accPayableInbox.findUniqueOrThrow({ where: { id: failing.id } })).status === "FAILED", "AI ล่ม ไฟล์ยังอยู่และขึ้นสถานะไม่สำเร็จ");
    const retried = await service.processInbox(failing.id, async () => [bill("ร้านอ่านซ้ำ", 7000)]);
    retried?.forEach((c) => payableIds.add(c.id));
    check(retried?.length === 1, "กดอ่านใหม่แล้วสำเร็จ");

    // กันซ้ำด้วยชื่อ+ยอด
    const race = (await Promise.all([ingest(bill("ร้านแข่งกัน", 100000)), ingest(bill("ร้านแข่งกัน", 100000)), ingest(bill("ร้านแข่งกัน", 100000))])).flat();
    check(race.filter((p) => !p.duplicate).length === 1 && race.length === 3, "บิลชื่อและยอดเดียวกันเข้าพร้อมกัน 3 ใบ รับ 1 ใบ อีก 2 ใบเป็นสงสัยซ้ำ");
    const [differentAmount] = await ingest(bill("ร้านแข่งกัน", 100001));
    check(!differentAmount.duplicate, "ชื่อเดิมแต่ยอดต่าง ไม่ถือว่าซ้ำ");
    const dup = race.find((p) => p.duplicate)!;
    await rejects(service.approvePayable(dup.id, approver, false), "เปลี่ยนสถานะ", "อนุมัติรายการที่สงสัยซ้ำไม่ได้");
    await service.confirmNotDuplicate(dup.id, approver);
    check((await get(dup.id)).status === "PENDING", "คนยืนยันว่าไม่ซ้ำ (เช่น ค่าเช่าเดือนใหม่) กลับมารออนุมัติ");
    check((await ingest(bill("ร้านแข่งกัน", 100000)))[0].duplicate, "ใบถัดไปยังถูกจับซ้ำ");

    // กันซ้ำด้วยเลขที่บิล (outsource ส่งบิลเดิมมาอีกโดยยอดหรือชื่อเพี้ยน)
    const [invoice] = await ingest(bill("ร้านส่งซ้ำ", 88000, { invoiceNo: "INV-77/01" }));
    const [resent] = await ingest(bill("บจก. ร้านส่งซ้ำ", 88500, { invoiceNo: "inv 7701" }));
    check(resent.duplicate && (await get(resent.id)).duplicateOfId === invoice.id, "เลขที่บิลเดิมแต่ยอดต่าง ถูกจับเป็นสงสัยซ้ำ");
    await rejects(service.confirmNotDuplicate(resent.id, approver), "จ่ายซ้ำไม่ได้", "พนักงานปล่อยบิลเลขที่ซ้ำไม่ได้");
    check(!(await ingest(bill("ร้านอื่น", 88000, { invoiceNo: "INV-77/01" })))[0].duplicate, "เลขที่เดียวกันแต่คนละร้าน ไม่ถือว่าซ้ำ");
    const [other] = await ingest(bill("ร้านส่งซ้ำ", 91000, { invoiceNo: "INV-7702" }));
    const changed = { payeeName: "[test] ร้านส่งซ้ำ", amountSatang: 91000, whtSatang: 0, purpose: "[test]", invoiceNo: "INV-7701", dueDate: null, bankName: null, bankAccountNo: null, payeeAddress: null };
    await rejects(service.editPayable(other.id, changed), "มีอยู่ในระบบแล้ว", "แก้เลขที่บิลให้ชนใบเดิมไม่ได้");
    await service.approvePayable(invoice.id, approver, false);
    await prisma.accPayable.update({ where: { id: other.id }, data: { invoiceNo: "INV-7701" } });
    await rejects(service.approvePayable(other.id, approver, false), "อนุมัติซ้ำไม่ได้", "อนุมัติบิลเลขที่เดียวกันสองใบไม่ได้");
    const twins = (await Promise.all([ingest(bill("ร้านแฝด", 5100, { invoiceNo: "TW-001" })), ingest(bill("ร้านแฝด", 5200, { invoiceNo: "TW-001" }))])).flat();
    check(twins.filter((p) => p.duplicate).length === 1, "บิลเลขที่เดียวกันเข้าพร้อมกัน รับใบเดียว");
    const [wrong] = await ingest(bill("ร้านออกบิลผิด", 6000, { invoiceNo: "W-001" }));
    await service.rejectPayable(wrong.id, "[test] ยอดผิด");
    const [fixed] = await ingest(bill("ร้านออกบิลผิด", 6500, { invoiceNo: "W-001" }));
    await service.confirmNotDuplicate(fixed.id, approver);
    check((await get(fixed.id)).status === "PENDING", "ใบแรกถูกปฏิเสธไปแล้ว ใบที่แก้ยอดมาใหม่ปล่อยได้");

    // อนุมัติ + จำว่าเป็นค่าอะไร + เตือนบัญชีเปลี่ยน
    const address = "99 ห้างทดสอบ สาขาบางนา";
    const [rent] = await ingest(bill("บริษัท ห้างทดสอบ จำกัด", 2000000, { payeeAddress: address, bankAccountNo: "111-1-11111-1", whtSatang: 100000 }));
    const edit = { payeeName: "[test] บริษัท ห้างทดสอบ จำกัด", amountSatang: 2000000, whtSatang: 100000, purpose: "[test] ค่าเช่าสาขาบางนา", invoiceNo: null, dueDate: null, bankName: null, bankAccountNo: "111-1-11111-1", payeeAddress: address };
    await service.editPayable(rent.id, edit);
    await service.approvePayable(rent.id, approver, true);
    const [nextRent] = await ingest(bill("บจก. ห้างทดสอบ", 2100000, { payeeAddress: address, bankAccountNo: "222-2-22222-2" }));
    const nextRow = await get(nextRent.id);
    check(nextRow.purpose === "[test] ค่าเช่าสาขาบางนา", "บิลเดือนถัดไปรู้เองว่าเป็นค่าอะไรจากชื่อและที่อยู่");
    check(nextRow.warnings[0]?.includes("เลขบัญชีปลายทางไม่ตรง"), "เลขบัญชีเปลี่ยนจากเดิม มีคำเตือน");
    await rejects(service.editPayable(nextRent.id, edit), "อยู่ในระบบแล้ว", "แก้ให้ชื่อและยอดชนรายการเดิมไม่ได้");
    await rejects(service.editPayable(rent.id, edit), "รออนุมัติ", "แก้ยอดหลังอนุมัติไม่ได้");
    const [rejected] = await ingest(bill("ร้านไม่จ่าย", 9900));
    await service.rejectPayable(rejected.id, "[test]");
    check((await ingest(bill("ร้านไม่จ่าย", 9900)))[0].duplicate, "บิลที่ปฏิเสธไปแล้วส่งมาอีก ไม่หลุดกลับมารออนุมัติ");

    // รอบตั้งโอน
    const names = ["ร้านหนึ่ง", "ร้านสอง", "ร้านสาม", "ร้านสี่"];
    const created = await ingest(...names.map((name, i) => bill(name, 30000 + i)));
    for (const c of created) await service.approvePayable(c.id, approver, false);
    const ids = [rent.id, ...created.map((c) => c.id)];
    const roundId = await rounds.openRound("2091-01-05", ids.slice(0, 4), payer);
    roundIds.push(roundId);
    await rejects(rounds.openRound("2091-01-05", [ids[0]], payer), "ถูกย้ายไปแล้ว", "รายการเดียวอยู่สองรอบไม่ได้");
    check((await prisma.accPayoutRound.count({ where: { createdBy: payer.staffName } })) === 1, "เปิดรอบไม่สำเร็จต้องไม่ทิ้งรอบว่าง");
    await rounds.addToRound(roundId, [ids[4]]);
    await rejects(rounds.tickPayable(roundId, ids[0], true, approver), "การเงินอีกคน", "คนอนุมัติติ๊กโอนรายการตัวเองไม่ได้");
    for (const id of ids.slice(0, 4)) await rounds.tickPayable(roundId, id, true, payer);
    await rejects(rounds.submitRound(roundId, payer), "เหลืออีก 1", "ติ๊กไม่ครบส่งรอบไม่ได้");
    check((await prisma.accPayoutRound.findUniqueOrThrow({ where: { id: roundId } })).status === "OPEN", "ส่งไม่ผ่านแล้วรอบยังเปิดอยู่");
    await rounds.tickPayable(roundId, ids[4], true, payer);
    const submits = await Promise.allSettled([rounds.submitRound(roundId, payer), rounds.submitRound(roundId, payer)]);
    check(submits.filter((s) => s.status === "fulfilled").length === 1, "กดส่งรอบซ้อนกันสำเร็จครั้งเดียว");
    const round = await prisma.accPayoutRound.findUniqueOrThrow({ where: { id: roundId } });
    check(round.status === "SUBMITTED" && round.lineStatus === "FAILED", "LINE ส่งไม่ได้ รอบยังถูกบันทึก และมีสถานะให้ส่งซ้ำ");
    await rejects(rounds.removeFromRound(roundId, ids[0]), "ส่งไปแล้ว", "แก้รอบที่ส่งแล้วไม่ได้");

    // กระทบยอด
    const out = (date: string, satang: number, counterparty: string | null, balanceSatang: number): ExtractedStatement["lines"][number] => ({ date, satang, counterparty, balanceSatang, description: "โอนเงิน", accountHint: null });
    const early = await statement("early", { periodFrom: "2091-01-01", periodTo: "2091-01-03", warnings: [], lines: [out("2091-01-02", 777, "อื่นๆ", 1)] });
    check(early.unmatched === 0 && (await get(ids[0])).status === "SENT", "statement ก่อนวันตั้งโอน ไม่ฟ้องว่าไม่ได้โอน");
    const lines = [
      out("2091-01-05", 1900000, "บจก. [test] ห้างทดสอบ", 900),
      out("2091-01-05", 30000, "[test] ร้านหนึ่ง", 800),
      out("2091-01-06", 30001, null, 700),
      out("2091-01-06", 4500, "ค่าธรรมเนียม", 600),
    ];
    const first = await statement("first", { periodFrom: "2091-01-04", periodTo: "2091-01-07", warnings: [], lines });
    check(first.paid === 3 && first.unmatched === 2, "statement ตรง 3 รายการ (ค่าเช่าเทียบยอดหลังหัก ณ ที่จ่าย) ค้าง 2 รายการ");
    check((await get(ids[2])).statusNote?.includes("ไม่แสดงชื่อ") && (await get(ids[1])).statusNote === null, "ยอดที่ไม่มีชื่อผู้รับถูกติดหมายเหตุให้ดูอีกครั้ง");
    await rejects(statement("first", { periodFrom: "2091-01-04", periodTo: "2091-01-07", warnings: [], lines }), "เคยอัปโหลด", "อัปโหลดไฟล์เดิมซ้ำไม่ได้");

    // ไฟล์ใหม่ช่วงซ้อนกัน: บรรทัดเดิมต้องไม่ถูกใช้ยืนยันรายการอื่น
    const second = await statement("overlap", { periodFrom: "2091-01-04", periodTo: "2091-01-09", warnings: [], lines: [...lines, out("2091-01-08", 30002, "[test] ร้านสาม", 500)] });
    check(second.paid === 1 && second.unmatched === 1, "statement ช่วงซ้อนกัน นับเฉพาะบรรทัดใหม่");
    check((await prisma.accPayoutStatementLine.count({ where: { statementId: { in: statementIds }, isRepeat: true } })) === 4, "บรรทัดซ้ำ 4 บรรทัดถูกกันไว้");

    // แก้ยอดค้าง
    const stuck = ids[4];
    const usedLine = (await get(ids[1])).statementLineId!;
    await rejects(statements.resolveUnmatched(stuck, { action: "pair", lineId: usedLine, note: "x" }, payer), "ถูกใช้ยืนยัน", "จับคู่เองกับเงินออกที่ใช้ไปแล้วไม่ได้");
    await statements.resolveUnmatched(stuck, { action: "requeue" }, payer);
    const requeued = await get(stuck);
    check(requeued.status === "APPROVED" && requeued.roundId === null, "ยอดที่ไม่ได้โอนย้ายกลับไปรอรอบถัดไป");
    const nextRound = await rounds.openRound("2091-01-09", [stuck], payer);
    roundIds.push(nextRound);
    await rounds.removeFromRound(nextRound, stuck);
    check((await prisma.accPayoutRound.count({ where: { id: nextRound } })) === 0 && (await get(stuck)).status === "APPROVED", "เอารายการสุดท้ายออก รอบว่างหายไป รายการยังอยู่");

    const content = await statementContent(Buffer.from("วันที่,ถอน\n2091-01-05,100"), "a.csv");
    check(content.length === 1 && String(content[0].text).includes("2091-01-05,100") && sniffMime(PNG) === "image/png", "อ่าน CSV ภาษาไทยและตรวจชนิดไฟล์จากเนื้อไฟล์");
    const long = await statementContent(Buffer.from(Array.from({ length: 90 }, (_, i) => `row${i + 1}`).join("\n")), "a.csv");
    check(long.length === 3 && long.every((p, i) => String(p.text).includes("<header>") === i > 0) && String(long[2].text).endsWith("row90\n</statement>"), "statement ยาวแบ่งเป็นส่วนครบทุกบรรทัด");
    const paged = await statementContent(Buffer.from("หน้า1\n\f\nหน้า2"), "a.pdf.txt");
    check(paged.length === 2, "statement จาก PDF แบ่งตามหน้า");
    await rejects(statementContent(Buffer.from("x\n".repeat(2000)), "a.csv"), "ยาวเกินไป", "statement ยาวเกินกำหนดบอกให้แบ่งช่วงวัน");

    // หน้าที่ 3 คน
    const { getDuties } = await import("../src/lib/accounting/payables/duties");
    const people = await Promise.all(["ตรวจ", "โอน", "กระทบ"].map((name, i) => prisma.staffUser.create({ data: { name: `[test] ${name}`, email: `test-${stamp}-${i}@example.test`, passwordHash: "x" } })));
    staffIds.push(...people.map((p) => p.id));
    if ((await prisma.accPayableDuty.count()) === 0) {
      check((await getDuties({ staffId: people[0].id, role: "STAFF" })).PAYER.mine, "ยังไม่กำหนดใคร ทุกคนทำได้");
    }
    for (const [i, duty] of (["APPROVER", "PAYER", "RECONCILER"] as const).entries()) await prisma.accPayableDuty.create({ data: { staffId: people[i].id, duty } });
    const own = await getDuties({ staffId: people[2].id, role: "STAFF" });
    check(own.RECONCILER.mine && !own.PAYER.mine && !own.APPROVER.mine, "คนที่สามทำได้เฉพาะขั้นเช็คยอดโอน");
    check(own.PAYER.names.includes("[test] โอน"), "หน้าจอบอกได้ว่าขั้นไหนเป็นหน้าที่ใคร");
    await prisma.staffUser.update({ where: { id: people[1].id }, data: { isActive: false } });
    check(!(await getDuties({ staffId: people[2].id, role: "STAFF" })).PAYER.names.includes("[test] โอน"), "พนักงานที่ปิดบัญชีแล้วไม่ค้างเป็นเจ้าของขั้นตอน");
  } finally {
    await prisma.accPayableDuty.deleteMany({ where: { staffId: { in: staffIds } } });
    await prisma.staffUser.deleteMany({ where: { id: { in: staffIds } } });
    await prisma.accPayable.deleteMany({ where: { id: { in: Array.from(payableIds) } } });
    await prisma.accPayable.deleteMany({ where: { inboxId: { in: inboxIds } } });
    await prisma.accPayoutRound.deleteMany({ where: { id: { in: roundIds } } });
    await prisma.accPayoutStatement.deleteMany({ where: { id: { in: statementIds } } });
    await prisma.accPayableInbox.deleteMany({ where: { id: { in: inboxIds } } });
    await prisma.accPayeePurpose.deleteMany({ where: { createdBy: approver.staffName } });
    await prisma.$disconnect();
  }
}

pure();
database().then(
  () => console.log("✅ verify-payables ผ่านทั้งหมด"),
  (error) => { console.error(error); process.exitCode = 1; }
);
