/** พิสูจน์ระบบตรวจสอบยอดโอนทั้งวงจร: รับบิล → กันซ้ำ → อนุมัติ → ตั้งโอน → กระทบ statement → แก้ยอดค้าง
 *
 * ใช้ได้กับฐานข้อมูลในเครื่อง (localhost) เท่านั้น เพราะการจับคู่ทำกับทุกรายการที่รอ statement ในฐาน
 * ถ้ารันกับฐานจริง ข้อมูลทดสอบจะไปเปลี่ยนสถานะรายการจริงได้
 *   DATABASE_URL=postgresql://...@localhost:5432/... npx tsx scripts/verify-payables.ts */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import type { ExtractedBill, ExtractedStatement } from "../src/lib/accounting/payables/claude";
import { checkStatementTotals, mergeStatements, sniffMime, statementContent } from "../src/lib/accounting/payables/claude";
import { categoryGuide, categoryLabel, summarizeExpenses, type ExpenseEntry } from "../src/lib/accounting/payables/categories";
import { compareRent, findBranch, isRentBill, type RentBasis } from "../src/lib/accounting/payables/rentLogic";
import * as store from "../src/lib/accounting/payables/categoryStore";
import { linkMallStores, loadPartners } from "../src/lib/accounting/payables/partners";
import { billTiming, dayLabel, invoiceKeyOf, LOCKED_FILE, matchTransfers, morningNotice, nextPayoutDate, payoutWeek, normalizePayee, parseBaht, pickVendor, normalizeAddress, roundNotice, splitForLine, type MatchItem, type MatchLine } from "../src/lib/accounting/payables/logic";

const host = (() => { try { return new URL(process.env.DATABASE_URL ?? "").hostname; } catch { return ""; } })();
if (!["localhost", "127.0.0.1"].includes(host)) throw new Error("หยุด: สคริปต์นี้รันได้เฉพาะ DATABASE_URL ที่เป็น localhost");
// กันไม่ให้การทดสอบส่ง LINE เข้ากลุ่มจริง
delete process.env.PAYABLE_LINE_ACCESS_TOKEN;
delete process.env.PAYABLE_LINE_TEAM_ID;
delete process.env.PAYABLE_LINE_PURCHASING_ID;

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
  check(morningNotice({ ...work, rentBlocked: 2, today: "2091-01-09" })!.includes("ค่าเช่ายังไม่ตรงกับ POS 2 ใบ"), "สรุปงานเช้าบอกจำนวนบิลค่าเช่าที่ยังอนุมัติไม่ได้");
  const purposes = [
    { addressKey: normalizeAddress("ห้างทดสอบ สาขาบางนา กรุงเทพ 10260"), purpose: "ค่าเช่าบางนา" },
    { addressKey: normalizeAddress("ห้างทดสอบ สาขาเชียงใหม่ 50000"), purpose: "ค่าเช่าเชียงใหม่" },
  ];
  check(pickVendor(purposes, "ห้างทดสอบ สาขาเชียงใหม่ 50000")?.purpose === "ค่าเช่าเชียงใหม่", "ชื่อเดียวหลายที่อยู่ เลือกตามที่อยู่ในบิล");
  check(pickVendor(purposes, "ภูเก็ต 83000") === null && pickVendor(purposes, null) === null, "ที่อยู่ไม่ตรงที่ไหน ไม่เดาสาขา");

  // เทียบค่าเช่า (GP 20% ของยอดขาย 100,000 = 20,000)
  const basis: RentBasis = { fixed: false, creditTerm: false, storefrontSatang: 9000000, deliverySatang: 1000000, rentSatang: 2000000, gpSatang: 2000000, minimumSatang: 0, minimumApplied: false, minimumPaid: false, salesThrough: "2091-01-31" };
  const rent = (bill: number, over: Partial<RentBasis> = {}, others = 0) => compareRent(bill, { ...basis, ...over }, others, "2091-01");
  check(rent(2000000).state === "match" && rent(2000100).state === "match" && rent(2000101).state === "over" && rent(1999899).state === "under", "ค่าเช่าต่างไม่เกิน 1 บาทถือว่าตรง เกินนั้นไม่ตรง");
  check(rent(2500000).diffSatang === 500000 && rent(1500000).diffSatang === -500000, "บอกส่วนต่างถูกทั้งทางมากและน้อย");
  check(rent(2140000).hints.some((h) => h.includes("บวก VAT ซ้ำ")), "ต่างกันเท่า VAT พอดี มีคำบอกใบ้");
  const minimum = { minimumSatang: 3000000, minimumApplied: true, rentSatang: 3000000 };
  check(rent(3000000, minimum).state === "match", "ยอดขายไม่ถึง Minimum ใช้ Minimum");
  check(rent(1000000, { ...minimum, creditTerm: true }).state === "match", "สาขา Credit Term จ่ายเองแค่ส่วนที่ไม่ถึง Minimum");
  check(rent(2000000, { creditTerm: true }).state === "over" && rent(2000000, { creditTerm: true }).hints.some((h) => h.includes("Credit Term")), "สาขา Credit Term ส่งบิลเต็มเดือนมา เตือนว่าห้างหักไปแล้ว");
  check(rent(500000, { minimumSatang: 1500000, minimumPaid: true }).state === "match", "จ่าย Minimum ไปแล้ว เหลือเทียบเฉพาะส่วนเกิน");
  check(rent(500000, { minimumSatang: 1500000, minimumPaid: true }, 1500000).state === "match", "Minimum ที่ติ๊กไว้กับบิลที่อนุมัติแล้วไม่ถูกหักซ้อนกัน");
  check(rent(2000000, {}, 2000000).diffSatang === 2000000, "บิลค่าเช่าเดือนเดียวกันมาอีกใบ เห็นเป็นส่วนเกินทั้งใบ");
  const split = (bill: number, kind: "MINIMUM" | "EXCESS", others = 0, excess = 0, over: Partial<RentBasis> = {}) => compareRent(bill, { ...basis, minimumSatang: 1500000, ...over }, others, "2091-01", kind, excess);
  check(split(1500000, "MINIMUM").state === "match" && split(500000, "EXCESS").state === "match", "ห้างเก็บสองบิล ใบ Minimum และใบส่วนเกินเทียบแยกกันและรวมกันได้ค่าเช่าทั้งเดือน");
  check(split(500000, "EXCESS", 1500000).state === "match" && split(1500000, "MINIMUM", 500000, 500000).state === "match", "ใบไหนอนุมัติก่อนก็ไม่กระทบอีกใบ");
  check(split(1500000, "MINIMUM", 1500000).state === "over" && split(500000, "EXCESS", 500000, 500000).state === "over" && split(500000, "EXCESS", 2000000).state === "over", "Minimum หรือส่วนเกินที่จ่ายแล้วส่งมาอีก ไม่ตรง");
  check(split(100000, "EXCESS", 0, 0, { minimumSatang: 3000000, rentSatang: 3000000, minimumApplied: true }).hints[0].includes("ไม่ควรมีส่วนเกิน"), "ยอดขายไม่ถึง Minimum แต่เก็บส่วนเกิน มีคำเตือน");
  check(split(1500000, "MINIMUM", 0, 0, { minimumPaid: true }).state === "over", "Minimum ที่ติ๊กว่าจ่ายแล้วในหน้าค่าเช่า เก็บซ้ำไม่ได้");
  check(rent(2000000, { salesThrough: "2091-01-20" }).hints.some((h) => h.includes("ยอดขายในระบบมีถึง")), "ยอดขายยังไม่ครบเดือน มีคำเตือน");
  const malls = [{ name: "Central Rama 3" }, { name: "Central" }, { name: "The Mall Ram" }];
  check(findBranch(malls, "ค่าเช่า CENTRAL RAMA3 ม.ค.")?.name === "Central Rama 3" && findBranch(malls, "Central Rama 3 และ The Mall Ram") === null && findBranch(malls, "ค่าเช่าโกดัง") === null, "จับคู่ชื่อสาขาที่เจาะจงที่สุด ถ้ากำกวมไม่เดา");
  check(isRentBill({ category: null, isAdvance: false, items: [{ category: "branch.rent" }] }) && !isRentBill({ category: "branch.rent", isAdvance: true, items: [] }), "บิลที่มีค่าเช่าปนอยู่นับเป็นบิลค่าเช่า ส่วนเงินสำรองจ่ายไม่นับ");

  // หมวดค่าใช้จ่าย
  const listed = [["cogs.ingredient", "cogs"], ["marketing.ads", "marketing"], ["separate.deposit", "separate"], ["separate.owner", "separate"]].map(([key, groupKey]) => ({ key, groupKey, label: key, isActive: key !== "marketing.ads" }));
  check(!categoryGuide(listed).includes("marketing.ads") && categoryGuide(listed).split("\n").length === 3, "AI ไม่เห็นหมวดที่เลิกใช้แล้ว");
  const spent = (category: string | null, satang: number, confirmed = true): ExpenseEntry => ({ id: `${category}${satang}`, category, satang, confirmed, payeeName: "", description: "", date: "2091-01-05", isAdvance: false });
  const sum = summarizeExpenses([spent("cogs.ingredient", 1001), spent("cogs.ingredient", 2), spent("marketing.ads", 500, false), spent("separate.deposit", 90000, false), spent("separate.owner", 7), spent(null, 33)], listed);
  check(sum.expenseSatang === 1503 && sum.groups.find((g) => g.key === "cogs")!.satang === 1003, "รวมยอดตามหมวดตรงทุกสตางค์ รวมหมวดที่เลิกใช้แล้ว");
  check(sum.separate?.satang === 90007 && sum.unconfirmedSatang === 500, "มัดจำ/เงินส่วนตัวแยกต่างหาก ไม่ปนกับค่าใช้จ่ายรายเดือน");
  check(sum.uncategorized.length === 1, "รายการไม่มีหมวดถูกแจ้งแยก ไม่หายเงียบ");
  check(roundNotice("2091-01-05", [{ payeeName: "ก", purpose: "คืนเงินสำรองจ่าย", netSatang: 300, details: [{ text: "น้ำมัน", satang: 100 }, { text: "กล่อง", satang: 200 }] }]).includes("- น้ำมัน 1.00\n   - กล่อง 2.00"), "LINE แจกแจงรายการข้างในยอดสำรองจ่าย");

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
  payeeAddress: null, bankName: null, bankAccountNo: null, purpose: `[test] ค่า${payeeName}`, category: "cogs.ingredient", warnings: [], ...over,
});

