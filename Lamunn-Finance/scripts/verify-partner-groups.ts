/** พิสูจน์การแยกหมวดและรวมสาขาในหน้าคู่ค้า — ตรรกะล้วน ไม่แตะฐานข้อมูล
 * รัน: npx tsx scripts/verify-partner-groups.ts */
import { groupPartners, partnerKind, type GroupablePartner } from "../src/lib/accounting/partnerGroups";

let failures = 0;
function check(label: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failures++;
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${ok ? "" : ` — ได้ ${JSON.stringify(actual)} ควรเป็น ${JSON.stringify(expected)}`}`);
}

const groupOf = (key: string) => ({ "branch.rent": "branch", "cogs.x": "cogs", "hq.x": "hq" })[key];
let n = 0;
const make = (name: string, extra: Partial<GroupablePartner> = {}): GroupablePartner => ({ id: `p${++n}`, name, type: "CREDITOR", taxId: null, branchTag: null, payCategory: null, hasStores: false, ...extra });
const kind = (name: string, extra: Partial<GroupablePartner> = {}) => partnerKind(make(name, extra), groupOf);

for (const [name, expected, extra] of [
  ["บริษัท เซ็นทรัลพัฒนา จำกัด (มหาชน)", "space"],
  ["บริษัท เซ็นทรัล ฟู้ด รีเทล จำกัด", "space"],
  ["บริษัท พารากอน ฟู้ด ฮอลล์ จำกัด", "space"],
  ["ทดสอบอพาร์ทเม้นต์", "space"],
  ["บริษัท ทดสอบ เบเกอรี่ จำกัด", "supply"],
  ["บริษัท ซีพี แอ็กซ์ตร้า จำกัด (มหาชน)", "supply"],
  ["แมคโคร", "supply"],
  ["บมจ.ปตท.น้ำมันและการค้าปลีก", "fuel"],
  ["บริษัท บางจากกรีนเนท จำกัด", "fuel"],
  ["บริษัท ทดสอบน้ำมันพืช จำกัด", "company"],
  ["การไฟฟ้านครหลวง", "official"],
  ["สำนักงานประกันสังคม", "official"],
  ["บมจ. ธนาคารกสิกรไทย", "official"],
  ["คุณ ทดสอบ ระบบ", "person"],
  ["น.ส. ทดสอบ ระบบ", "person"],
  ["Ms.Test", "person"],
  ["พนักงาน Part time", "person"],
  ["ทดสอบ ไม่มีคำนำหน้า", "person", { taxId: "1-1000-00000-00-1" }],
  ["ร้านทดสอบ", "company", { taxId: "1100000000001" }],
  ["บริษัท นายทดสอบ จำกัด", "company"],
  ["นายณ์ เซอร์วิส", "company", { taxId: "0100000000001" }],
  ["TRACE PRINTING", "company"],
  // ค่าที่พนักงานตั้งไว้ชนะการเดาจากชื่อ
  ["คุณ เจ้าของตึก", "space", { payCategory: "branch.rent" }],
  ["บริษัท ทดสอบ จำกัด", "space", { hasStores: true }],
  ["บริษัท ทดสอบ จำกัด", "supply", { payCategory: "cogs.x" }],
  ["บริษัท ทดสอบ มอลล์ จำกัด", "company", { payCategory: "hq.x" }],
  ["บริษัท เซ็นทรัลพัฒนา จำกัด", "customer", { type: "DEBTOR" }],
] as [string, string, Partial<GroupablePartner>?][]) check(`${name} → ${expected}`, kind(name, extra), expected);

const names = (rows: GroupablePartner[]) => groupPartners(rows, (p) => p, groupOf).map((c) => c.rows.length);
const T1 = "0100000000011", T2 = "0100000000022";
check("เลขภาษีเดียวกัน สะกดชื่อต่างกัน = รายเดียว", names([make("บริษัท ดี.ไอ.วาย (กรุงเทพ) จำกัด", { taxId: T1 }), make("บริษัท ดีไอวาย (รุงเทพ) จำกัด", { taxId: T1 })]), [2]);
check("ชื่อเดียวกัน อีกแถวไม่มีเลขภาษี = รายเดียว", names([make("บริษัท เอ จำกัด", { taxId: T1 }), make("บจก. เอ")]), [2]);
check("คนละบริษัทไม่รวม", names([make("บริษัท เอ จำกัด", { taxId: T1 }), make("บริษัท บี จำกัด", { taxId: T2 })]), [1, 1]);
check("เลข 0 ล้วนไม่ทำให้รวมกัน", names([make("บริษัท เอ จำกัด", { taxId: "0".repeat(13) }), make("บริษัท บี จำกัด", { taxId: "0".repeat(13) })]), [1, 1]);
check("ลูกหนี้ไม่รวมกับเจ้าหนี้", names([make("บริษัท เอ จำกัด", { taxId: T1 }), make("บริษัท เอ จำกัด", { taxId: T1, type: "DEBTOR" })]), [1, 1]);
check("สาขาเดียวผูกร้านเรา ทั้งบริษัทอยู่หมวดห้าง", groupPartners([make("บริษัท ซี จำกัด"), make("บริษัท ซี จำกัด", { hasStores: true })], (p) => p, groupOf).map((c) => c.kind), ["space"]);

check("สาขาเรียงตามเลข", groupPartners(["00254", "00014", "00055"].map((branchTag) => make("บริษัท ดี จำกัด", { branchTag })), (p) => p, groupOf)[0].rows.map((p) => p.branchTag), ["00014", "00055", "00254"]);

if (failures) {
  console.error(`ไม่ผ่าน ${failures} ข้อ`);
  process.exit(1);
}
console.log("✅ verify-partner-groups ผ่านทั้งหมด");
