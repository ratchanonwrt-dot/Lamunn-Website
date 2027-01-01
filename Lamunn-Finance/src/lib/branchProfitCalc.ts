import { computeRent, type RentConfigLike } from "./rentCalc";

/** สมมติฐานที่ใช้ประมาณกำไร/ขาดทุนรายสาขา — แก้ได้จากหน้าเว็บ (เก็บในตาราง settings) */
export interface BranchProfitAssumptions {
  grabGp: number; // ค่า GP ที่ Grab หัก (รวม VAT แล้ว)
  linemanGp: number;
  shopeeGp: number;
  setPrice: number; // ราคาขายต่อชุด — ใช้แปลงยอดขายเป็นจำนวนชุด
  setCost: number; // ต้นทุนวัตถุดิบต่อชุด
  staffCostMonthly: number; // ค่าพนักงานต่อสาขาต่อเดือน (เต็มเดือน)
  internetCostMonthly: number; // ค่าเน็ต+โทรศัพท์ต่อสาขาต่อเดือน (เต็มเดือน)
  vatRate: number;
}

export const BRANCH_PROFIT_SETTING_KEYS = {
  grabGp: "branchProfitGrabGp",
  linemanGp: "branchProfitLinemanGp",
  shopeeGp: "branchProfitShopeeGp",
  setPrice: "branchProfitSetPrice",
  setCost: "branchProfitSetCost",
  staffCostMonthly: "branchProfitStaffCost",
  internetCostMonthly: "branchProfitInternetCost",
} as const satisfies Record<Exclude<keyof BranchProfitAssumptions, "vatRate">, string>;

export const BRANCH_PROFIT_DEFAULTS: Omit<BranchProfitAssumptions, "vatRate"> = {
  grabGp: 0.24,
  linemanGp: 0.15,
  shopeeGp: 0.24,
  setPrice: 139,
  setCost: 38,
  staffCostMonthly: 17000,
  internetCostMonthly: 500,
};

/** อ่านสมมติฐานจากก้อน settings — ค่าที่ไม่เคยตั้ง/อ่านไม่ออกใช้ค่าเริ่มต้นที่เจ้าของกำหนดไว้ */
export function readBranchProfitAssumptions(settings: Record<string, string>): BranchProfitAssumptions {
  const pick = (k: keyof typeof BRANCH_PROFIT_SETTING_KEYS) => {
    const raw = settings[BRANCH_PROFIT_SETTING_KEYS[k]];
    const n = raw === undefined || raw === "" ? NaN : Number(raw);
    return Number.isFinite(n) ? n : BRANCH_PROFIT_DEFAULTS[k];
  };
  const vat = Number(settings.vatRate);
  return {
    grabGp: pick("grabGp"),
    linemanGp: pick("linemanGp"),
    shopeeGp: pick("shopeeGp"),
    setPrice: pick("setPrice"),
    setCost: pick("setCost"),
    staffCostMonthly: pick("staffCostMonthly"),
    internetCostMonthly: pick("internetCostMonthly"),
    vatRate: Number.isFinite(vat) ? vat : 0.07,
  };
}

export interface BranchMonthSales {
  storefront: number; // หน้าร้าน (เงินสด+โอน หรือยอดรวมของสาขา Credit Term)
  grab: number;
  lineman: number;
  shopee: number;
  daysWithSales: number;
}

export interface BranchProfitInput {
  sales: BranchMonthSales;
  rentConfig: RentConfigLike | null; // null = ไม่ได้ตั้งค่าเช่าไว้ → ค่าเช่า 0
  daysInMonth: number;
  overheadShare: number; // ค่า Operate ส่วนกลางที่หารมาให้สาขานี้
}