/** รันสคริปต์ Gmail ตัวจริงกับ Gmail จำลอง */
function gmailScript() {
  const props: Record<string, string> = { ENDPOINT: "https://test.invalid", };
  const triggers: { name: string; hour?: number; zone?: string; after?: number }[] = [];
  const posts: { ping?: boolean; messageId?: string; fileName?: string; data?: string; position?: number; total?: number; tooLarge?: boolean }[] = [];
  const server = { code: 200, waiting: 0 };
  const mail = (id: string, daysAgo: number, ...files: string[]) => ({
    // เมลที่ขึ้นต้น own คือเมลที่บัญชีเราส่งเอง
    getId: () => id, getDate: () => new Date(Date.now() - daysAgo * 86400000), getFrom: () => (id.startsWith("own") ? "Us <Bills@test.invalid>" : "[test]"), getSubject: () => "[test]",
    getAttachments: () => files.map((name) => ({ getName: () => name, getSize: () => (name === "huge.pdf" ? 21 * 1024 * 1024 : 1000), getBytes: () => (name === "scan.pdf" ? Buffer.alloc(7 * 1024 * 1024) : Buffer.from([1])) })),
  });
  const threads = [[mail("old", 300, "old.pdf"), mail("new", 0, "bill.PDF", "logo.png"), mail("own", 0, "forwarded.pdf")], ...Array.from({ length: 55 }, (_, i) => [mail(`m${i}`, 1, "a.pdf")])];
  const context = {
    console: { warn() {}, error() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k: string) => props[k] ?? null, setProperty: (k: string, v: string) => { props[k] = v; }, deleteProperty: (k: string) => { delete props[k]; }, getProperties: () => ({ ...props }) }) },
    Session: { getEffectiveUser: () => ({ getEmail: () => "bills@test.invalid" }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    Utilities: { base64Encode: (b: Buffer) => String(b.length) },
    GmailApp: { search: (_q: string, start: number, max: number) => threads.slice(start, start + max).map((m) => ({ getMessages: () => m })) },
    UrlFetchApp: { fetch: (_u: string, o: { payload: string }) => { const body = JSON.parse(o.payload); posts.push(body); return { getResponseCode: () => server.code, getContentText: () => JSON.stringify(body.ping ? { retried: 0, waiting: server.waiting } : { stored: true }) }; } },
    ScriptApp: {
      getIdentityToken: () => "[test]",
      getProjectTriggers: () => triggers.map((t) => ({ ...t, getHandlerFunction: () => t.name })),
      deleteTrigger: (t: { name: string }) => { triggers.splice(triggers.findIndex((x) => x.name === t.name), 1); },
      newTrigger: (name: string) => {
        const t: (typeof triggers)[number] = { name };
        const b = { timeBased: () => b, atHour: (h: number) => { t.hour = h; return b; }, nearMinute: () => b, everyDays: () => b, inTimezone: (z: string) => { t.zone = z; return b; }, after: (ms: number) => { t.after = ms; return b; }, create: () => { triggers.push(t); } };
        return b;
      },
    },
  };
  const call = (name: string) => runInNewContext(`${readFileSync(join(__dirname, "../docs/payables-gmail.gs"), "utf8")}\n${name}();`, context);
  const files = () => posts.filter((p) => !p.ping);

  server.waiting = 1;
  call("install");
  const daily = triggers.filter((t) => t.name === "sendBills");
  check(daily.length === 1 && daily[0].hour === 8 && daily[0].zone === "Asia/Bangkok", "สคริปต์ Gmail ตั้งเวลาดึงวันละครั้ง 8 โมงเช้าเวลาไทย");
  check(files().length === 56 && files().every((p) => /\.pdf$/i.test(p.fileName!)), "ดึงเฉพาะ PDF ครบทุกฉบับแม้เกิน 50 ฉบับ");
  check(!files().some((p) => p.messageId === "old"), "บิลเก่าในบทสนทนาเดิมไม่ถูกส่งใหม่");
  check(triggers.filter((t) => t.name === "continueBills").length === 1, "AI ยังอ่านไม่ครบ ตั้งให้ทำต่อเช้านี้");
  server.waiting = 0;
  call("continueBills");
  check(files().length === 56 && triggers.length === 1, "ทำต่อแล้วไม่ส่งไฟล์ซ้ำ และครบแล้วหยุดเอง");
  server.code = 500;
  let gaveUp = 0;
  threads.push([mail("late", 0, "late.pdf")]);
  call("sendBills");
  for (let i = 0; i < 20 && triggers.some((t) => t.name === "continueBills"); i++) {
    try { call("continueBills"); } catch { gaveUp += 1; }
  }
  check(triggers.length === 1 && files().length === 56 + 10, "ระบบล่ม ลองใหม่ 10 รอบแล้วหยุด ไม่วนไม่จบ");
  check(gaveUp === 1, "ส่งไม่ได้ทั้งเช้า สคริปต์จบแบบผิดพลาดเพื่อให้ Google ส่งอีเมลเตือน");
  server.code = 200;
  call("sendBills");
  check(files().length === 56 + 11 && props["sent:late"], "วันถัดไประบบกลับมา ดึงบิลที่ค้างได้");
  threads.push([mail("big", 0, "scan.pdf", "huge.pdf")]);
  call("sendBills");
  const big = files().filter((p) => p.messageId === "big");
  const MB = 1024 * 1024;
  check(big.filter((p) => p.fileName === "scan.pdf").map((p) => `${p.position}/${p.total}:${p.data}`).join() === `0/3:${3 * MB},1/3:${3 * MB},2/3:${MB}`, "PDF ใหญ่ถูกหั่นส่งครบทุกส่วนตามลำดับ");
  check(big.filter((p) => p.fileName === "huge.pdf").every((p) => p.tooLarge && p.data === "0") && big.length === 4, "PDF เกิน 20 MB แจ้งระบบให้ขึ้นเตือน โดยไม่ส่งไฟล์");
}

