import { formatAccountingDate } from "../dateFormat";
import { fmtSatang } from "../money";

/** ตรรกะล้วนของระบบตรวจสอบยอดโอน — ไม่แตะฐานข้อมูล/เน็ต เพื่อให้พิสูจน์ด้วยสคริปต์ได้ตรงๆ */

export const PAYABLE_STATUS_LABEL = {
  PENDING: "รอตรวจ",
  DUPLICATE: "สงสัยซ้ำ",
  APPROVED: "อนุมัติแล้ว รอตั้งโอน",
  IN_ROUND: "อยู่ในรอบตั้งโอน",
  SENT: "ตั้งโอนแล้ว รอ statement",
  PAID: "โอนสำเร็จ",
  UNMATCHED: "ไม่พบยอดโอน",
  REJECTED: "ไม่จ่าย",
} as const;
export type PayableStatus = keyof typeof PAYABLE_STATUS_LABEL;

/** วันตั้งโอนประจำสัปดาห์ (0 = อาทิตย์): บิล ศ-ส-อา-จ โอนวันจันทร์ / บิล อ-พ-พฤ โอนวันพฤหัส
 * เป็นแค่ค่าเริ่มต้นตอนเปิดรอบ ผู้ใช้เลือกวันอื่นได้ */
export const PAYOUT_WEEKDAYS = [1, 4];

export function todayTH(now = new Date()): string {
  return new Date(now.getTime() + 7 * 3600e3).toISOString().slice(0, 10);
}