export interface BranchProfitResult {
  totalSales: number;
  /** ยอดขายแยกช่องทาง (รวมกัน = totalSales) — ให้หน้าอื่นรวมยอด/GP รายช่องทางจากชุดเดียวกันได้ */
  salesStorefront: number;
  salesGrab: number;
  salesLineman: number;
  salesShopee: number;
  rent: number;
  rentMinimumApplied: boolean;
  /** ค่าเช่าแยกตามช่องทาง (รวมกัน = rent): GP ห้างฝั่ง Delivery คิดจากยอด Grab/Lineman × GP Delivery ของห้าง
   * ส่วนที่เหลือ (GP หน้าร้าน + ส่วนเติมให้ถึง Minimum + ค่าเช่าคงที่) นับเป็นของหน้าร้าน */
  rentStorefront: number;
  rentGrab: number;
  rentLineman: number;
  deliveryGp: number;
  /** GP แพลตฟอร์มแยกช่องทาง (รวมกัน = deliveryGp) */
  grabGpAmount: number;
  linemanGpAmount: number;
  shopeeGpAmount: number;
  sets: number;
  materialCost: number;
  staffCost: number;
  internetCost: number;
  overhead: number;
  outputVat: number; // VAT ขายที่ต้องนำส่ง (หักออก)
  inputVat: number; // VAT ซื้อจากค่าเช่า+GP ที่ได้คืน (บวกกลับ)
  profit: number;
  margin: number | null; // กำไร / ยอดขาย
}

/** กำไร/ขาดทุนโดยประมาณของสาขาหนึ่งในเดือนหนึ่ง
 *
 * ยอดขายและค่าธรรมเนียมในระบบเป็นราคารวม VAT ทั้งหมด จึงถอด VAT ด้วย ×7/107 (ไม่ใช่ ×7%) —
 * VAT ขายต้องนำส่งเลยหักออก ส่วน VAT ที่ห้าง/แอปเรียกเก็บบนค่าเช่า+GP เครดิตคืนได้เลยบวกกลับ
 *
 * ค่าเช่าใช้สูตรเดียวกับหน้า "ค่าเช่า" (computeRent) ให้ตัวเลขตรงกัน: Delivery ที่คิดค่าเช่าห้างคือ Grab+Lineman
 * เท่านั้น — Shopee ขายผ่าน Shopee Mart ไม่ได้ผ่านหน้าร้านในห้าง
 *
 * สาขาที่มียอดไม่เต็มเดือน (เพิ่งเปิด/ปิดกลางเดือน/เดือนปัจจุบันที่ยังไม่จบ) คิดค่าเช่าคงที่และ Minimum ตามสัดส่วน
 * วันที่มียอดจริง เช่น มียอด 1 จาก 30 วัน → Minimum 40,000 เหลือ 1,333 — ไม่งั้นสาขาที่ขายวันเดียวขาดทุนเต็มค่าเช่าทั้งเดือน
 * ส่วน GP คิดจากยอดขายจริงอยู่แล้วจึงไม่ต้องหาร */
