import { fmtSatang } from "../money";
import { dayLabel, isIsoDate, shiftMonth } from "./logic";

export const RENT_CATEGORY = "branch.rent";
/** ห้างกับเราปัดสตางค์รายวันไม่เหมือนกัน ต่างไม่เกินบาทเดียวถือว่าตรง */
export const RENT_TOLERANCE_SATANG = 100;

/** บางห้างแยกเก็บสองบิล: Minimum ก่อน แล้วค่อยเก็บส่วนที่ GP เกิน Minimum */
export const RENT_KIND_LABEL = { FULL: "ค่าเช่าทั้งเดือน", MINIMUM: "Minimum", EXCESS: "ส่วนเกิน Minimum" } as const;
export type RentKind = keyof typeof RENT_KIND_LABEL;
export const isRentKind = (value: unknown): value is RentKind => typeof value === "string" && Object.hasOwn(RENT_KIND_LABEL, value);

/** ค่าเช่าของสาขาหนึ่งในเดือนหนึ่ง คำนวณด้วยสูตรเดียวกับหน้า "ค่าเช่า" */
export interface RentBasis {
  fixed: boolean;
  creditTerm: boolean;
  storefrontSatang: number;
  deliverySatang: number;
  /** ค่าเช่าเต็มเดือนหลังเทียบ Minimum แล้ว */
  rentSatang: number;
  /** ส่วนที่คิดจาก GP ล้วนๆ ซึ่งสาขา Credit Term โดนห้างหักไปแล้ว */
  gpSatang: number;
  minimumSatang: number;
  minimumApplied: boolean;
  minimumPaid: boolean;
  /** วันสุดท้ายของเดือนนั้นที่มียอดขายในระบบ */
  salesThrough: string;
}

export interface RentCheck {
  branchId: string | null;
  branchName: string | null;
  month: string;
  kind: RentKind;
  /** เหตุผลที่สาขานี้เลือก Minimum / ส่วนเกิน ไม่ได้ */
  kindBlocked: string | null;
  /** ช่องที่ระบบเดาให้ คนตรวจต้องดูอีกที */
  guessed: ("branch" | "month")[];
  state: "match" | "over" | "under" | "unknown";
  billSatang: number;
  expectedSatang: number | null;
  /** บิล ลบ ยอดที่คำนวณ */
  diffSatang: number | null;
  /** ที่มาของยอดที่คำนวณ */
  basis: { label: string; satang: number }[];
  hints: string[];
}

export const isRentBill = (bill: { category: string | null; isAdvance: boolean; items: { category: string }[] }) =>
  !bill.isAdvance && (bill.category === RENT_CATEGORY || bill.items.some((i) => i.category === RENT_CATEGORY));

/** รายการในบิลค่าเช่าที่ไม่ใช่ตัวค่าเช่า */
export const isRentExtra = (item: { category: string; rentExtra: boolean }) => item.rentExtra || item.category !== RENT_CATEGORY;

