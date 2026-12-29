import { accountDigits, normalizePayee } from "./payables/logic";
import { RENT_CATEGORY } from "./payables/rentLogic";

/** จัดคู่ค้าเป็นหมวดเพื่อให้หน้าคู่ค้าอ่านง่าย — คำนวณสดจากข้อมูลที่มีอยู่ ไม่เก็บลงฐานข้อมูล
 * เดาจากชื่อจึงผิดได้ หมวดค่าใช้จ่ายที่พนักงานตั้งไว้มาก่อนชื่อเสมอ ตั้งหมวดให้ถูกแล้วรายนั้นจะย้ายเอง */
export const PARTNER_KINDS = [
  { key: "space", label: "ห้าง / ค่าเช่า" },
  { key: "supply", label: "วัตถุดิบ / บรรจุภัณฑ์" },
  { key: "company", label: "บริษัท / ร้านค้าอื่น" },
  { key: "fuel", label: "น้ำมัน" },
  { key: "official", label: "ราชการ / ธนาคาร / ประกัน" },
  { key: "person", label: "บุคคล / พนักงาน" },
  { key: "customer", label: "ลูกหนี้" },
] as const;
export type PartnerKind = (typeof PARTNER_KINDS)[number]["key"];

export interface GroupablePartner {
  id: string;
  name: string;
  type: "DEBTOR" | "CREDITOR";
  taxId: string | null;
  branchTag: string | null;
  payCategory: string | null;
  /** เชื่อมกับสาขาของเราที่เช่าอยู่ */
  hasStores: boolean;
}

const SPACE = /เซ็นทรัล\s*(พัฒนา|ฟู้ด|รีเทล)|ซีพีเอ็น|มอลล์|พารากอน|สยามฟิวเจอร์|ไอคอนสยาม|ดีเวล|พลาซ่า|ซีคอน|โรบินสัน|วัน แบงค็อก|ทรัสต์เพื่อการลงทุน|เอสเตท|อพาร์ท|ห้องเช่า/;
const OFFICIAL = /^(กรม|การไฟฟ้า|การประปา|สำนักงาน(ประกันสังคม|เขต|สรรพากร)|เทศบาล|สภา|มูลนิธิ)|ธนาคาร|ประกันภัย|ประกันชีวิต/;
const FUEL = /น้ำมัน(?!พืช|ปาล์ม|มะพร้าว)|ออยล์|ปิโตร|ปตท|บางจาก|ซัสโก้/;
const SUPPLY = /ฟู้ด|foods?\b|เบเกอ|เบเคอ|แพ็ค|แพค|แพ็ก|กล่อง|บ๊อกซ์|หุ้มห่อ|พลาสติก|น้ำแข็ง|ไอซ์|แม็?คโคร|แอ็กซ์ตร้า|โกรเซอรี่|ปาล์ม/i;
const PERSON = /^(คุณ|นาย|นาง|น\.\s*ส\.|พนักงาน|(mr|mrs|ms|miss|khun)[.\s])/i;
const BUSINESS = /บริษัท|บจก|บมจ|หจก|ห้างหุ้นส่วน|ร้าน|พาณิช|พานิช|จำกัด|ltd|limited|partnership/i;

export function partnerKind(p: GroupablePartner, categoryGroup: (key: string) => string | undefined): PartnerKind {
  if (p.type === "DEBTOR") return "customer";
  if (p.hasStores || p.payCategory === RENT_CATEGORY || p.payCategory === "separate.deposit") return "space";
  if (p.payCategory && categoryGroup(p.payCategory) === "cogs") return "supply";

  const name = p.name.normalize("NFC").trim();
  if (!p.payCategory && SPACE.test(name)) return "space";
  if (OFFICIAL.test(name)) return "official";
  if (FUEL.test(name)) return "fuel";
  // เลขผู้เสียภาษีของนิติบุคคลขึ้นต้นด้วย 0 ของบุคคลเป็นเลขอื่น ใช้แยกคนที่ไม่มีคำนำหน้าชื่อ
  const tax = accountDigits(p.taxId);
  const juristic = tax.length === 13 && tax[0] === "0";
  if (!juristic && !BUSINESS.test(name) && (PERSON.test(name) || tax.length === 13)) return "person";
  if (!p.payCategory && SUPPLY.test(name)) return "supply";
  return "company";
}

export interface PartnerCompany<T> {
  key: string;
  kind: PartnerKind;
  rows: T[];
}

/** รวมแถวของรายเดียวกัน (เลขผู้เสียภาษีเดียวกันหรือชื่อเดียวกัน) เป็นรายเดียว ห้างหนึ่งมีได้หลายแถวตามสาขาภาษี */
export function groupPartners<T extends { id: string }>(items: T[], view: (item: T) => GroupablePartner, categoryGroup: (key: string) => string | undefined): PartnerCompany<T>[] {
  const companies: PartnerCompany<T>[] = [];
  const byKey = new Map<string, PartnerCompany<T>>();
  for (const item of items) {
    const p = view(item);
    const tax = accountDigits(p.taxId);
    const nameKey = `${p.type}:n:${normalizePayee(p.name)}`;
    // เลขที่เป็นตัวเดียวกันหมดคือเลขที่ใส่ไว้แทนช่องว่าง ห้ามเอามารวมคนละบริษัท
    const taxKey = tax.length === 13 && !/^(\d)\1+$/.test(tax) ? `${p.type}:t:${tax}` : null;
    let company = (taxKey && byKey.get(taxKey)) || byKey.get(nameKey);
    const kind = partnerKind(p, categoryGroup);
    if (!company) {
      company = { key: item.id, kind, rows: [] };
      companies.push(company);
    }
    company.rows.push(item);
    if (kind === "space") company.kind = kind;
    byKey.set(nameKey, company);
    if (taxKey) byKey.set(taxKey, company);
  }
  for (const { rows } of companies) rows.sort((a, b) => (view(a).branchTag ?? "").localeCompare(view(b).branchTag ?? "", "th", { numeric: true }));
  return companies;
}