export function nextPayoutDate(fromIso: string): string {
  const date = new Date(`${fromIso}T00:00:00Z`);
  for (let i = 0; i < 7 && !PAYOUT_WEEKDAYS.includes(date.getUTCDay()); i += 1) date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

export function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export const isPayoutDay = (iso: string) => nextPayoutDate(iso) === iso;

const DAY_NAMES = ["อาทิตย์", "จันทร์", "อังคาร", "พุธ", "พฤหัส", "ศุกร์", "เสาร์"];
const MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
export const dayName = (iso: string) => DAY_NAMES[new Date(`${iso}T00:00:00Z`).getUTCDay()];
/** "จันทร์ 28 ธ.ค." — คนจำรอบโอนเป็นชื่อวัน ไม่ใช่ตัวเลขวันที่ */
export const dayLabel = (iso: string) => `${dayName(iso)} ${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]}`;

/** เดือนรูปแบบ YYYY-MM */
export const monthLabel = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]} ${Number(month.slice(0, 4)) + 543}`;
export function shiftMonth(month: string, by: number): string {
  const [year, index] = month.split("-").map(Number);
  return new Date(Date.UTC(year, index - 1 + by, 1)).toISOString().slice(0, 7);
}

/** สองรอบโอนของสัปดาห์ที่มีวันนั้นอยู่ เริ่มวันศุกร์ เพราะบิลวันศุกร์เป็นใบแรกของรอบวันจันทร์ */
export function payoutWeek(iso: string): { payout: string; days: string[] }[] {
  const start = addDays(iso, -((new Date(`${iso}T00:00:00Z`).getUTCDay() + 2) % 7));
  const groups: { payout: string; days: string[] }[] = [];
  for (let i = 0; i < 7; i += 1) {
    const day = addDays(start, i);
    const payout = nextPayoutDate(day);
    const last = groups[groups.length - 1];
    if (last?.payout === payout) last.days.push(day);
    else groups.push({ payout, days: [day] });
  }
  return groups;
}

export interface BillTiming {
  /** รอบโอนที่บิลนี้จะได้จ่ายเร็วที่สุด */
  payout: string;
  level: "late" | "missed" | "ok";
  label: string | null;
}

/** บิลที่ยังไม่ได้โอนจะจ่ายทันไหม — เทียบวันครบกำหนดกับรอบที่จะได้โอนจริง ไม่ใช่กับวันนี้
 * เพราะบิลที่ครบกำหนดวันพุธ ถ้ารอถึงรอบวันพฤหัสก็สายไปแล้ว ต้องเตือนก่อน */
export function billTiming(input: { arrivedOn: string; dueDate: string | null; today: string }): BillTiming {
  const { arrivedOn, dueDate, today } = input;
  const payout = nextPayoutDate(today);
  if (dueDate && dueDate < today) return { payout, level: "late", label: "เลยกำหนดจ่ายแล้ว" };
  if (dueDate && dueDate < payout) return { payout, level: "late", label: `ครบกำหนดก่อนรอบโอนวัน${dayName(payout)}` };
  const own = nextPayoutDate(arrivedOn);
  if (own < today) return { payout, level: "missed", label: `ตกรอบวัน${dayLabel(own)}` };
  return { payout, level: "ok", label: null };
}

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

const isoToDay = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / 86400e3);

/** ข้อความจำนวนเงิน → สตางค์ โดยไม่ผ่าน float; คืน null เมื่ออ่านไม่ได้ เพื่อไม่ให้ยอดเพี้ยนกลายเป็น 0 เงียบๆ */
export function parseBaht(value: unknown): number | null {
  const text = String(value ?? "").replace(/[,\s฿]/g, "");
  const match = text.match(/^(\d{1,13})(?:\.(\d{1,2}))?$/);
  if (!match) return null;
  return Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
}

/** ตัดคำที่แต่ละบิลพิมพ์ไม่เหมือนกันออก เพื่อให้ "บจก. เอ" กับ "บริษัท เอ จำกัด" เป็นรายเดียวกัน */
export function normalizePayee(name: string): string {
  const base = name
    .normalize("NFC")
    .replace(/\u0E4D\u0E32/g, "\u0E33") // PDF บางไฟล์แยกสระอำเป็นสองตัว
    .toLowerCase();
  const key = base
    .replace(/\((มหาชน|สำนักงานใหญ่|head office|thailand|ประเทศไทย)\)/g, " ")
    .replace(/ห้างหุ้นส่วนจำกัด|ห้างหุ้นส่วนสามัญ|บริษัทจำกัด|บริษัท|จำกัด|มหาชน|สำนักงานใหญ่/g, " ")
    .replace(/บมจ\.?|บจก\.?|บจ\.|หจก\.?/g, " ")
    .replace(/\b(company|co|limited|ltd|public|pcl|part)\b\.?/g, " ")
    .trim()
    .replace(/^(นางสาว|น\.ส\.|นาย|นาง|คุณ|mrs?\.|ms\.|miss )\s*/, "")
    .replace(/[^\p{L}\p{M}\p{N}]/gu, "");
  return key || base.replace(/\s/g, "");
}

export function normalizeAddress(address: string | null | undefined): string {
  return (address ?? "").normalize("NFC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, "").slice(0, 300);
}

export const dedupeKeyOf = (payeeKey: string, amountSatang: number) => `${payeeKey}|${amountSatang}`;

/** เลขที่บิลที่ตัดขีด/ช่องว่างแล้ว ใช้จับบิลใบเดิมที่ยอดหรือชื่ออ่านออกมาไม่เหมือนเดิม
 * สั้นกว่า 3 ตัวไม่นับ เพราะเลขอย่าง "1" ซ้ำกันได้โดยไม่ใช่บิลเดียวกัน */
export function invoiceKeyOf(invoiceNo: string | null | undefined): string | null {
  const key = (invoiceNo ?? "").normalize("NFC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, "");
  return key.length >= 3 ? key : null;
}

/** ความคล้ายของข้อความแบบคู่ตัวอักษร (0-1) — ภาษาไทยไม่มีเว้นวรรค จึงเทียบเป็นคำไม่ได้ */
export function similarity(a: string, b: string): number {
  if (a.length < 2 || b.length < 2) return 0;
  if (a === b) return 1;
  const grams = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i += 1) grams.set(a.slice(i, i + 2), (grams.get(a.slice(i, i + 2)) ?? 0) + 1);
  let hit = 0;
  for (let i = 0; i < b.length - 1; i += 1) {
    const left = grams.get(b.slice(i, i + 2)) ?? 0;
    if (left > 0) {
      hit += 1;
      grams.set(b.slice(i, i + 2), left - 1);
    }
  }
  return (2 * hit) / (a.length + b.length - 2);
}

/** เลือก "ค่าอะไร" จากตารางชื่อ+ที่อยู่ ของเจ้าหนี้รายนั้น
 * มีหลายที่อยู่แต่บิลไม่ตรงกับที่ไหนชัดเจน → คืน null ให้คนกรอก ดีกว่าบอกเจ้าของผิดสาขา */
export function pickVendor<T extends { addressKey: string }>(rows: T[], address: string | null | undefined): T | null {
  const key = normalizeAddress(address);
  const scored = rows
    .filter((row) => row.addressKey && key)
    .map((row) => ({ row, score: similarity(row.addressKey, key) }))
    .sort((a, b) => b.score - a.score);
  if (scored[0] && scored[0].score >= 0.6 && scored[0].score - (scored[1]?.score ?? 0) >= 0.03) return scored[0].row;
  const general = rows.find((row) => !row.addressKey);
  if (general) return general;
  return rows.length === 1 && !key ? rows[0] : null;
}

export const accountDigits = (value: string | null | undefined) => (value ?? "").replace(/\D/g, "");

// ---------- จับคู่ statement ----------

export interface MatchItem {
  id: string;
  roundId: string;
  payeeKey: string;
  bankAccountNo: string | null;
  netSatang: number;
  plannedDate: string;
}
export interface MatchLine {
  id: string;
  date: string;
  satang: number;
  description: string;
  counterparty: string | null;
  accountHint: string | null;
}
export interface MatchResult {
  matches: { itemId: string; lineId: string; note: string | null }[];
  /** เหตุผลที่จับคู่ไม่ได้ เฉพาะรายการที่มีเบาะแส */
  hints: Record<string, string>;
}

/** ธนาคารตัดเงินช้ากว่าวันตั้งโอนได้หลายวัน (วันหยุดยาว) แต่ไม่ควรออกก่อนนานๆ */
const DAYS_BEFORE = 3;
const DAYS_AFTER = 14;

function inWindow(item: MatchItem, line: MatchLine): boolean {
  const diff = isoToDay(line.date) - isoToDay(item.plannedDate);
  return diff >= -DAYS_BEFORE && diff <= DAYS_AFTER;
}

/** หลักฐานว่าเงินบรรทัดนี้ไปถึงผู้รับรายนี้: บวก = ยืนยัน, 0 = ไม่รู้, ลบ = ขัดกัน */
function evidence(item: MatchItem, line: MatchLine): number {
  const hint = accountDigits(line.accountHint);
  const account = accountDigits(item.bankAccountNo);
  if (hint.length >= 4 && account.length >= 6) return account.includes(hint) ? 3 : -1;
  const target = normalizePayee(line.counterparty ?? "");
  const haystack = normalizePayee(`${line.counterparty ?? ""} ${line.description}`);
  if (item.payeeKey.length >= 4 && haystack.includes(item.payeeKey)) return 2;
  if (target.length >= 4 && item.payeeKey.includes(target)) return 2;
  const score = similarity(item.payeeKey, target);
  return score >= 0.6 ? 1 + score / 2 : 0;
}

/** จับคู่ด้วยยอดสตางค์ที่ต้องตรงเป๊ะก่อนเสมอ แล้วค่อยใช้ชื่อ/เลขบัญชีชี้ขาด
 * AI ทำหน้าที่อ่าน statement เท่านั้น ส่วนการตัดสินว่า "ตรง" ใช้โค้ดนี้ ผลจึงซ้ำได้และตรวจสอบได้ */
export function matchTransfers(items: MatchItem[], lines: MatchLine[]): MatchResult {
  const matches: MatchResult["matches"] = [];
  const hints: Record<string, string> = {};
  const freeItems = new Set(items.map((i) => i.id));
  const freeLines = new Set(lines.map((l) => l.id));
  const take = (item: MatchItem, line: MatchLine, note: string | null) => {
    matches.push({ itemId: item.id, lineId: line.id, note });
    freeItems.delete(item.id);
    freeLines.delete(line.id);
  };
  const gap = (item: MatchItem, line: MatchLine) => Math.abs(isoToDay(line.date) - isoToDay(item.plannedDate));

  const pairs = items.flatMap((item) =>
    lines
      .filter((line) => line.satang === item.netSatang && inWindow(item, line))
      .map((line) => ({ item, line, score: evidence(item, line), gap: gap(item, line) }))
  );

  for (const pair of pairs.filter((p) => p.score > 0).sort((a, b) => b.score - a.score || a.gap - b.gap)) {
    if (freeItems.has(pair.item.id) && freeLines.has(pair.line.id)) take(pair.item, pair.line, null);
  }

  // ยอดตรงแต่ statement ไม่บอกผู้รับ: รับได้เมื่อไม่มีรายการอื่นแย่งยอดเดียวกัน มิฉะนั้นจะเดาผิดราย
  const unknown = pairs.filter((p) => p.score === 0).sort((a, b) => a.gap - b.gap);
  for (const amount of new Set(unknown.map((p) => p.item.netSatang))) {
    const group = unknown.filter((p) => p.item.netSatang === amount && freeItems.has(p.item.id) && freeLines.has(p.line.id));
    const groupItems = new Set(group.map((p) => p.item.id));
    const groupLines = new Set(group.map((p) => p.line.id));
    const samePayee = new Set(group.map((p) => p.item.payeeKey)).size === 1;
    if (groupItems.size > groupLines.size && !samePayee) {
      for (const id of groupItems) hints[id] = `มีรายการยอดเท่ากัน ${groupItems.size} รายการ แต่เงินออกจริง ${groupLines.size} ครั้ง ระบุไม่ได้ว่ารายไหนไม่ได้โอน`;
      continue;
    }
    for (const { item, line } of group) {
      if (!freeItems.has(item.id) || !freeLines.has(line.id)) continue;
      const who = line.counterparty?.trim();
      take(item, line, who ? `ยอดตรง แต่ชื่อใน statement คือ "${who}"` : "ยอดตรง แต่ statement ไม่แสดงชื่อผู้รับ");
    }
  }

  // ธนาคารบางแบบตัดเงินทั้งรอบเป็นก้อนเดียว
  for (const roundId of new Set(items.map((i) => i.roundId))) {
    const rest = items.filter((i) => i.roundId === roundId && freeItems.has(i.id));
    if (rest.length < 2) continue;
    const total = rest.reduce((sum, i) => sum + i.netSatang, 0);
    const line = lines.find((l) => freeLines.has(l.id) && l.satang === total && rest.every((i) => inWindow(i, l)));
    if (!line) continue;
    for (const item of rest) {
      take(item, line, `ธนาคารตัดยอดรวมก้อนเดียว ${rest.length} รายการ`);
      delete hints[item.id];
    }
  }

  for (const pair of pairs) {
    if (pair.score < 0 && freeItems.has(pair.item.id) && freeLines.has(pair.line.id)) {
      hints[pair.item.id] = `พบเงินออกยอดเท่ากันวันที่ ${formatAccountingDate(pair.line.date)} แต่เลขบัญชีปลายทาง (${pair.line.accountHint}) ไม่ตรงกับบิล`;
    }
  }
  return { matches, hints };
}

// ---------- ข้อความ LINE ----------

export interface NoticeItem {
  payeeName: string;
  purpose: string;
  netSatang: number;
  note?: string | null;
  /** รายการย่อยของยอดที่รวมหลายอย่าง เช่น กรรมการสำรองจ่าย */
  details?: { text: string; satang: number }[];
}

const listItems = (items: NoticeItem[]) =>
  items.map((i, n) => `${n + 1}. ${i.purpose}\n   ${i.payeeName} — ${fmtSatang(i.netSatang)} บาท${i.note ? `\n   (${i.note})` : ""}${(i.details ?? []).map((d) => `\n   - ${d.text} ${fmtSatang(d.satang)}`).join("")}`);

export function roundNotice(plannedDate: string, items: NoticeItem[]): string {
  const total = items.reduce((sum, i) => sum + i.netSatang, 0);
  return [
    `ตั้งโอนแล้ว รอบวันที่ ${formatAccountingDate(plannedDate)}`,
    `${items.length} รายการ รวม ${fmtSatang(total)} บาท`,
    "",
    ...listItems(items),
  ].join("\n");
}

export function statementNotice(input: { fileName: string; paid: number; unmatched: NoticeItem[]; warnings: string[] }): string {
  const { paid, unmatched, warnings } = input;
  return [
    "ตรวจ statement กับยอดตั้งโอนแล้ว",
    `ตรงกัน ${paid} รายการ / ไม่พบยอดโอน ${unmatched.length} รายการ`,
    ...(warnings.length ? ["", ...warnings.map((w) => `ข้อควรระวัง: ${w}`)] : []),
    ...(unmatched.length
      ? ["", "ยังไม่เห็นว่าโอนออก:", ...listItems(unmatched), "", "รายการเหล่านี้ไม่ได้โอนเพราะอะไร? ค้างไว้ในหน้า \"กระทบยอดโอน\" ให้การเงินแก้ไขแล้ว"]
      : ["", "ทุกรายการที่ตั้งโอนไว้ออกครบ"]),
  ].join("\n");
}

/** ข้อความเช้าถึงทีมบัญชี คืน null เมื่อไม่มีอะไรต้องทำ จะได้ไม่ส่งจนคนเลิกอ่าน */
export function morningNotice(input: {
  today: string;
  toReview: number;
  late: number;
  rent?: { waiting: number; mismatched: number };
  duplicate: number;
  failed: number;
  toPay: { count: number; satang: number };
  waitingStatement: number;
}): string | null {
  const { today, toReview, late, rent, duplicate, failed, toPay, waitingStatement } = input;
  const lines: string[] = [];
  if (toReview) lines.push(`ตรวจบิล: รอตรวจ ${toReview} ใบ${late ? ` (เสี่ยงจ่ายไม่ทัน ${late} ใบ)` : ""}`);
  if (rent?.waiting) lines.push(`ตรวจค่าเช่า: รอตรวจ ${rent.waiting} ใบ${rent.mismatched ? ` (ไม่ตรงกับ POS ${rent.mismatched} ใบ)` : ""}`);
  if (duplicate) lines.push(`ตรวจบิล: สงสัยซ้ำ ${duplicate} ใบ`);
  if (failed) lines.push(`ตรวจบิล: อ่านไม่สำเร็จ ${failed} ไฟล์`);
  if (isPayoutDay(today) && toPay.count) lines.push(`วันนี้วันโอน: อนุมัติแล้ว ${toPay.count} ใบ รวม ${fmtSatang(toPay.satang)} บาท`);
  if (waitingStatement) lines.push(`เช็คยอด: รอ statement ${waitingStatement} รายการ`);
  return lines.length ? [`งานเช้าวัน${dayLabel(today)}`, ...lines].join("\n") : null;
}

/** LINE จำกัด 5,000 ตัวอักษรต่อข้อความ — ตัดที่บรรทัด ไม่ให้ยอดเงินขาดกลางตัวเลข */
export function splitForLine(text: string, max = 4500): string[] {
  const chunks: string[] = [];
  let current = "";
  for (const line of text.split("\n")) {
    const piece = line.slice(0, max);
    if (current && current.length + piece.length + 1 > max) {
      chunks.push(current);
      current = piece;
    } else current = current ? `${current}\n${piece}` : piece;
  }
  if (current) chunks.push(current);
  return chunks;
}

/** ขึ้นต้นข้อความของไฟล์ที่ยังไม่มีรหัสเปิด หน้าจอใช้ดูว่าต้องโชว์ช่องใส่รหัสไหม */
export const LOCKED_FILE = "ไฟล์นี้ติดรหัสผ่าน";