const near = (a: number, b: number) => Math.abs(a - b) <= RENT_TOLERANCE_SATANG;
const monthEnd = (month: string) => new Date(Date.parse(`${shiftMonth(month, 1)}-01T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

export function compareRent(billSatang: number, basis: RentBasis, othersSatang: number, month: string, kind: RentKind = "FULL", othersExcessSatang = 0): Pick<RentCheck, "state" | "expectedSatang" | "diffSatang" | "basis" | "hints"> {
  if (kind !== "FULL") return compareSplit(billSatang, basis, othersSatang, month, kind, othersExcessSatang);
  // สาขา Credit Term ห้างหัก GP ไปจากยอดขายแล้ว เหลือให้จ่ายเองแค่ส่วนที่ไม่ถึง Minimum
  const full = basis.creditTerm ? (basis.minimumApplied ? Math.max(0, basis.rentSatang - basis.gpSatang) : 0) : basis.rentSatang;
  const minimumPaid = basis.minimumPaid ? (basis.creditTerm ? full : basis.minimumSatang) : 0;
  // Minimum ที่ติ๊กว่าจ่ายแล้วอาจเป็นบิลใบเดียวกับที่อนุมัติในระบบนี้ ใช้ค่ามากกว่า ไม่หักซ้อนกัน
  const settled = Math.min(full, Math.max(othersSatang, minimumPaid));
  const expectedSatang = full - settled;
  const diffSatang = billSatang - expectedSatang;
  const state = Math.abs(diffSatang) <= RENT_TOLERANCE_SATANG ? "match" : diffSatang > 0 ? "over" : "under";

  const lines = basis.fixed
    ? [{ label: "ค่าเช่าคงที่ต่อเดือน", satang: basis.rentSatang }]
    : [
        { label: "ยอดขายหน้าร้าน", satang: basis.storefrontSatang },
        { label: "ยอดขาย Grab + LINE MAN", satang: basis.deliverySatang },
        { label: "ค่าเช่าจาก GP", satang: basis.gpSatang },
        ...(basis.minimumSatang > 0 ? [{ label: basis.minimumApplied ? "Minimum (ยอดขายไม่ถึง ใช้ค่านี้)" : "Minimum (ยอดขายถึงแล้ว)", satang: basis.minimumSatang }] : []),
      ];
  if (basis.creditTerm) lines.push({ label: "ห้างหักผ่าน Credit Term แล้ว", satang: -(basis.rentSatang - full) });
  if (settled > 0) lines.push({ label: "จ่ายหรืออนุมัติไปแล้ว", satang: -settled });

  const hints: string[] = [];
  if (othersSatang > 0) hints.push(`อนุมัติบิลค่าเช่าสาขานี้ของเดือนนี้ไปแล้ว ${fmtSatang(othersSatang)} บาท ระวังจ่ายซ้ำ`);
  if (state !== "match") {
    // ค่าเช่าที่ตั้งไว้ในระบบ (Minimum / คงที่) เป็นยอดรวม VAT แล้ว เจ้าของยืนยัน 2026-12-29
    if (basis.creditTerm && near(billSatang, basis.rentSatang)) hints.push("ยอดบิลเท่ากับค่าเช่าเต็มเดือน แต่สาขานี้ห้างหักผ่าน Credit Term ไปแล้ว");
    else if (basis.minimumSatang > 0 && near(billSatang, basis.minimumSatang)) hints.push("ยอดบิลเท่ากับ Minimum พอดี ถ้าห้างเก็บ Minimum ก่อนแล้วเก็บส่วนเกินอีกใบ ให้กด \"Minimum\"");
    else if (expectedSatang > 0 && near(billSatang * 1.07, expectedSatang)) hints.push("ต่างกันเท่า VAT 7% พอดี บิลนี้อาจเป็นยอดก่อน VAT");
    else if (expectedSatang > 0 && near(billSatang, expectedSatang * 1.07)) hints.push("ต่างกันเท่า VAT 7% พอดี ยอดในระบบรวม VAT แล้ว ห้างอาจบวก VAT ซ้ำ");
  }
  hints.push(...partialSales(basis, month));
  return { state, expectedSatang, diffSatang, basis: lines, hints };
}

const partialSales = (basis: RentBasis, month: string) =>
  !basis.fixed && basis.salesThrough < monthEnd(month) ? [`ยอดขายในระบบมีถึงวัน${dayLabel(basis.salesThrough)} ถ้าสาขายังเปิดอยู่ ยอดที่คำนวณจะต่ำกว่าจริง`] : [];

/** บิลที่แยกเก็บ: ใบ Minimum เทียบกับยอดที่ตั้งไว้ (ไม่ต้องรอยอดขาย) ใบส่วนเกินเทียบกับค่าเช่าทั้งเดือนลบ Minimum
 * บิลอื่นของเดือนเดียวกันที่ไม่ได้ระบุแบบ นับว่าจ่าย Minimum ก่อน แล้วที่เหลือเป็นส่วนเกิน */
function compareSplit(billSatang: number, basis: RentBasis, othersSatang: number, month: string, kind: "MINIMUM" | "EXCESS", othersExcessSatang: number): ReturnType<typeof compareRent> {
  const { minimumSatang } = basis;
  const isMinimum = kind === "MINIMUM";
  const full = isMinimum ? minimumSatang : Math.max(0, basis.rentSatang - minimumSatang);
  const paid = isMinimum ? Math.max(othersSatang - othersExcessSatang, basis.minimumPaid ? minimumSatang : 0) : Math.max(othersExcessSatang, othersSatang - minimumSatang);
  const settled = Math.min(full, Math.max(0, paid));
  const expectedSatang = full - settled;
  const diffSatang = billSatang - expectedSatang;
  const state = near(billSatang, expectedSatang) ? "match" : diffSatang > 0 ? "over" : "under";
  const lines = isMinimum
    ? [{ label: "Minimum ต่อเดือนที่ตั้งไว้", satang: minimumSatang }]
    : [
        { label: "ยอดขายหน้าร้าน", satang: basis.storefrontSatang },
        { label: "ยอดขาย Grab + LINE MAN", satang: basis.deliverySatang },
        { label: "ค่าเช่าทั้งเดือน", satang: basis.rentSatang },
        { label: "หัก Minimum (เก็บอีกบิล)", satang: -minimumSatang },
      ];
  if (settled > 0) lines.push({ label: "จ่ายหรืออนุมัติไปแล้ว", satang: -settled });
  const hints: string[] = [];
  if (settled > 0) hints.push(`${RENT_KIND_LABEL[kind]} ของเดือนนี้จ่ายหรืออนุมัติไปแล้ว ${fmtSatang(settled)} บาท ระวังจ่ายซ้ำ`);
  if (!isMinimum) {
    if (full === 0) hints.push("ยอดขายเดือนนี้ไม่ถึง Minimum จึงไม่ควรมีส่วนเกิน");
    hints.push(...partialSales(basis, month));
  }
  return { state, expectedSatang, diffSatang, basis: lines, hints };
}

const nameKey = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, "");

/** หาชื่อสาขาในข้อความ ถ้าเจอหลายสาขาที่ไม่ใช่ชื่อซ้อนกันถือว่าไม่รู้ ดีกว่าเทียบผิดสาขา */
export function findBranch<T extends { name: string }>(branches: T[], text: string | null | undefined): T | null {
  const haystack = nameKey(text ?? "");
  const hits = branches.filter((b) => nameKey(b.name).length >= 4 && haystack.includes(nameKey(b.name)));
  const longest = hits.sort((a, b) => nameKey(b.name).length - nameKey(a.name).length)[0];
  return longest && hits.every((b) => nameKey(longest.name).includes(nameKey(b.name))) ? longest : null;
}

export const isMonth = (value: unknown): value is string => typeof value === "string" && isIsoDate(`${value}-01`);