/** ไม่ยิงหา Claude จริง ดูแค่ว่าส่ง workspace ไปถูกเมื่อใช้คีย์แบบ Organization */
async function claudeWorkspace() {
  const { extractBills } = await import("../src/lib/accounting/payables/claude");
  const original = { fetch: globalThis.fetch, key: process.env.ANTHROPIC_API_KEY, workspace: process.env.PAYABLE_CLAUDE_WORKSPACE_ID };
  const sent: Headers[] = [];
  globalThis.fetch = (async (_url: unknown, init: RequestInit) => {
    sent.push(new Headers(init.headers));
    return Response.json({ stop_reason: "end_turn", content: [{ type: "text", text: '{"bills":[]}' }] });
  }) as typeof fetch;
  try {
    process.env.ANTHROPIC_API_KEY = "[test]";
    process.env.PAYABLE_CLAUDE_WORKSPACE_ID = " wrkspc_test ";
    await extractBills(Buffer.from("%PDF-1.4"), "application/pdf");
    delete process.env.PAYABLE_CLAUDE_WORKSPACE_ID;
    await extractBills(Buffer.from("%PDF-1.4"), "application/pdf");
  } finally {
    globalThis.fetch = original.fetch;
    for (const [name, value] of [["ANTHROPIC_API_KEY", original.key], ["PAYABLE_CLAUDE_WORKSPACE_ID", original.workspace]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
  check(sent[0].get("anthropic-workspace-id") === "wrkspc_test" && !sent[1].has("anthropic-workspace-id"), "ส่งรหัส workspace ให้ Claude เฉพาะเมื่อตั้งค่าไว้");
}

/** PDF จริงที่เข้ารหัสด้วยไลบรารีอื่น จะได้ไม่ใช่การตรวจโค้ดตัวเองกับตัวเอง */
async function makePdf(text: string, options: object): Promise<Buffer> {
  // @ts-expect-error ไลบรารีนี้ไม่มี type
  const { default: PDFDocument } = await import("@react-pdf/pdfkit");
  const doc = new PDFDocument({ info: { Title: "[test] (bill)" }, ...options });
  const chunks: Buffer[] = [];
  doc.on("data", (chunk: Uint8Array) => chunks.push(Buffer.from(chunk)));
  const ended = new Promise((resolve) => doc.on("end", resolve));
  doc.font("Helvetica").text(text);
  doc.addPage().text("page two");
  doc.end();
  await ended;
  return Buffer.concat(chunks);
}

async function readPdf(data: Buffer): Promise<{ text: string; title: string; pages: number }> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data), verbosity: 0 }).promise;
  const content = await (await doc.getPage(1)).getTextContent();
  const info = (await doc.getMetadata()).info as { Title?: string };
  return { text: content.items.map((i) => ("str" in i ? i.str : "")).join(""), title: info.Title ?? "", pages: doc.numPages };
}

async function lockedPdf() {
  const { unlockPdf } = await import("../src/lib/accounting/payables/pdfUnlock");
  for (const [pdfVersion, name] of [["1.3", "RC4 40 บิต"], ["1.4", "RC4 128 บิต"], ["1.6", "AES-128"]]) {
    const locked = await makePdf("Total 12,881.00", { pdfVersion, userPassword: "12345678", ownerPassword: "owner" });
    const opened = unlockPdf(locked, ["", "wrong", "12345678"]);
    const read = opened && (await readPdf(opened));
    check(!!opened && !opened.includes("/Encrypt") && read?.text === "Total 12,881.00" && read.title === "[test] (bill)" && read.pages === 2, `เปิดไฟล์ติดรหัสแบบ ${name} ได้ครบทุกหน้า`);
    check(unlockPdf(locked, ["", "wrong"]) === null, `รหัสผิดเปิดไฟล์แบบ ${name} ไม่ได้`);
  }
  const printOnly = unlockPdf(await makePdf("open", { pdfVersion: "1.4", ownerPassword: "owner" }), [""]);
  check(!!printOnly && (await readPdf(printOnly)).text === "open", "ไฟล์ที่ล็อกแค่การแก้ไขเปิดได้โดยไม่ต้องใส่รหัส");
  const plain = await makePdf("plain", {});
  check(unlockPdf(plain, []) === plain, "ไฟล์ปกติไม่ถูกแตะ");
}

async function googleIdentity() {
  const { generateKeyPairSync, sign } = await import("node:crypto");
  const { isOurGmailScript } = await import("../src/lib/accounting/payables/googleIdentity");
  const ours = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const keys = async () => [{ ...ours.publicKey.export({ format: "jwk" }), kid: "k1" }];
  const now = Math.floor(Date.now() / 1000);
  const good = { iss: "https://accounts.google.com", aud: "ours", email: "bills@test.invalid", email_verified: true, iat: now, exp: now + 3600 };
  const token = (claims: object = {}, header: object = {}, key = ours.privateKey) => {
    const body = [{ alg: "RS256", kid: "k1", ...header }, { ...good, ...claims }].map((p) => Buffer.from(JSON.stringify(p)).toString("base64url")).join(".");
    return `Bearer ${body}.${sign("RSA-SHA256", Buffer.from(body), key).toString("base64url")}`;
  };
  const expected = { email: "Bills@test.invalid", clientId: "ours" };
  const allowed = (value: string | null, want: { email?: string; clientId?: string } = expected) => isOurGmailScript(value, want, keys);
  check(await allowed(token()), "สคริปต์ Gmail ของเราผ่านการตรวจตัวตน");
  check(!(await allowed(token({ email: "x@test.invalid" }))) && !(await allowed(token({ email_verified: false }))), "บัญชี Google อื่นส่งบิลเข้าไม่ได้");
  check(!(await allowed(token({ aud: "someone-else" }))), "token ของแอปอื่นที่บัญชีเดียวกันเคยล็อกอิน ใช้ไม่ได้");
  check(!(await allowed(token({ exp: now - 1 }))) && !(await allowed(token({ iss: "https://evil.test" }))), "token หมดอายุหรือไม่ได้ออกโดย Google ใช้ไม่ได้");
  check(!(await allowed(token({}, {}, other.privateKey))) && !(await allowed(token({}, { alg: "none" }))) && !(await allowed(token({}, { kid: "k2" }))), "ลายเซ็นปลอมใช้ไม่ได้");
  const [head, , signature] = token().split(".");
  check(!(await allowed(`${head}.${Buffer.from(JSON.stringify({ ...good, exp: now + 9999 })).toString("base64url")}.${signature}`)), "แก้เนื้อหาหลังเซ็นแล้วใช้ไม่ได้");
  check(!(await allowed(null)) && !(await allowed("Bearer a.b.c")) && !(await allowed(token(), {})) && !(await allowed(token({ aud: undefined }), { email: expected.email })), "ไม่มี token หรือยังไม่ตั้งค่า ปิดรับไว้ก่อน");
}

