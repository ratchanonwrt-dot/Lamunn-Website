/** กลุ่มของหมวดค่าใช้จ่าย ส่วนตัวหมวดอยู่ในฐานข้อมูล พนักงานเพิ่ม/แก้ชื่อ/เลิกใช้ได้เอง
 * separate = ไม่ใช่ค่าใช้จ่ายรายเดือน (สินทรัพย์ ดอกเบี้ย/ภาษี เงินส่วนตัว) หน้าสรุปต้องไม่บวกรวม */
export const CATEGORY_GROUPS = [
  { key: "cogs", label: "ต้นทุนขาย (COGS)", separate: false },
  { key: "branch", label: "ค่าใช้จ่ายสาขา", separate: false },
  { key: "marketing", label: "การตลาด", separate: false },
  { key: "hq", label: "ส่วนกลาง (Admin / HQ)", separate: false },
  { key: "separate", label: "แยกต่างหาก ไม่ใช่ค่าใช้จ่ายรายเดือน", separate: true },
];

export interface Category {
  key: string;
  groupKey: string;
  label: string;
  isActive: boolean;
}

export const categoryLabel = (categories: Category[], key: string | null | undefined) => (key ? categories.find((c) => c.key === key)?.label ?? key : "ยังไม่เลือกหมวด");

/** ชื่อสั้นสำหรับป้าย ตัดตัวอย่างในวงเล็บออก */
export const categoryShort = (categories: Category[], key: string | null | undefined) => categoryLabel(categories, key).replace(/ \(.*$/, "");

/** รายการรหัสให้ AI เลือก — บอกกลุ่มด้วย เพราะชื่อที่พนักงานตั้งเองอาจสั้นจนกำกวม */
export const categoryGuide = (categories: Category[]) =>
  categories.filter((c) => c.isActive).map((c) => `${c.key} = ${c.label} [${CATEGORY_GROUPS.find((g) => g.key === c.groupKey)?.label}]`).join("\n");

// ---------- สรุปค่าใช้จ่าย ----------

export interface ExpenseEntry {
  id: string;
  category: string | null;
  satang: number;
  payeeName: string;
  description: string;
  date: string;
  /** เห็นเงินออกใน statement แล้ว */
  confirmed: boolean;
  isAdvance: boolean;
}
export interface CategoryTotal {
  key: string;
  label: string;
  satang: number;
  entries: ExpenseEntry[];
}
export interface GroupTotal {
  key: string;
  label: string;
  satang: number;
  categories: CategoryTotal[];
}

/** รวมยอดตามหมวด เฉพาะหมวดที่มีเงินออก เรียงมากไปน้อย — ยอดแยกต่างหากไม่อยู่ใน expenseSatang */
export function summarizeExpenses(entries: ExpenseEntry[], all: Category[]): { expenseSatang: number; unconfirmedSatang: number; groups: GroupTotal[]; separate: GroupTotal | null; uncategorized: ExpenseEntry[] } {
  const sum = (rows: { satang: number }[]) => rows.reduce((total, row) => total + row.satang, 0);
  const totals = CATEGORY_GROUPS.map((group) => {
    const categories = all
      .filter((c) => c.groupKey === group.key)
      .map(({ key, label }) => {
        const rows = entries.filter((e) => e.category === key).sort((a, b) => b.satang - a.satang);
        return { key, label, satang: sum(rows), entries: rows };
      })
      .filter((c) => c.entries.length > 0)
      .sort((a, b) => b.satang - a.satang);
    return { key: group.key, label: group.label, separate: group.separate, satang: sum(categories), categories };
  });
  const groups = totals.filter((g) => !g.separate);
  const separate = totals.find((g) => g.separate && g.categories.length > 0) ?? null;
  const monthly = new Set<string>(groups.flatMap((g) => g.categories.map((c) => c.key)));
  return {
    expenseSatang: sum(groups),
    unconfirmedSatang: sum(entries.filter((e) => !e.confirmed && e.category && monthly.has(e.category))),
    groups,
    separate,
    uncategorized: entries.filter((e) => !all.some((c) => c.key === e.category)),
  };
}
