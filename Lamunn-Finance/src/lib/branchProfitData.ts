import { prisma } from "@lamunn/db-finance";
import { getAllSettings } from "@/lib/settings";
import { applyGpRateHistories, type GpRate } from "@/lib/gpRateHistory";
import {
  computeBranchProfit,
  readBranchProfitAssumptions,
  type BranchMonthSales,
  type BranchProfitAssumptions,
  type BranchProfitResult,
  splitOverheadByOpenDays,
} from "@/lib/branchProfitCalc";
import { effectiveCategoryValue, effectiveOverheadTotal, loadAutoOverheadYear, type AutoOverheadMonth } from "@/lib/overheadAuto";

export interface BranchProfitRow extends BranchProfitResult {
  branchId: string;
  branchName: string;
  isActive: boolean;
  daysWithSales: number;
  hasRentConfig: boolean;
}

/** สาขา "Factory" คือครัวกลาง ไม่ใช่หน้าร้าน — เจ้าของสั่งให้ไม่นับเป็นสาขาขาดทุน และไม่รับส่วนแบ่งค่า Operate
 * ส่วนกลาง (ตัวครัวกลางเองคือต้นทุนส่วนกลาง) แยกไปแสดงกรอบของตัวเองแทน เทียบชื่อเพราะไม่มีฟิลด์ประเภทนี้ใน DB */
export function isCentralKitchen(branchName: string): boolean {
  return branchName.trim().toLowerCase() === "factory";
}

export interface BranchProfitMonth {
  year: number;
  month: number; // 1-12
  rows: BranchProfitRow[]; // เฉพาะสาขาที่มียอดขายในเดือนนั้น (ไม่รวมครัวกลาง) เรียงกำไรมาก → น้อย
  /** ครัวกลาง (Factory) ถ้าเดือนนั้นมียอดขาย — ไม่อยู่ใน rows จึงไม่ถูกนับในสรุปกำไร/ขาดทุน */
  centralKitchen: BranchProfitRow | null;
  overheadTotal: number;
  /** ค่าเฉลี่ยต่อสาขา (แสดงผลเท่านั้น) — ยอดจริงแต่ละสาขาคิดรายวันตามวันที่เปิด ดู row.overhead */
  overheadShare: number;
  /** ค่าตั้งต้นของหมวดหลัก (ค่าคงที่ + เงินเดือนจาก HRM) — หน้าจอใช้แสดงสี/ปุ่มรีเซ็ต */
  overheadAuto: AutoOverheadMonth;
}

export interface BranchProfitYear {
  assumptions: BranchProfitAssumptions;
  months: BranchProfitMonth[];
}

/** คำนวณกำไร/ขาดทุนรายสาขาย้อนหลังทั้งปี (ถึงเดือน lastMonth) จากยอดขายรายวันที่มีอยู่แล้ว — ไม่ต้องกรอกอะไรเพิ่ม
 * นอกจากค่า Operate ส่วนกลาง ดึงยอดขายทั้งปีในคิวรีเดียวแล้วแบ่งเดือนในหน่วยความจำ แทนการยิง 12 รอบ */