async function database() {
  const { prisma } = await import("@lamunn/db-finance");
  const service = await import("../src/lib/accounting/payables/service");
  const { checkRents } = await import("../src/lib/accounting/payables/rent");
  const rounds = await import("../src/lib/accounting/payables/rounds");
  const statements = await import("../src/lib/accounting/payables/statements");
  const approver = { staffId: `[test]-a-${stamp}`, staffName: "[test] ผู้อนุมัติ", role: "STAFF" as const };
  const payer = { staffId: `[test]-p-${stamp}`, staffName: "[test] ผู้โอน", role: "STAFF" as const };
  const inboxIds: string[] = [];
  const roundIds: string[] = [];
  const statementIds: string[] = [];
  const staffIds: string[] = [];
  const branchIds: string[] = [];
  const rentOf = async (id: string) => (await checkRents([await prisma.accPayable.findUniqueOrThrow({ where: { id }, include: { items: true } })])).get(id)!;
  const partnerIds: string[] = [];
  const categoryKeys: string[] = [];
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
    const secret = `[test]${stamp}`;
    const lockedBill = await makePdf("locked bill", { pdfVersion: "1.6", userPassword: secret, ownerPassword: "owner" });
    const lockedFile = await service.storeInbox({ source: "UPLOAD", sourceRef: `[test]${stamp}:locked`, data: lockedBill, fileName: "[test] locked.pdf" });
    inboxIds.push(lockedFile.id);
    const seen: Buffer[] = [];
    const readLocked = () => service.processInbox(lockedFile.id, async (data) => { seen.push(data); return [bill("ร้านติดรหัส", 1288100)]; });
    await readLocked();
    const waiting = await prisma.accPayableInbox.findUniqueOrThrow({ where: { id: lockedFile.id } });
    check(waiting.status === "FAILED" && !!waiting.errorMessage?.startsWith(LOCKED_FILE) && seen.length === 0, "ไฟล์ติดรหัสรอให้ใส่รหัส ไม่ส่งไปให้ AI");
    const refused = await service.savePdfPassword(lockedFile.id, "wrong", "[test]").then(() => null, (e) => e);
    check(refused instanceof service.PayableError && (await prisma.accPayablePdfPassword.count({ where: { password: "wrong" } })) === 0, "รหัสผิดแจ้งพนักงานและไม่ถูกจำ");
    try {
      await service.savePdfPassword(lockedFile.id, secret, "[test]");
      const read = await readLocked();
      for (const p of read ?? []) payableIds.add(p.id);
      const after = await prisma.accPayableInbox.findUniqueOrThrow({ where: { id: lockedFile.id } });
      check(read?.length === 1 && (await readPdf(seen[0])).text === "locked bill" && !Buffer.from(after.data).includes("/Encrypt"), "ใส่รหัสครั้งเดียว AI อ่านได้ และกดดูไฟล์ไม่ต้องใส่รหัสอีก");
    } finally {
      await prisma.accPayablePdfPassword.deleteMany({ where: { password: secret } });
    }
    await service.processInbox(failing.id, async () => { throw new Error("AI ล่ม"); });
    check((await prisma.accPayableInbox.findUniqueOrThrow({ where: { id: failing.id } })).status === "FAILED", "AI ล่ม ไฟล์ยังอยู่และขึ้นสถานะไม่สำเร็จ");
    const retried = await service.processInbox(failing.id, async () => [bill("ร้านอ่านซ้ำ", 7000)]);
    retried?.forEach((c) => payableIds.add(c.id));
    check(retried?.length === 1, "กดอ่านใหม่แล้วสำเร็จ");

    // ไฟล์ใหญ่ 20 MB ส่งทีละส่วน
    const { createHash, createHmac, randomBytes } = await import("node:crypto");
    const pdf = Buffer.concat([Buffer.from("%PDF-1.7\n"), randomBytes(20 * 1024 * 1024 - 9)]);
    const part = (i: number) => pdf.subarray(i * 3 * 1024 * 1024, (i + 1) * 3 * 1024 * 1024);
    const bigRef = `[test]:${stamp}:big`;
    let whole: Buffer | null = null;
    for (const i of [0, 1, 1, 2, 3, 4, 5, 6]) whole = await service.collectFile(bigRef, i, 7, part(i));
    const bigFile = await service.storeInbox({ source: "EMAIL", sourceRef: bigRef, data: whole!, fileName: "[test].pdf" });
    inboxIds.push(bigFile.id);
    const saved = await prisma.accPayableInbox.findUniqueOrThrow({ where: { id: bigFile.id } });
    const hash = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
    check(hash(saved.data) === hash(pdf), "PDF 20 MB ส่งทีละส่วน (มีส่วนซ้ำ) ประกอบกลับได้เหมือนต้นฉบับทุกไบต์");
    await service.dropFileParts(bigRef);
    check((await prisma.accPayableFilePart.count({ where: { ref: bigRef } })) === 0, "เก็บไฟล์เสร็จแล้วลบชิ้นส่วน");
    await rejects(service.collectFile(`${bigRef}:gap`, 6, 7, part(6)), "ไม่ครบ", "ส่วนที่ขาดหาย ไม่ถูกประกอบเป็นไฟล์เสีย");
    await service.dropFileParts(`${bigRef}:gap`);
    await rejects(service.storeInbox({ source: "EMAIL", sourceRef: "x", data: Buffer.concat([pdf, Buffer.from("x")]), fileName: "a.pdf" }), "20 MB", "PDF เกิน 20 MB ถูกปฏิเสธ");
    const waitingBefore = await service.countWaitingInbox();
    await service.recordRejectedFile({ sourceRef: `${bigRef}:huge`, fileName: "[test] huge.pdf", sender: "[test]", subject: "[test]", reason: "ไฟล์ใหญ่เกิน 20 MB" });
    const huge = await prisma.accPayableInbox.findUniqueOrThrow({ where: { sourceRef: `${bigRef}:huge` } });
    inboxIds.push(huge.id);
    check(huge.status === "FAILED" && huge.errorMessage?.includes("20 MB") && (await service.countWaitingInbox()) === waitingBefore, "ไฟล์ใหญ่เกินขึ้นในแท็บอ่านไม่สำเร็จ และระบบไม่วนอ่านซ้ำ");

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
    const changed = { payeeName: "[test] ร้านส่งซ้ำ", amountSatang: 91000, whtSatang: 0, purpose: "[test]", invoiceNo: "INV-7701", dueDate: null, bankName: null, bankAccountNo: null, payeeAddress: null, category: "branch.rent", items: [] };
    await rejects(service.editPayable(other.id, changed), "มีอยู่ในระบบแล้ว", "แก้เลขที่บิลให้ชนใบเดิมไม่ได้");
    await service.approvePayable(invoice.id, approver, false);
    await prisma.accPayable.update({ where: { id: other.id }, data: { invoiceNo: "INV-7701" } });
    await rejects(service.approvePayable(other.id, approver, false), "ทำซ้ำไม่ได้", "อนุมัติบิลเลขที่เดียวกันสองใบไม่ได้");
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
    const edit = { payeeName: "[test] บริษัท ห้างทดสอบ จำกัด", amountSatang: 2000000, whtSatang: 100000, purpose: "[test] ค่าเช่าสาขาบางนา", invoiceNo: null, dueDate: null, bankName: null, bankAccountNo: "111-1-11111-1", payeeAddress: address, category: "branch.utility", items: [] };
    await service.editPayable(rent.id, edit);
    partnerIds.push((await service.approvePayable(rent.id, approver, "vendor+purpose"))!);
    const [nextRent] = await ingest(bill("บจก. ห้างทดสอบ", 2100000, { payeeAddress: address, bankAccountNo: "222-2-22222-2" }));
    const nextRow = await get(nextRent.id);
    check(nextRow.purpose === "[test] ค่าเช่าสาขาบางนา", "บิลเดือนถัดไปรู้เองว่าเป็นค่าอะไรจากชื่อและที่อยู่");
    check(nextRow.warnings[0]?.includes("ไม่ตรงกับที่ตั้งไว้ในสมุดคู่ค้า"), "เลขบัญชีเปลี่ยนจากเดิม มีคำเตือน");
    await rejects(service.editPayable(nextRent.id, edit), "อยู่ในระบบแล้ว", "แก้ให้ชื่อและยอดชนรายการเดิมไม่ได้");
    await rejects(service.editPayable(rent.id, edit), "รออนุมัติ", "แก้ยอดหลังอนุมัติไม่ได้");
    const [rejected] = await ingest(bill("ร้านไม่จ่าย", 9900));
    await service.rejectPayable(rejected.id, "[test]");
    check((await ingest(bill("ร้านไม่จ่าย", 9900)))[0].duplicate, "บิลที่ปฏิเสธไปแล้วส่งมาอีก ไม่หลุดกลับมารออนุมัติ");

    // หมวด
    const [blank] = await ingest(bill("ร้านไม่มีหมวด", 4100, { category: null }));
    await rejects(service.approvePayable(blank.id, approver), "เลือกหมวด", "ไม่เลือกหมวด อนุมัติไม่ได้");
    await rejects(service.setCategory(blank.id, "มั่ว"), "ไม่พบหมวด", "หมวดที่ไม่มีจริงบันทึกไม่ได้");
    await service.setCategory(blank.id, "branch.repair");
    await service.approvePayable(blank.id, approver);
    await service.setCategory(blank.id, "branch.supplies");
    check((await get(blank.id)).category === "branch.supplies", "แก้หมวดหลังอนุมัติได้ ไม่กระทบยอด");

    // สมุดคู่ค้า
    const partner = async (data: { name: string; taxId?: string; branchTag?: string; address?: string; type?: "DEBTOR" }) => {
      const { id } = await prisma.accPartner.create({ data: { type: "CREDITOR", ...data }, select: { id: true } });
      partnerIds.push(id);
      return id;
    };
    const billing = { nickname: null, bankName: null, bankAccountNo: null, payCategory: null, payPurpose: null, storeIds: [] };
    const shop = await partner({ name: "บริษัท [test] ชื่อจริงยาวมาก จำกัด" });
    const [early1] = await ingest(bill("ร้านชื่อเล่น", 8100, { category: null }));
    await service.savePartnerBilling(shop, { ...billing, nickname: "[test] ร้านชื่อเล่น", bankName: "กสิกรไทย", bankAccountNo: "555-5-55555-5", payCategory: "marketing.kol" });
    check((await get(early1.id)).category === "marketing.kol", "ตั้งหมวดให้คู่ค้าแล้ว บิลที่รอตรวจอยู่ได้หมวดทันที");
    await rejects(service.savePartnerBilling(shop, { ...billing, storeIds: ["ไม่มีจริง"] }), "ไม่พบสาขา", "ผูกคู่ค้ากับสาขาที่ไม่มีจริงไม่ได้");
    const [byCompany] = await ingest({ ...bill("x", 8200), payeeName: "บจก. [test] ชื่อจริงยาวมาก", category: "hq.software" });
    const known = await get(byCompany.id);
    check(known.category === "marketing.kol" && known.bankAccountNo === "555-5-55555-5" && known.bankName === "กสิกรไทย", "บิลที่ใช้ชื่อบริษัท ได้หมวดและเลขบัญชีจากสมุดคู่ค้า");
    check((await ingest(bill("ร้านชื่อเล่น", 8200)))[0].duplicate, "บิลเดิมที่พิมพ์คนละชื่อ (ชื่อร้าน/ชื่อบริษัท) ยังถูกจับซ้ำ");
    const [swapped] = await ingest(bill("ร้านชื่อเล่น", 8300, { bankAccountNo: "999-9-99999-9" }));
    const swappedRow = await get(swapped.id);
    check(swappedRow.bankAccountNo === "999-9-99999-9" && swappedRow.warnings[0]?.includes("สมุดคู่ค้า"), "เลขบัญชีในบิลไม่ตรงสมุดคู่ค้า เตือนโดยไม่แก้เลขเงียบๆ");
    const [learn] = await ingest(bill("ร้านจำไว้", 8400, { bankAccountNo: "444-4-44444-4", bankName: "กรุงไทย" }));
    partnerIds.push((await service.approvePayable(learn.id, approver, "vendor"))!);
    const [learned] = await ingest(bill("ร้านจำไว้", 8500, { category: null }));
    const learnedRow = await get(learned.id);
    check(learnedRow.category === "cogs.ingredient" && learnedRow.bankAccountNo === "444-4-44444-4" && learnedRow.purpose === "[test] ค่าร้านจำไว้", "กดจำคู่ค้าตอนอนุมัติ บิลหน้าได้หมวดและเลขบัญชี แต่ข้อความยังมาจากบิลจริง");

    // กลุ่ม LINE: จำลองทั้ง LINE และ Claude แล้วยิงผ่าน webhook จริง
    const { POST: lineWebhook } = await import("../src/app/api/external/payables/line/route");
    const lineEnv = { PAYABLE_LINE_CHANNEL_SECRET: "[test]", PAYABLE_LINE_ACCESS_TOKEN: "[test]", PAYABLE_LINE_TEAM_ID: "", PAYABLE_LINE_PURCHASING_ID: "", PAYABLE_LINE_OWNER_ID: "", ANTHROPIC_API_KEY: "[test]" };
    const before = { fetch: globalThis.fetch, env: Object.keys(lineEnv).map((name) => [name, process.env[name]] as const) };
    const lineCalls: string[] = [];
    const replies: string[] = [];
    const prompts: string[] = [];
    let reading: (() => object) | null = null;
    const pushes: { to: string; text: string }[] = [];
    let brokenRoom = "";
    Object.assign(process.env, lineEnv);
    globalThis.fetch = (async (url: unknown, init: RequestInit) => {
      lineCalls.push(String(url));
      if (String(url).endsWith("/reply")) replies.push(JSON.parse(String(init.body)).messages[0].text);
      if (String(url).endsWith("/push")) {
        const { to, messages } = JSON.parse(String(init.body));
        if (to === brokenRoom) return new Response(null, { status: 500 });
        pushes.push({ to, text: messages[0].text });
      }
      if (String(url).includes("/content")) return new Response(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(String(url))]));
      if (!String(url).includes("anthropic")) return Response.json({});
      prompts.push(JSON.stringify(JSON.parse(String(init.body)).messages[0].content));
      const read = { payeeName: `[test] ร้านไลน์ ${stamp}`, amount: "93.00", purpose: "[test]", warnings: [], ...Object.fromEntries(["withholdingTax", "invoiceNo", "invoiceDate", "dueDate", "payeeTaxId", "payeeAddress", "bankName", "bankAccountNo", "category", "rentBranch", "rentMonth"].map((k) => [k, null])) };
      return Response.json({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(reading ? reading() : { bills: [read] }) }] });
    }) as typeof fetch;
    const lineSend = async (message: { id: string; type: string; text?: string }, userId?: string, groupId = "[test]-room") => {
      const body = JSON.stringify({ events: [{ type: "message", replyToken: "r", source: { type: "group", groupId, userId }, message }] });
      const signature = createHmac("sha256", lineEnv.PAYABLE_LINE_CHANNEL_SECRET).update(body).digest("base64");
      const { status } = await lineWebhook(new Request("https://test.invalid", { method: "POST", headers: { "x-line-signature": signature }, body }));
      const stored = await prisma.accPayableInbox.findMany({ where: { sourceRef: `line:${message.id}` }, include: { payables: true } });
      inboxIds.push(...stored.map((i) => i.id));
      return { status, bills: stored.flatMap((i) => i.payables) };
    };
    try {
      const closed = await lineSend({ id: `[test]-${stamp}-0`, type: "image" });
      check(closed.status === 200 && closed.bills.length === 0 && lineCalls.length === 0, "ยังไม่ใส่รหัสกลุ่มบิล บอทไม่ดึงรูป ไม่เรียก AI และไม่ตอบ");
      await lineSend({ id: `[test]-${stamp}-id`, type: "text", text: "!id" });
      check(replies.join() === "[test]-room", "พิมพ์ !id บอทตอบรหัสห้อง");
      Object.assign(process.env, { PAYABLE_LINE_TEAM_ID: "[test]-accounting", PAYABLE_LINE_PURCHASING_ID: "[test]-room" });
      replies.length = 0;
      const first = await lineSend({ id: `[test]-${stamp}-1`, type: "image" });
      check(first.bills.length === 1 && first.bills[0].status === "PENDING" && replies.join() === "", "รับบิลจากกลุ่มแบบเงียบ ไม่ตอบในกลุ่ม");
      const again = await lineSend({ id: `[test]-${stamp}-2`, type: "image" });
      check(again.bills[0]?.status === "DUPLICATE" && replies.join().split("สงสัยว่าซ้ำ").length === 2, "บิลที่สงสัยว่าซ้ำ บอทถึงจะทักในกลุ่ม");

      // ข้อความที่พิมพ์: อ่านเฉพาะของเจ้าของในกลุ่มบัญชี
      const lines = [["ค่าแบบ 2 ที่", "-28,500", "marketing.production"], ["ที่พัก 2 คืน", "35,881", null], ["(24/12) แอดเฟสบุค", "3000", "marketing.ads"]] as const;
      const order = `กรรมการสำรองจ่าย\n0001112223\nTTB\n[test] กรรมการ ${stamp}\n${lines.map(([d, a]) => `${d} ${a}`).join("\n")}\nรวม 67,381 บาท`;
      const sendText = (n: number, text: string, user?: string, room = "[test]-accounting") => lineSend({ id: `[test]-${stamp}-t${n}`, type: "text", text }, user, room);
      const adsKey = (await prisma.accPayableCategory.findFirstOrThrow({ where: { isActive: true, groupKey: "marketing" } })).key;
      let statedTotal = "67,381 บาท";
      reading = () => ({ payments: [{ payeeName: `[test] กรรมการ ${stamp}`, isAdvance: true, bankName: "TTB", bankAccountNo: "0001112223", dueDate: null, purpose: "", statedTotal, warnings: [], items: lines.map(([description, amount, category]) => ({ description, amount, category: category && adsKey })) }] });
      lineCalls.length = 0;
      await sendText(0, order, "[test]-owner");
      process.env.PAYABLE_LINE_OWNER_ID = "[test]-owner";
      const others = await sendText(1, order, "[test]-staff");
      await sendText(2, order);
      await sendText(3, order, "[test]-owner", "[test]-room");
      await sendText(4, "ขอบคุณครับ", "[test]-owner");
      check(others.status === 200 && lineCalls.length === 0 && (await prisma.accPayableInbox.count({ where: { sourceRef: { startsWith: `line:[test]-${stamp}-t` } } })) === 0, "ข้อความของคนอื่น กลุ่มอื่น ยังไม่ตั้งรหัสเจ้าของ หรือไม่มีตัวเลข ไม่ถูกเก็บและไม่ถูกส่งให้ AI");
      prompts.length = 0;
      const typed = (await sendText(5, order, "[test]-owner")).bills;
      const typedItems = await prisma.accPayableItem.findMany({ where: { payableId: typed[0]?.id }, orderBy: { seq: "asc" } });
      check(typed.length === 1 && typed[0].status === "PENDING" && typed[0].isAdvance && Number(typed[0].amount) === 67381 && typed[0].bankAccountNo === "0001112223" && typed[0].warnings.length === 0, "ข้อความกรรมการสำรองจ่าย ขึ้นเป็นรายการเดียวตามยอดรวม รอคนตรวจก่อน");
      check(typedItems.map((i) => `${i.description}=${Number(i.amount)}`).join() === "ค่าแบบ 2 ที่=28500,ที่พัก 2 คืน=35881,(24/12) แอดเฟสบุค=3000" && prompts[0].includes("แอดเฟสบุค") && !lineCalls.some((u) => u.includes("/content")), "รายการย่อยครบทุกบรรทัด ขีดหน้ายอดไม่ทำให้ติดลบ");
      const actor = { staffId: "[test]", staffName: "[test]" } as Parameters<typeof service.approvePayable>[1];
      check(await service.approvePayable(typed[0].id, actor).then(() => false, (e: Error) => e.message.includes("หมวด")), "รายการย่อยที่ยังไม่มีหมวด อนุมัติไม่ได้");
      statedTotal = "70,000";
      const off = (await sendText(6, `${order} `, "[test]-owner")).bills;
      check(Number(off[0]?.amount) === 67381 && off[0].status === "DUPLICATE" && off[0].warnings.some((w) => w.includes("70,000.00")), "ยอดรวมที่พิมพ์ไม่ตรง ใช้ยอดที่บวกได้และเตือน ส่งซ้ำขึ้นสงสัยซ้ำ");
      reading = null;

      // แจ้งเตือนต้องถึงถูกกลุ่ม
      const day = new Date("2091-03-05T00:00:00Z");
      const round = await prisma.accPayoutRound.create({ data: { plannedDate: day, status: "SUBMITTED", createdBy: "[test]" } });
      roundIds.push(round.id);
      await rounds.notifyRound(round.id);
      check(pushes.map((p) => p.to).join() === "[test]-accounting" && pushes[0].text.startsWith("ตั้งโอนแล้ว"), "แจ้งตั้งโอนเข้ากลุ่มบัญชีกลุ่มเดียว");
      const file = await prisma.accPayoutStatement.create({ data: { fileName: "[test]", mimeType: "text/csv", data: Buffer.from("x"), fileHash: `[test]-${stamp}-line`, createdBy: "[test]" } });
      statementIds.push(file.id);
      const waiting = await prisma.accPayable.count({ where: { status: "UNMATCHED" } });
      check(waiting === 0, "ฐานข้อมูลทดสอบไม่มียอดค้างอยู่ก่อน");
      pushes.length = 0;
      await statements.notifyStatement(file.id, 1, []);
      check(pushes.map((p) => p.to).join() === "[test]-accounting", "โอนครบ แจ้งแค่กลุ่มบัญชี");
      await prisma.accPayable.update({ where: { id: first.bills[0].id }, data: { status: "UNMATCHED" } });
      pushes.length = 0;
      await statements.notifyStatement(file.id, 0, []);
      check(pushes.map((p) => p.to).sort().join() === "[test]-accounting,[test]-room" && pushes.every((p) => p.text.includes(`[test] ร้านไลน์ ${stamp}`)), "โอนไม่ครบ แจ้งทั้งกลุ่มบัญชีและกลุ่มจัดซื้อ พร้อมชื่อรายการ");
      pushes.length = 0;
      brokenRoom = "[test]-accounting";
      const failed = await statements.notifyStatement(file.id, 0, []);
      check(pushes.map((p) => p.to).join() === "[test]-room" && failed?.startsWith("กลุ่มบัญชี:") && !failed.includes("กลุ่มจัดซื้อ"), "กลุ่มหนึ่งส่งไม่ได้ อีกกลุ่มยังได้รับ และบอกว่ากลุ่มไหนพลาด");
      await prisma.accPayable.update({ where: { id: first.bills[0].id }, data: { status: "PENDING" } });
    } finally {
      globalThis.fetch = before.fetch;
      for (const [name, value] of before.env) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }

    // หมวดที่พนักงานแก้เอง
    const label = `[test] หมวดใหม่ ${Date.now()}`;
    check((await service.loadCategories()).filter((c) => !c.key.startsWith("custom.")).length === 27, "หมวดเดิม 27 หมวดย้ายมาครบ");
    const added = await store.addCategory({ label, groupKey: "hq" });
    categoryKeys.push(added);
    await rejects(store.addCategory({ label: label.replace(/ /g, ""), groupKey: "cogs" }), "อยู่แล้ว", "เพิ่มหมวดชื่อซ้ำไม่ได้");
    await rejects(store.addCategory({ label: `${label} x`, groupKey: "ไม่มี" }), "เลือกกลุ่ม", "กลุ่มที่ไม่มีจริงใช้ไม่ได้");
    await store.editCategory(added, { label: `${label} แก้`, groupKey: "marketing" });
    const usedShop = await partner({ name: "[test] ร้านหมวดใหม่" });
    await service.savePartnerBilling(usedShop, { ...billing, payCategory: added });
    const [custom] = await ingest(bill("ร้านหมวดใหม่", 9100, { category: null }));
    check((await get(custom.id)).category === added && categoryLabel(await service.loadCategories(), added) === `${label} แก้`, "หมวดที่เพิ่มเองใช้กับบิลและคู่ค้าได้");
    check((await store.removeCategory(added)) === "retired" && (await service.loadCategories()).some((c) => c.key === added && !c.isActive), "ลบหมวดที่มีบิลใช้อยู่ เปลี่ยนเป็นเลิกใช้ ชื่อไม่หาย");
    const [afterRetire] = await ingest(bill("ร้านหมวดใหม่", 9200, { category: null }));
    check((await get(afterRetire.id)).category === null, "หมวดที่เลิกใช้แล้ว ไม่ถูกใส่ให้บิลใหม่");
    await store.restoreCategory(added);
    const spare = await store.addCategory({ label: `${label} ไม่ได้ใช้`, groupKey: "hq" });
    categoryKeys.push(spare);
    check((await store.removeCategory(spare)) === "deleted", "หมวดที่ไม่เคยใช้ ลบทิ้งได้เลย");
    await rejects(store.removeCategory("branch.rent"), "ลบไม่ได้", "หมวดค่าเช่าที่ใช้ตรวจกับ POS ลบไม่ได้");
    await rejects(store.editCategory("branch.rent", { label: "ค่าเช่า", groupKey: "hq" }), "ย้ายกลุ่มไม่ได้", "หมวดค่าเช่าย้ายกลุ่มไม่ได้");

    // ทะเบียนคู่ค้าเดียวกับบัญชี: ห้างเดียวหลายสาขาภาษี + เชื่อมสาขาเครดิตเทอม
    const TAX = "0999999999999";
    const mallHq = await partner({ name: "บริษัท [test] ซิตี้มอลทดสอบ กรุ๊ป จำกัด", taxId: TAX, branchTag: "สำนักงานใหญ่", address: "1 ถนนใหญ่ แขวงกลาง กรุงเทพ 10110" });
    const mall4 = await partner({ name: "บริษัท [test] ซิตี้มอลทดสอบ กรุ๊ป จำกัด", taxId: TAX, branchTag: "00004", address: "129 ถนนรัชดาภิเษก แขวงบุคคโล เขตธนบุรี 10600" });
    const debtor = await partner({ name: "บริษัท [test] ซิตี้มอลทดสอบ กรุ๊ป จำกัด", taxId: TAX, branchTag: "00004", type: "DEBTOR" });
    const mallStore = await prisma.branch.create({ data: { code: `test-mall-${Date.now()}`, name: "[test] ไม่มีชื่อในบิล", type: "CREDIT_TERM", creditTermConfig: { create: { mallLegalName: "บริษัท [test] ซิตีมอลทดสอบ กรุ๊ป สาขาที่ 00004" } } } });
    branchIds.push(mallStore.id);
    const all = await loadPartners();
    const links = linkMallStores(all, [{ id: mallStore.id, creditTermConfig: { mallLegalName: "บริษัท [test] ซิตีมอลทดสอบ กรุ๊ป สาขาที่ 00004" } }]);
    check(links.get(mall4)?.[0] === mallStore.id && !links.has(mallHq) && !links.has(debtor), "สาขาเครดิตเทอมเชื่อมกับคู่ค้าที่เลขสาขาตรง แม้สะกดวรรณยุกต์ต่างกัน");
    check(linkMallStores(all, [{ id: "x", creditTermConfig: { mallLegalName: "บริษัท [test] คนละห้าง สาขาที่ 00004" } }, { id: "y", creditTermConfig: null }]).size === 0, "คนละบริษัทเลขสาขาเดียวกัน ไม่เชื่อมมั่ว");
    await service.savePartnerBilling(mallHq, { ...billing, payCategory: "branch.rent" });
    const mallInvoice = { ...bill("x", 7700, { category: null, payeeTaxId: TAX, payeeAddress: "129 ถนนรัชดาภิเษก แขวงบุคคโล เขตธนบุรี 10600" }), payeeName: "THE [test] CITY GROUP" };
    const [byTax] = await ingest(mallInvoice);
    const byTaxRow = await get(byTax.id);
    check(byTaxRow.category === "branch.rent" && byTaxRow.payeeKey === normalizePayee("บริษัท [test] ซิตี้มอลทดสอบ กรุ๊ป จำกัด"), "ชื่อในบิลไม่ตรง แต่เลขผู้เสียภาษีตรง รู้ว่าเป็นคู่ค้ารายไหน");
    const mallRent = await rentOf(byTax.id);
    check(mallRent.branchId === mallStore.id && mallRent.guessed.includes("branch"), "บิลไม่บอกสาขา รู้จากที่อยู่คู่ค้าว่าเป็นสาขาเครดิตเทอมไหน");
    const partnersBefore = await prisma.accPartner.count();
    await service.approvePayable(byTax.id, approver, "vendor", "[test] ไม่มียอดขาย");
    check((await prisma.accPartner.count()) === partnersBefore, "จำคู่ค้าที่มีในทะเบียนแล้ว ไม่สร้างรายซ้ำ");

    // กรรมการสำรองจ่าย: หลายหมวด โอนยอดเดียว
    const parts = [{ description: "[test] น้ำมัน", category: "hq.travel", amountSatang: 120050 }, { description: "[test] กล่องเค้ก", category: "cogs.packaging", amountSatang: 30025 }];
    const director = bill("กรรมการ", 150075, { category: null });
    await rejects(service.createManualPayable({ ...director, amountSatang: 150074 }, approver.staffName, { isAdvance: true, items: parts }), "ไม่เท่ากับยอดบิล", "รายการย่อยรวมไม่เท่ายอดโอน บันทึกไม่ได้");
    await rejects(service.createManualPayable(director, approver.staffName, { isAdvance: true }), "อย่างน้อย 1 รายการ", "สำรองจ่ายต้องมีรายการข้างใน");
    const advance = await service.createManualPayable(director, approver.staffName, { isAdvance: true, items: parts });
    payableIds.add(advance.id);
    const items = await prisma.accPayableItem.findMany({ where: { payableId: advance.id }, orderBy: { seq: "asc" } });
    check(items.length === 2 && items.map((i) => i.category).join() === "hq.travel,cogs.packaging" && Number((await get(advance.id)).amount) === 1500.75, "สำรองจ่ายหลายหมวด เก็บแยกรายการ แต่ยอดโอนก้อนเดียว");
    const asEdit = { payeeName: director.payeeName, amountSatang: 150075, whtSatang: 0, purpose: "[test]", invoiceNo: null, dueDate: null, bankName: null, bankAccountNo: null, payeeAddress: null, category: null, items: parts };
    await rejects(service.editPayable(advance.id, { ...asEdit, amountSatang: 150000 }), "ไม่เท่ากับยอดบิล", "แก้ยอดโอนให้ไม่ตรงกับรายการย่อยไม่ได้");
    await service.editPayable(advance.id, { ...asEdit, items: [parts[1], parts[0]] });
    await service.approvePayable(advance.id, approver);
    const [moved] = await prisma.accPayableItem.findMany({ where: { payableId: advance.id }, orderBy: { seq: "asc" } });
    await service.setCategory(advance.id, "cogs.freight", moved.id);
    check((await prisma.accPayableItem.findUniqueOrThrow({ where: { id: moved.id } })).category === "cogs.freight", "แก้หมวดของรายการย่อยทีละรายการได้");
    await rejects(service.setCategory(advance.id, "cogs.freight"), "ไม่พบรายการ", "ใบที่แยกรายการแล้ว ตั้งหมวดทั้งใบทับไม่ได้");

    // ค่าเช่าเทียบ POS: หน้าร้าน 90,000 + delivery 10,000 → GP 20%/10% = 19,000 และ GP ใหม่ 25% ตั้งแต่ ก.พ.
    const mall = await prisma.branch.create({ data: { code: `T${stamp}`, name: `[test] Mall ${stamp}`, type: "CASH", rentConfig: { create: { rentType: "GP", gpPercentStorefront: 0.2, gpPercentDelivery: 0.1 } } } });
    branchIds.push(mall.id);
    const sale = (date: string, cashPos: number, transfer: number, grab: number, lineman: number) => ({ branchId: mall.id, date: new Date(`${date}T00:00:00Z`), cashPos, transfer, grab, lineman, shopee: 5000 });
    await prisma.dailySales.createMany({ data: [sale("2090-12-31", 777, 0, 0, 0), sale("2091-01-01", 30000.5, 20000, 4000, 0), sale("2091-01-31", 9999.5, 30000, 0, 6000), sale("2091-02-28", 100000, 0, 0, 0)] });
    await prisma.gpRateHistory.create({ data: { branchId: mall.id, effectiveYear: 2091, effectiveMonth: 2, gpPercentStorefront: 0.25, gpPercentDelivery: 0.1 } });
    const mallBill = (baht: number, over: Partial<ExtractedBill> = {}) => bill("ห้างค่าเช่า", baht * 100, { category: "branch.rent", rentBranch: mall.name, rentMonth: "2091-01", payeeAddress: "ชั้น G ห้องทดสอบ", ...over });

    const [good] = await ingest(mallBill(19000));
    const goodCheck = await rentOf(good.id);
    check(goodCheck.state === "match" && goodCheck.expectedSatang === 1900000 && goodCheck.guessed.length === 0, "บิลค่าเช่าเทียบกับยอดขายจริงของสาขาเฉพาะเดือนนั้น (ไม่รวม Shopee) ตรงทุกสตางค์");
    const waitingBills = await prisma.accPayable.count({ where: { status: "PENDING" } });
    check((await service.payableCounts()).pending === waitingBills, "ตัวเลขบิลรอตรวจนับค่าเช่ารวมอยู่ด้วย");
    await service.approvePayable(good.id, approver);
    check(Number((await get(good.id)).rentExpected) === 19000, "ค่าเช่าตรง อนุมัติได้เลย และเก็บยอดที่คำนวณไว้");
    const [again] = await ingest(mallBill(19001, { rentMonth: "2091-01" }));
    check((await rentOf(again.id)).hints.some((h) => h.includes("ระวังจ่ายซ้ำ")), "ค่าเช่าเดือนเดียวกันมาอีกใบโดยยอดต่างนิดเดียว ถูกเตือน");

    const [february] = await ingest(mallBill(27300, { rentMonth: "2091-02" }));
    const febCheck = await rentOf(february.id);
    check(febCheck.expectedSatang === 2500000 && febCheck.diffSatang === 230000, "ใช้ GP ที่ปรับใหม่ตามเดือนของบิล และบอกส่วนต่าง");
    await rejects(service.approvePayable(february.id, approver), "ไม่ตรงกับยอดที่คำนวณจาก POS", "ค่าเช่าไม่ตรง อนุมัติโดยไม่เขียนเหตุผลไม่ได้");
    const febEdit = { payeeName: "[test] ห้างค่าเช่า", amountSatang: 2730000, whtSatang: 0, purpose: "[test] ค่าเช่าและค่าไฟ", invoiceNo: null, dueDate: null, bankName: null, bankAccountNo: null, payeeAddress: "ชั้น G ห้องทดสอบ", category: null, items: [{ description: "[test] ค่าเช่า", category: "branch.rent", amountSatang: 2500000 }, { description: "[test] ค่าไฟ", category: "branch.utility", amountSatang: 230000 }] };
    await service.editPayable(february.id, febEdit);
    check((await rentOf(february.id)).state === "match", "แยกค่าไฟออกจากบิลแล้ว เทียบเฉพาะส่วนค่าเช่า");
    await service.approvePayable(february.id, approver);

    const [unknown] = await ingest(mallBill(5000, { rentBranch: null, rentMonth: null, invoiceDate: "2091-02-05" }));
    const learnedRent = await rentOf(unknown.id);
    check(learnedRent.branchId === mall.id && learnedRent.month === "2091-01" && learnedRent.guessed.join() === "branch,month", "บิลไม่บอกสาขา ใช้สาขาที่เคยอนุมัติจากผู้ออกบิลและที่อยู่เดียวกัน และบอกว่าเดา");
    const [stranger] = await ingest(mallBill(6000, { rentBranch: null, payeeAddress: "ที่อื่น" }));
    check((await rentOf(stranger.id)).state === "unknown", "ไม่รู้สาขา ขึ้นว่าเทียบไม่ได้ ไม่เดามั่ว");
    await service.setRentTarget(stranger.id, mall.id, "2091-03");
    check((await rentOf(stranger.id)).hints[0].includes("ไม่มียอดขาย"), "เดือนที่ไม่มียอดขาย ขึ้นว่าเทียบไม่ได้");
    await rejects(service.setRentTarget(stranger.id, "ไม่มีจริง", "2091-03"), "ไม่พบสาขา", "เลือกสาขาที่ไม่มีจริงไม่ได้");
    await rejects(service.approvePayable(stranger.id, approver), "ยังเทียบค่าเช่าไม่ได้", "ค่าเช่าเทียบไม่ได้ อนุมัติโดยไม่เขียนเหตุผลไม่ได้");
    check((await get(stranger.id)).status === "PENDING", "อนุมัติไม่ผ่านแล้วบิลยังรอตรวจอยู่");

    // ห้างที่เก็บสองบิล (ม.ค.: GP 19,000 / Minimum 12,000) และ Minimum ล่วงหน้าของเดือนที่ยังไม่มียอดขาย
    const twoBill = await prisma.branch.create({ data: { code: `U${stamp}`, name: `[test] Twobill ${stamp}`, type: "CASH", rentConfig: { create: { rentType: "GP", gpPercentStorefront: 0.2, minAmount: 12000 } } } });
    branchIds.push(twoBill.id);
    await prisma.dailySales.create({ data: { branchId: twoBill.id, date: new Date("2091-01-31T00:00:00Z"), cashPos: 95000 } });
    const [minimumBill, excessBill, advanceBill] = await ingest(mallBill(12000, { rentBranch: twoBill.name }), mallBill(7000, { rentBranch: twoBill.name }), mallBill(12001, { rentBranch: twoBill.name, rentMonth: "2091-06" }));
    check((await rentOf(minimumBill.id)).state === "under", "ยังไม่กดเลือก เทียบกับค่าเช่าทั้งเดือน");
    await service.setRentKind(minimumBill.id, "MINIMUM");
    await service.setRentKind(excessBill.id, "EXCESS");
    await service.approvePayable(minimumBill.id, approver);
    check((await get(minimumBill.id)).rentKind === "MINIMUM" && Number((await get(minimumBill.id)).rentExpected) === 12000, "กด Minimum แล้วอนุมัติได้ และจำว่าเป็นใบ Minimum");
    await service.approvePayable(excessBill.id, approver);
    check(Number((await get(excessBill.id)).rentExpected) === 7000, "ใบส่วนเกินอนุมัติได้หลังใบ Minimum");
    check((await rentOf(advanceBill.id)).state === "unknown", "เดือนที่ยังไม่มียอดขาย เทียบทั้งเดือนไม่ได้");
    await service.setRentKind(advanceBill.id, "MINIMUM");
    check((await rentOf(advanceBill.id)).state === "match", "ใบ Minimum เก็บล่วงหน้า เทียบได้โดยไม่ต้องรอยอดขาย");
    await service.setRentKind(stranger.id, "MINIMUM");
    check((await rentOf(stranger.id)).kind === "FULL" && (await rentOf(stranger.id)).kindBlocked!.includes("ยังไม่ได้ตั้ง Minimum"), "สาขาที่ไม่ได้ตั้ง Minimum เลือกไม่ได้ และบอกเหตุผล");
    await rejects(service.setRentKind(minimumBill.id, "FULL"), "เปลี่ยนสถานะไปแล้ว", "เปลี่ยนแบบหลังอนุมัติไม่ได้");

    // ค่าอื่นที่ห้างรวมมา + เหตุผลเมื่อยังไม่ตรง (ก.พ. ใหม่: GP 20% ของ 50,000 = 10,000 ไม่ถึง Minimum 12,000)
    await prisma.dailySales.create({ data: { branchId: twoBill.id, date: new Date("2091-02-28T00:00:00Z"), cashPos: 50000 } });
    const [mixed] = await ingest(mallBill(13500, { rentBranch: twoBill.name, rentMonth: "2091-02" }));
    const common = { description: "[test] ค่าส่วนกลาง", category: "branch.rent", amountSatang: 100000 };
    const power = { description: "[test] ค่าไฟ", category: "branch.utility", amountSatang: 50000 };
    await service.setRentExtras(mixed.id, [common]);
    check((await rentOf(mixed.id)).diffSatang === 50000, "ค่าส่วนกลางหมวดเดียวกับค่าเช่า ก็ไม่ถูกเอาไปเทียบ");
    await service.setRentExtras(mixed.id, [common, power]);
    const mixedRow = await prisma.accPayable.findUniqueOrThrow({ where: { id: mixed.id }, include: { items: true } });
    check((await rentOf(mixed.id)).state === "match" && mixedRow.items.length === 3 && mixedRow.items.reduce((sum, i) => sum + Number(i.amount), 0) === 13500, "ใส่ค่าอื่นครบแล้วตรง และรายการย่อยยังรวมเท่ายอดบิล");
    await rejects(service.setRentExtras(mixed.id, [{ ...power, amountSatang: 1350000 }]), "น้อยกว่ายอดบิล", "ค่าอื่นเท่ากับทั้งบิลไม่ได้");
    await service.setRentExtras(mixed.id, []);
    const plainRow = await prisma.accPayable.findUniqueOrThrow({ where: { id: mixed.id }, include: { items: true } });
    check(plainRow.category === "branch.rent" && plainRow.items.length === 0, "ลบค่าอื่นออกหมด กลับเป็นบิลค่าเช่าก้อนเดียว");
    await service.approvePayable(mixed.id, approver, false, "[test] เช็คกับห้างแล้ว");
    const noted = await get(mixed.id);
    check(noted.status === "APPROVED" && noted.rentNote === "[test] เช็คกับห้างแล้ว" && Number(noted.rentExpected) === 12000, "ยอดไม่ตรงแต่เขียนเหตุผล อนุมัติได้ และเก็บเหตุผลไว้");
    await rejects(service.setRentExtras(mixed.id, [power]), "เปลี่ยนไปแล้ว", "แก้ค่าอื่นหลังอนุมัติไม่ได้");

    // จ่ายแล้วนอกรอบ
    await service.markPaid(stranger.id, approver);
    const strangerPaid = await get(stranger.id);
    check(strangerPaid.status === "PAID" && strangerPaid.roundId === null && strangerPaid.approvedByName === approver.staffName && strangerPaid.statusNote!.includes("จ่ายแล้วนอกรอบ"), "ค่าเช่าที่จ่ายไปแล้วบันทึกว่าจ่ายได้ และรู้ว่าใครกด");
    await rejects(service.markPaid(stranger.id, approver), "เปลี่ยนสถานะไปแล้ว", "กดจ่ายแล้วซ้ำไม่ได้");
    await rejects(rounds.openRound("2091-01-05", [stranger.id], payer), "ถูกย้ายไปแล้ว", "บิลที่จ่ายแล้วดึงเข้ารอบตั้งโอนไม่ได้");
    const [cash] = await ingest(bill("ร้านจ่ายสด", 45600, { invoiceNo: "INV-8801" }));
    await service.markPaid(cash.id, approver);
    const [cashAgain] = await ingest(bill("ร้านจ่ายสด", 45700, { invoiceNo: "INV-8801" }));
    check(cashAgain.duplicate, "บิลเลขที่เดิมที่จ่ายแล้วส่งมาอีก ถูกจับว่าซ้ำ");
    await service.restorePayable(cash.id);
    const undone = await get(cash.id);
    check(undone.status === "PENDING" && undone.approvedByName === null && undone.statusNote === null, "กดจ่ายแล้วผิดใบ ย้อนกลับมารอตรวจได้");
    const [noCategory] = await ingest(bill("ร้านไม่รู้หมวด", 1234, { category: null }));
    await rejects(service.markPaid(noCategory.id, approver), "เลือกหมวด", "ไม่มีหมวด กดจ่ายแล้วไม่ได้");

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
    // ค่าเช่า ยอดขาย และประวัติ GP ของสาขาทดสอบถูกลบตามสาขา (onDelete: Cascade)
    await prisma.branch.deleteMany({ where: { id: { in: branchIds } } });
    await prisma.accPayoutRound.deleteMany({ where: { id: { in: roundIds } } });
    await prisma.accPayoutStatement.deleteMany({ where: { id: { in: statementIds } } });
    await prisma.accPayableInbox.deleteMany({ where: { id: { in: inboxIds } } });
    await prisma.accPartner.deleteMany({ where: { id: { in: partnerIds } } });
    await prisma.accPayableCategory.deleteMany({ where: { key: { in: categoryKeys } } });
    await prisma.$disconnect();
  }
}

pure();
gmailScript();
claudeWorkspace().then(lockedPdf).then(googleIdentity).then(database).then(
  () => console.log("✅ verify-payables ผ่านทั้งหมด"),
  (error) => { console.error(error); process.exitCode = 1; }
);
