import { PrismaClient } from "@lamunn/db-finance";
import { OVERHEAD_CATEGORIES, type OverheadCategory } from "@/lib/branchProfitCalc";

/** ค่าตั้งต้นของหมวดค่า Operate ส่วนกลาง — เจ้าของกำหนดให้ค่าไฟกับค่าขนส่งเป็นยอดคงที่ ส่วนเงินเดือน
 * พนักงานผลิต/Office ดึงจากระบบ HRM (lamunn-hrm) ทุกหมวดยังแก้ทับได้ในหน้าจอ (แก้แล้วเก็บเป็นแถวใน
 * branch_overhead_items) และกดรีเซ็ตกลับมาใช้ค่าตั้งต้นได้ (ลบแถวนั้นทิ้ง) — จึงไม่ต้องเพิ่มคอลัมน์ใน DB */
export const OVERHEAD_FIXED_DEFAULTS: Partial<Record<OverheadCategory, number>> = {
  "ค่าขนส่ง": 50000,
  "ค่าไฟครัวกลาง": 50000,
};

const HRM_CATEGORY = {
  factory: "พนักงานผลิต",
  office: "พนักงาน Office",
} as const satisfies Record<string, OverheadCategory>;

export type AutoSource = "default" | "hrm";

export interface AutoOverheadValue {
  /** null = ยังไม่มีข้อมูล (เงินเดือนยังไม่ครบ) — เว้นว่างไว้ ไม่นับเข้ายอดรวม */
  amount: number | null;
  source: AutoSource;
  /** ข้อความสั้นบอกที่มา/เหตุที่ยังว่าง ให้หน้าจอแสดง */
  hint: string;
}

export type AutoOverheadMonth = Record<OverheadCategory, AutoOverheadValue>;

const THAI_MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

/** เงินเดือนของเดือนหนึ่งปิดรอบครบประมาณวันที่ 5 ของเดือนถัดไป (งวด 16-สิ้นเดือนของโรงงานปิดต้นเดือนถัดไป)
 * ก่อนวันนั้นตัวเลขยังไม่ครบ เจ้าของสั่งให้เว้นว่างไว้ ไม่เอายอดครึ่งเดือนมาใส่ — เทียบด้วยเวลาไทย */
export function hrmReadyDate(year: number, month: number): Date {
  // 00:00 วันที่ 5 ของเดือนถัดไป เวลาไทย = 17:00 UTC ของวันที่ 4
  return new Date(Date.UTC(year, month, 5) - 7 * 3600 * 1000);
}

export interface HrmMonthPayroll {
  /** ยอดก่อนหักของงวดโรงงานที่ปิดแล้วในเดือนนั้น แยกงวด 1 (1-15) / งวด 2 (16-สิ้นเดือน) */
  factoryP1: number | null;
  factoryP2: number | null;
  office: number | null;
}

/** ตัดสินค่าตั้งต้นของทุกหมวดในเดือนหนึ่ง — แยกจากส่วนที่คิวรีเพื่อให้สคริปต์ verify ทดสอบได้โดยไม่ต้องต่อ HRM */
export function resolveAutoOverhead(year: number, month: number, hrm: HrmMonthPayroll | null, now: Date, hrmAvailable: boolean): AutoOverheadMonth {
  const nextLabel = `5 ${THAI_MONTHS[month % 12]}`;
  const ready = now.getTime() >= hrmReadyDate(year, month).getTime();
  const out = {} as AutoOverheadMonth;
  for (const cat of OVERHEAD_CATEGORIES) {
    const fixed = OVERHEAD_FIXED_DEFAULTS[cat];
    if (fixed !== undefined) {
      out[cat] = { amount: fixed, source: "default", hint: "ค่าตั้งต้น" };
      continue;
    }
    if (!hrmAvailable) {
      out[cat] = { amount: null, source: "hrm", hint: "เชื่อม HRM ไม่ได้" };
      continue;
    }
    if (!ready) {
      out[cat] = { amount: null, source: "hrm", hint: `รอ HRM หลัง ${nextLabel}` };
      continue;
    }
    if (cat === HRM_CATEGORY.factory) {
      // ต้องปิดครบทั้ง 2 งวด ไม่งั้นได้ยอดแค่ครึ่งเดือน — ปล่อยว่างดีกว่าใส่ตัวเลขผิด
      const complete = hrm?.factoryP1 != null && hrm?.factoryP2 != null;
      out[cat] = complete
        ? { amount: hrm!.factoryP1! + hrm!.factoryP2!, source: "hrm", hint: "จาก HRM" }
        : { amount: null, source: "hrm", hint: "HRM ยังปิดงวดโรงงานไม่ครบ" };
      continue;
    }
    if (cat === HRM_CATEGORY.office) {
      out[cat] =
        hrm?.office != null
          ? { amount: hrm.office, source: "hrm", hint: "จาก HRM" }
          : { amount: null, source: "hrm", hint: "HRM ยังไม่ปิดรอบ Office" };
      continue;
    }
    out[cat] = { amount: null, source: "default", hint: "" };
  }
  return out;
}