// opts.settings: สคริปต์ verify ส่งค่าตั้งค่ามาเอง เพราะ getAllSettings() ใช้แคชของ Next ซึ่งไม่มีนอกเซิร์ฟเวอร์
export async function loadBranchProfitYear(year: number, lastMonth: number, opts: { settings?: Record<string, string> } = {}): Promise<BranchProfitYear> {
  const start = new Date(Date.UTC(year, 0, 1));
  const end = new Date(Date.UTC(year, lastMonth, 0));

  const [settings, branches, salesRows, gpHistories, overheadItems, autoByMonth] = await Promise.all([
    opts.settings ?? getAllSettings(),
    // ไม่กรอง isActive — สาขาที่ปิดไปแล้วยังต้องเห็นกำไร/ขาดทุนของเดือนที่เคยเปิดอยู่
    prisma.branch.findMany({ orderBy: { sortOrder: "asc" }, include: { rentConfig: true } }),
    prisma.dailySales.findMany({
      where: { date: { gte: start, lte: end } },
      select: { branchId: true, date: true, cashPos: true, transfer: true, cashTransferCombined: true, grab: true, lineman: true, shopee: true },
    }),
    prisma.gpRateHistory.findMany({
      where: { OR: [{ effectiveYear: { lt: year } }, { effectiveYear: year, effectiveMonth: { lte: lastMonth } }] },
      orderBy: [{ effectiveYear: "asc" }, { effectiveMonth: "asc" }],
    }),
    prisma.branchOverheadItem.findMany({ where: { year, month: { lte: lastMonth } }, select: { month: true, name: true, amount: true } }),
    loadAutoOverheadYear(year, lastMonth),
  ]);

  const assumptions = readBranchProfitAssumptions(settings);
  const branchById = new Map(branches.map((b) => [b.id, b]));
  const baseRates = new Map<string, GpRate>(
    branches.filter((b) => b.rentConfig).map((b) => [b.id, { gpPercentStorefront: b.rentConfig!.gpPercentStorefront, gpPercentDelivery: b.rentConfig!.gpPercentDelivery }])
  );

  // รวมยอดต่อ (เดือน, สาขา) และนับวันที่มียอดจริง (ยอดรวมวันนั้น > 0)
  const salesByMonth = new Map<number, Map<string, BranchMonthSales>>();
  // วันที่ (1-31) ที่แต่ละสาขามียอดจริง ใช้หารค่า Operate ส่วนกลางรายวัน
  const openDaysByMonth = new Map<number, Map<string, Set<number>>>();
  for (const r of salesRows) {
    const branch = branchById.get(r.branchId);
    if (!branch) continue;
    const m = r.date.getUTCMonth() + 1;
    const storefront = branch.type === "CASH" ? (r.cashPos ?? 0) + (r.transfer ?? 0) : r.cashTransferCombined ?? 0;
    const dayTotal = storefront + r.grab + r.lineman + r.shopee;
    let byBranch = salesByMonth.get(m);
    if (!byBranch) salesByMonth.set(m, (byBranch = new Map()));
    const acc = byBranch.get(r.branchId) ?? { storefront: 0, grab: 0, lineman: 0, shopee: 0, daysWithSales: 0 };
    acc.storefront += storefront;
    acc.grab += r.grab;
    acc.lineman += r.lineman;
    acc.shopee += r.shopee;
    if (dayTotal > 0) {
      acc.daysWithSales += 1;
      let od = openDaysByMonth.get(m);
      if (!od) openDaysByMonth.set(m, (od = new Map()));
      const set = od.get(r.branchId) ?? new Set<number>();
      set.add(r.date.getUTCDate());
      od.set(r.branchId, set);
    }
    byBranch.set(r.branchId, acc);
  }

  const overheadRowsByMonth = new Map<number, { name: string; amount: number }[]>();
  for (const o of overheadItems) {
    const list = overheadRowsByMonth.get(o.month) ?? [];
    list.push(o);
    overheadRowsByMonth.set(o.month, list);
  }

  const months: BranchProfitMonth[] = [];
  for (let month = 1; month <= lastMonth; month++) {
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const rates = applyGpRateHistories(
      baseRates,
      gpHistories.filter((h) => h.effectiveYear < year || h.effectiveMonth <= month)
    );
    const allOpen = [...(salesByMonth.get(month) ?? new Map<string, BranchMonthSales>()).entries()].filter(
      ([, s]) => s.storefront + s.grab + s.lineman + s.shopee > 0
    );
    const open = allOpen.filter(([id]) => !isCentralKitchen(branchById.get(id)!.name));
    const kitchen = allOpen.find(([id]) => isCentralKitchen(branchById.get(id)!.name)) ?? null;
    const overheadAuto = autoByMonth.get(month)!;
    // แถวที่กรอก/แก้เองทับค่าตั้งต้นของหมวดนั้น — หมวดที่ไม่ได้แก้ใช้ค่าคงที่/ยอดจาก HRM
    const overheadTotal = effectiveOverheadTotal(overheadRowsByMonth.get(month) ?? [], overheadAuto);
    // หารรายวันตามจำนวนสาขาที่เปิดวันนั้น (เจ้าของกำหนด) — ไม่ถ่วงตามยอดขาย
    const openDays = openDaysByMonth.get(month) ?? new Map<string, Set<number>>();
    const shareByBranch = splitOverheadByOpenDays(
      overheadTotal,
      new Map(open.map(([id]) => [id, openDays.get(id) ?? new Set<number>()]))
    );
    const overheadShare = open.length > 0 ? overheadTotal / open.length : 0;

    const toRow = ([branchId, sales]: [string, BranchMonthSales], overhead: number): BranchProfitRow => {
      const b = branchById.get(branchId)!;
      const rentConfig = b.rentConfig ? { ...b.rentConfig, ...rates.get(b.id)! } : null;
      const result = computeBranchProfit({ sales, rentConfig, daysInMonth, overheadShare: overhead }, assumptions);
      return { ...result, branchId, branchName: b.name, isActive: b.isActive, daysWithSales: sales.daysWithSales, hasRentConfig: !!b.rentConfig };
    };
    const rows: BranchProfitRow[] = open.map((o) => toRow(o, shareByBranch.get(o[0]) ?? 0));
    rows.sort((x, y) => y.profit - x.profit);
    // ครัวกลางไม่มีพนักงานหน้าร้าน (17,000/สาขา) และไม่มีค่าขนส่ง — ค่าคนของครัวกลางคือเงินเดือนพนักงานผลิต
    // + พนักงาน Office (ยอดเดียวกับในตาราง Operate ส่วนกลาง) กรอบนี้ไม่ถูกรวมในยอดสรุป ยอดสาขาจึงไม่ถูกนับซ้ำ
    let centralKitchen: BranchProfitRow | null = null;
    if (kitchen) {
      const base = toRow(kitchen, 0);
      const monthRows = overheadRowsByMonth.get(month) ?? [];
      const staff =
        effectiveCategoryValue(monthRows, overheadAuto, "พนักงานผลิต") + effectiveCategoryValue(monthRows, overheadAuto, "พนักงาน Office");
      centralKitchen = { ...base, staffCost: staff, profit: base.profit + base.staffCost - staff };
    }
    months.push({ year, month, rows, centralKitchen, overheadTotal, overheadShare, overheadAuto });
  }

  return { assumptions, months };
}
