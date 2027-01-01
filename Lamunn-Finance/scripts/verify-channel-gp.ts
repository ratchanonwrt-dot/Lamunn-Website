/** พิสูจน์ยอดขาย + ค่า GP แยกช่องทางทั้งปี (การ์ดในหน้าภาพรวม)
 *
 * อ่านข้อมูลจริงอย่างเดียว ไม่เขียนฐานข้อมูล: เทียบยอดรายช่องทางกับ SUM ตรงจาก daily_sales
 * และตรวจว่าค่าเช่าที่แยกช่องทางรวมกลับได้เท่าค่าเช่าเดิม / GP แพลตฟอร์มรวมกลับเท่า deliveryGp
 * รัน: npx tsx --env-file=.env scripts/verify-channel-gp.ts   (จากโฟลเดอร์ Lamunn-Finance)
 */
import { prisma } from "@lamunn/db-finance";
import { loadBranchProfitYear } from "../src/lib/branchProfitData";

let fails = 0;
function check(label: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`  ${ok ? "ผ่าน  " : "ไม่ผ่าน ❌"}  ${label}${ok ? "" : `  (ได้ ${JSON.stringify(actual)} ควรเป็น ${JSON.stringify(expected)})`}`);
  if (!ok) fails++;
}
const r0 = (n: number) => Math.round(n);

async function main() {
  const year = 2026;
  const settings = Object.fromEntries((await prisma.setting.findMany()).map((s) => [s.key, s.value]));
  const profit = await loadBranchProfitYear(year, 12, { settings });
  const rows = profit.months.flatMap((m) => (m.centralKitchen ? [...m.rows, m.centralKitchen] : m.rows));
  const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((a, r) => a + f(r), 0);

  const [db] = await prisma.$queryRawUnsafe<{ sf: number; grab: number; lineman: number; shopee: number }[]>(
    `SELECT SUM(CASE WHEN b.type='CASH' THEN COALESCE(d."cashPos",0)+COALESCE(d.transfer,0) ELSE COALESCE(d."cashTransferCombined",0) END)::float8 sf,
            SUM(d.grab)::float8 grab, SUM(d.lineman)::float8 lineman, SUM(d.shopee)::float8 shopee
       FROM daily_sales d JOIN branches b ON b.id = d."branchId"
      WHERE d.date >= '2026-01-01' AND d.date <= '2026-12-31'`
  );

  console.log(`ปี ${year + 543}: ยอดรายช่องทาง = SUM ตรงจาก daily_sales`);
  check("หน้าร้าน", r0(sum((r) => r.salesStorefront)), r0(db.sf));
  check("Grab", r0(sum((r) => r.salesGrab)), r0(db.grab));
  check("Lineman", r0(sum((r) => r.salesLineman)), r0(db.lineman));
  check("Shopee", r0(sum((r) => r.salesShopee)), r0(db.shopee));

  console.log("การแยกช่องทางรวมกลับเท่าของเดิม (ทุกแถว)");
  const badRent = rows.filter((r) => Math.abs(r.rentStorefront + r.rentGrab + r.rentLineman - r.rent) > 0.01).length;
  const badGp = rows.filter((r) => Math.abs(r.grabGpAmount + r.linemanGpAmount + r.shopeeGpAmount - r.deliveryGp) > 0.01).length;
  const negative = rows.filter((r) => r.rentStorefront < -0.01 || r.rentGrab < -0.01 || r.rentLineman < -0.01).length;
  check("ค่าเช่าหน้าร้าน + GP ห้าง Grab/Lineman = ค่าเช่า", badRent, 0);
  check("GP Grab + Lineman + Shopee = GP Delivery", badGp, 0);
  check("ไม่มีค่าเช่าแยกช่องทางติดลบ", negative, 0);
  console.log(
    `  (ข้อมูล) GP: ห้าง-หน้าร้าน ${r0(sum((r) => r.rentStorefront)).toLocaleString()} · Grab ${r0(sum((r) => r.grabGpAmount + r.rentGrab)).toLocaleString()} · Lineman ${r0(sum((r) => r.linemanGpAmount + r.rentLineman)).toLocaleString()} · Shopee ${r0(sum((r) => r.shopeeGpAmount)).toLocaleString()}`
  );

  console.log(fails === 0 ? "\nผ่านทั้งหมด" : `\nไม่ผ่าน ${fails} ข้อ`);
}

main()
  .catch((e) => {
    console.error(e);
    fails++;
  })
  .finally(async () => {
    await prisma.$disconnect();
    process.exit(fails === 0 ? 0 : 1);
  });
