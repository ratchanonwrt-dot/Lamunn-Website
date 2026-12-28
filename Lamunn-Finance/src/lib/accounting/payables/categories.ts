/** หมวดค่าใช้จ่ายของบริษัท — เก็บรหัส (key) ในฐานข้อมูล เปลี่ยนชื่อที่แสดงได้ แต่ห้ามเปลี่ยนหรือใช้รหัสเดิมซ้ำ
 * separate = ไม่ใช่ค่าใช้จ่ายรายเดือน (สินทรัพย์ ดอกเบี้ย/ภาษี เงินส่วนตัว) หน้าสรุปต้องไม่บวกรวม */
export const CATEGORY_GROUPS = [
  {
    key: "cogs", label: "ต้นทุนขาย (COGS)", separate: false,
    items: [
      ["cogs.ingredient", "ค่าวัตถุดิบ"],
      ["cogs.packaging", "ค่าบรรจุภัณฑ์ (กล่อง ถุง สติกเกอร์)"],
      ["cogs.freight", "ค่าขนส่งวัตถุดิบเข้าสาขา"],
      ["cogs.waste", "ของเสีย / ของหมดอายุ / สต๊อกหาย"],
    ],
  },
  {
    key: "branch", label: "ค่าใช้จ่ายสาขา", separate: false,
    items: [
      ["branch.rent", "ค่าเช่า / GP ห้าง / ค่าส่วนกลาง"],
      ["branch.utility", "Utility (น้ำ ไฟ เน็ต แก๊ส)"],
      ["branch.wage", "เงินเดือนพนักงานหน้าร้าน, OT, Part-time"],
      ["branch.delivery", "ค่าคอมมิชชั่น Delivery (Grab, LINE MAN)"],
      ["branch.payment-fee", "ค่าธรรมเนียมรับชำระเงิน (บัตร, QR, EDC)"],
      ["branch.supplies", "ของใช้สิ้นเปลือง / อุปกรณ์ทำความสะอาด"],
      ["branch.repair", "ค่าซ่อมบำรุง"],
    ],
  },
  {
    key: "marketing", label: "การตลาด", separate: false,
    items: [
      ["marketing.ads", "ค่าโฆษณา (Ads)"],
      ["marketing.kol", "KOL / Influencer"],
      ["marketing.production", "ค่าผลิตสื่อ / ถ่ายทำ / ป้าย"],
      ["marketing.promotion", "โปรโมชั่น / ส่วนลด / ของแจก"],
    ],
  },
  {
    key: "hq", label: "ส่วนกลาง (Admin / HQ)", separate: false,
    items: [
      ["hq.salary", "เงินเดือนทีมออฟฟิศและผู้บริหาร"],
      ["hq.welfare", "ประกันสังคม / สวัสดิการ / โบนัส"],
      ["hq.recruit", "ค่าสรรหาและเทรนพนักงาน"],
      ["hq.professional", "ค่าทำบัญชี / สอบบัญชี / กฎหมาย"],
      ["hq.software", "Software / ระบบ POS"],
      ["hq.rent", "ค่าเช่าออฟฟิศ / โกดัง / บ้านพักพนักงาน"],
      ["hq.travel", "ค่าเดินทาง / น้ำมัน / ที่พัก"],
      ["hq.insurance", "ประกันภัย / ใบอนุญาต / เครื่องหมายการค้า"],
    ],
  },
  {
    key: "separate", label: "แยกต่างหาก ไม่ใช่ค่าใช้จ่ายรายเดือน", separate: true,
    items: [
      ["separate.capex", "เงินลงทุน (CAPEX) ตกแต่งร้าน เครื่องจักร อุปกรณ์สาขาใหม่"],
      ["separate.deposit", "เงินมัดจำ / เงินประกันพื้นที่"],
      ["separate.interest-tax", "ดอกเบี้ยเงินกู้ / ภาษีเงินได้นิติบุคคล / ภาษีป้าย"],
      ["separate.owner", "เงินที่เจ้าของเบิกใช้ส่วนตัว"],
    ],
  },
] as const satisfies readonly { key: string; label: string; separate: boolean; items: readonly (readonly [string, string])[] }[];

const LABELS = new Map<string, string>(CATEGORY_GROUPS.flatMap((g) => g.items.map(([key, label]) => [key, label] as [string, string])));

export const isCategory = (value: unknown): value is string => typeof value === "string" && LABELS.has(value);
export const categoryLabel = (key: string | null | undefined) => (key ? LABELS.get(key) ?? key : "ยังไม่เลือกหมวด");

/** ชื่อสั้นสำหรับป้าย ตัดตัวอย่างในวงเล็บออก */
export const categoryShort = (key: string | null | undefined) => categoryLabel(key).replace(/ \(.*$/, "");

/** รายการรหัสให้ AI เลือก */
export const categoryGuide = () => Array.from(LABELS, ([key, label]) => `${key} = ${label}`).join("\n");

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
export function summarizeExpenses(entries: ExpenseEntry[]): { expenseSatang: number; unconfirmedSatang: number; groups: GroupTotal[]; separate: GroupTotal | null; uncategorized: ExpenseEntry[] } {
  const sum = (rows: { satang: number }[]) => rows.reduce((total, row) => total + row.satang, 0);
  const all = CATEGORY_GROUPS.map((group) => {
    const categories = group.items
      .map(([key, label]) => {
        const rows = entries.filter((e) => e.category === key).sort((a, b) => b.satang - a.satang);
        return { key, label, satang: sum(rows), entries: rows };
      })
      .filter((c) => c.entries.length > 0)
      .sort((a, b) => b.satang - a.satang);
    return { key: group.key, label: group.label, separate: group.separate, satang: sum(categories), categories };
  });
  const groups = all.filter((g) => !g.separate);
  const separate = all.find((g) => g.separate && g.categories.length > 0) ?? null;
  const monthly = new Set<string>(groups.flatMap((g) => g.categories.map((c) => c.key)));
  return {
    expenseSatang: sum(groups),
    unconfirmedSatang: sum(entries.filter((e) => !e.confirmed && e.category && monthly.has(e.category))),
    groups,
    separate,
    uncategorized: entries.filter((e) => !isCategory(e.category)),
  };
}