export function computeBranchProfit(input: BranchProfitInput, a: BranchProfitAssumptions): BranchProfitResult {
  const { sales } = input;
  const totalSales = sales.storefront + sales.grab + sales.lineman + sales.shopee;
  const dayRatio = input.daysInMonth > 0 ? Math.min(sales.daysWithSales, input.daysInMonth) / input.daysInMonth : 0;

  const proratedConfig = input.rentConfig
    ? {
        ...input.rentConfig,
        fixRateAmount: input.rentConfig.fixRateAmount == null ? null : input.rentConfig.fixRateAmount * dayRatio,
        minAmount: input.rentConfig.minAmount == null ? null : input.rentConfig.minAmount * dayRatio,
      }
    : null;
  const rentResult = proratedConfig ? computeRent(proratedConfig, sales.storefront, sales.grab + sales.lineman) : null;
  const rent = rentResult?.rentAmount ?? 0;

  const rentDelivery = Math.min(rentResult?.deliveryGpAmount ?? 0, rent);
  const mallDeliverySales = sales.grab + sales.lineman;
  const rentGrab = mallDeliverySales > 0 ? (rentDelivery * sales.grab) / mallDeliverySales : 0;
  const rentLineman = rentDelivery - rentGrab;

  const grabGpAmount = sales.grab * a.grabGp;
  const linemanGpAmount = sales.lineman * a.linemanGp;
  const shopeeGpAmount = sales.shopee * a.shopeeGp;
  const deliveryGp = grabGpAmount + linemanGpAmount + shopeeGpAmount;
  const sets = a.setPrice > 0 ? totalSales / a.setPrice : 0;
  const materialCost = sets * a.setCost;

  // สาขาที่เปิด/ปิดกลางเดือน คิดค่าพนักงานตามวันที่มียอดขายจริง ไม่ใช่เต็ม 17,000
  const staffCost = a.staffCostMonthly * dayRatio;
  const internetCost = a.internetCostMonthly * dayRatio;

  const vatFraction = a.vatRate / (1 + a.vatRate);
  const outputVat = totalSales * vatFraction;
  const inputVat = (rent + deliveryGp) * vatFraction;

  const profit = totalSales - rent - deliveryGp - materialCost - staffCost - internetCost - input.overheadShare - outputVat + inputVat;

  return {
    totalSales,
    salesStorefront: sales.storefront,
    salesGrab: sales.grab,
    salesLineman: sales.lineman,
    salesShopee: sales.shopee,
    rent,
    rentMinimumApplied: rentResult?.minimumApplied ?? false,
    rentStorefront: rent - rentDelivery,
    rentGrab,
    rentLineman,
    deliveryGp,
    grabGpAmount,
    linemanGpAmount,
    shopeeGpAmount,
    sets,
    materialCost,
    staffCost,
    internetCost,
    overhead: input.overheadShare,
    outputVat,
    inputVat,
    profit,
    margin: totalSales > 0 ? profit / totalSales : null,
  };
}

/** หมวดค่า Operate ส่วนกลางที่ต้องกรอกทุกเดือน — แสดงเป็นช่องตายตัวให้กรอกครบ ไม่ต้องพิมพ์ชื่อเอง
 * (เก็บในตาราง branch_overhead_items โดยใช้ชื่อหมวดเป็น name; รายการที่ชื่อไม่ตรงหมวดถือเป็น "อื่น ๆ") */
export const OVERHEAD_CATEGORIES = ["ค่าขนส่ง", "พนักงานผลิต", "พนักงาน Office", "ค่าไฟครัวกลาง"] as const;
export type OverheadCategory = (typeof OVERHEAD_CATEGORIES)[number];

/** หารค่า Operate ส่วนกลางรายวัน: แบ่งยอดทั้งเดือนเท่ากันทุกวันที่มีสาขาเปิดอย่างน้อย 1 สาขา แล้วแต่ละวันหาร
 * เท่ากันตามจำนวนสาขาที่เปิดวันนั้น (เช่น 1-15 เปิด 23 สาขา หาร 23 วันที่ 16 เปิดเพิ่มเป็น 24 ก็หาร 24)
 * สาขาที่เปิดไม่กี่วันจึงรับแค่ส่วนของวันที่เปิด — และผลรวมทุกสาขาเท่ากับยอดทั้งเดือนพอดีเสมอ
 * ตัวหารวันใช้ "วันที่มีสาขาเปิด" ไม่ใช่จำนวนวันในเดือน เพื่อให้เดือนที่ยังไม่จบ (หรือวันที่ปิดทุกสาขา) ยังกระจายยอดได้ครบ */
export function splitOverheadByOpenDays(total: number, openDaysByBranch: Map<string, Set<number>>): Map<string, number> {
  const openCountByDay = new Map<number, number>();
  for (const days of openDaysByBranch.values()) for (const d of days) openCountByDay.set(d, (openCountByDay.get(d) ?? 0) + 1);
  const out = new Map<string, number>();
  if (openCountByDay.size === 0) return out;
  const perDay = total / openCountByDay.size;
  for (const [branchId, days] of openDaysByBranch) {
    let share = 0;
    for (const d of days) share += perDay / openCountByDay.get(d)!;
    out.set(branchId, share);
  }
  return out;
}