/** ยอดที่ใช้จริงของหมวดหนึ่ง: แก้เองถ้ามี ไม่งั้นค่าตั้งต้น (ยังไม่มีข้อมูล = 0) */
export function effectiveCategoryValue(rows: { name: string; amount: number }[], auto: AutoOverheadMonth, cat: OverheadCategory): number {
  const manual = rows.filter((r) => r.name === cat);
  return manual.length > 0 ? manual.reduce((a, r) => a + r.amount, 0) : auto[cat].amount ?? 0;
}

/** ยอดรวมค่า Operate ของเดือน: หมวดหลักใช้ยอดที่แก้เองถ้ามี ไม่มีใช้ค่าตั้งต้น + รายการอื่นทุกแถว */
export function effectiveOverheadTotal(rows: { name: string; amount: number }[], auto: AutoOverheadMonth): number {
  const manual = new Map<string, number>();
  let others = 0;
  for (const r of rows) {
    if ((OVERHEAD_CATEGORIES as readonly string[]).includes(r.name)) manual.set(r.name, (manual.get(r.name) ?? 0) + r.amount);
    else others += r.amount;
  }
  let total = others;
  for (const cat of OVERHEAD_CATEGORIES) total += manual.has(cat) ? manual.get(cat)! : auto[cat].amount ?? 0;
  return total;
}

// ---------- อ่านฐานข้อมูล HRM (อ่านอย่างเดียว) ----------
// HRM เป็นอีกโปรเจกต์ Supabase (schema employee_manage) ใช้ PrismaClient ตัวเดียวกับ Finance แต่ชี้ URL ของ HRM
// และใช้แค่ SELECT ดิบ — ไม่มีการเขียนอะไรกลับไป HRM เลย
const g = globalThis as unknown as { __hrmPrisma?: PrismaClient };
function hrmClient(): PrismaClient | null {
  const url = process.env.HRM_DATABASE_URL;
  if (!url) return null;
  if (!g.__hrmPrisma) g.__hrmPrisma = new PrismaClient({ datasourceUrl: url });
  return g.__hrmPrisma;
}

interface RunSumRow {
  pt: string;
  ps: string;
  gross: number;
}

/** ยอดก่อนหัก (เงินเดือน + OT + วันหยุด + ค่ารถ + เงินได้อื่น [+ ค่าคอม Tiktok ของ Office]) — ก่อนหักภาษี/ประกันสังคม/เงินเบิก
 * เพราะเป็นต้นทุนจริงของบริษัท (เจ้าของเลือก) นับเฉพาะงวดที่ HR กดปิดรอบแล้ว ตัวเลขจึงนิ่ง */
export async function loadHrmPayrollYear(year: number): Promise<{ available: boolean; byMonth: Map<number, HrmMonthPayroll> }> {
  const byMonth = new Map<number, HrmMonthPayroll>();
  const client = hrmClient();
  if (!client) return { available: false, byMonth };
  try {
    const rows = await client.$queryRawUnsafe<RunSumRow[]>(
      `SELECT r."periodType"::text AS pt, to_char(r."periodStart", 'YYYY-MM-DD') AS ps,
         (COALESCE((SELECT SUM(f."basePay" + f."otPay" + f."holidayPay" + f."transportPay" + f."otherIncomeAmount")
                    FROM employee_manage.factory_payroll_run_lines f WHERE f."payrollRunId" = r.id), 0)
        + COALESCE((SELECT SUM(o."basePay" + o."otPay" + o."holidayPay" + o."transportPay" + o."otherIncomeAmount" + o."tiktokCommission")
                    FROM employee_manage.office_payroll_run_lines o WHERE o."payrollRunId" = r.id), 0))::float8 AS gross
       FROM employee_manage.payroll_runs r
       WHERE r."periodType"::text IN ('FACTORY_PERIOD_1', 'FACTORY_PERIOD_2', 'OFFICE_MONTHLY')
         AND r."periodStart" >= $1::date AND r."periodStart" < $2::date`,
      `${year}-01-01`,
      `${year + 1}-01-01`
    );
    for (const r of rows) {
      const month = Number(r.ps.slice(5, 7));
      const m = byMonth.get(month) ?? { factoryP1: null, factoryP2: null, office: null };
      const gross = Math.round(Number(r.gross) * 100) / 100;
      if (r.pt === "FACTORY_PERIOD_1") m.factoryP1 = gross;
      else if (r.pt === "FACTORY_PERIOD_2") m.factoryP2 = gross;
      else if (r.pt === "OFFICE_MONTHLY") m.office = gross;
      byMonth.set(month, m);
    }
    return { available: true, byMonth };
  } catch (e) {
    // HRM ล่ม/รหัสผิด ไม่ควรทำให้หน้ากำไรขาดทุนพัง — เว้นช่องเงินเดือนว่างแล้วบอกที่หน้าจอ
    console.error("[overheadAuto] อ่าน HRM ไม่ได้", e);
    return { available: false, byMonth };
  }
}

/** ค่าตั้งต้นของทุกเดือนในปี (1..lastMonth) */
export async function loadAutoOverheadYear(year: number, lastMonth: number, now = new Date()): Promise<Map<number, AutoOverheadMonth>> {
  const hrm = await loadHrmPayrollYear(year);
  const out = new Map<number, AutoOverheadMonth>();
  for (let m = 1; m <= lastMonth; m++) out.set(m, resolveAutoOverhead(year, m, hrm.byMonth.get(m) ?? null, now, hrm.available));
  return out;
}
