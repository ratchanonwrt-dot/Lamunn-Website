/** พิสูจน์ว่าครัวกลาง (Factory) ถูกแยกออกจากสรุปกำไร/ขาดทุนสาขา และคิดค่าคนจากเงินเดือนพนักงานผลิต + Office
 *
 * อ่านข้อมูลจริงอย่างเดียว (ยอดขาย / ค่า Operate / HRM) ไม่เขียนฐานข้อมูลใดเลย
 * รัน: npx tsx --env-file=.env scripts/verify-central-kitchen.ts   (จากโฟลเดอร์ Lamunn-Finance)
 */
import { prisma } from "@lamunn/db-finance";
import { isCentralKitchen, loadBranchProfitYear } from "../src/lib/branchProfitData";
import { effectiveCategoryValue } from "../src/lib/overheadAuto";

let fails = 0;
function check(label: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`  ${ok ? "ผ่าน  " : "ไม่ผ่าน ❌"}  ${label}${ok ? "" : `  (ได้ ${JSON.stringify(actual)} ควรเป็น ${JSON.stringify(expected)})`}`);
  if (!ok) fails++;
}
const r2 = (n: number) => Math.round(n * 100) / 100;

async function main() {
  check("ชื่อ Factory = ครัวกลาง", [isCentralKitchen("Factory"), isCentralKitchen(" factory "), isCentralKitchen("Fashion Island")], [true, true, false]);

  const settings = Object.fromEntries((await prisma.setting.findMany()).map((s) => [s.key, s.value]));
  const year = 2026;
  const data = await loadBranchProfitYear(year, 11, { settings });
  const m = data.months[10]; // พ.ย.

  console.log("พ.ย. 2569");
  check("ไม่มี Factory ในรายการสาขา", m.rows.some((r) => isCentralKitchen(r.branchName)), false);
  check("มีกรอบครัวกลาง", m.centralKitchen?.branchName ?? null, "Factory");
  check(
    "ค่า Operate ของสาขารวม = ยอดทั้งเดือน (ครัวกลางไม่รับส่วนแบ่ง)",
    r2(m.rows.reduce((a, r) => a + r.overhead, 0)),
    r2(m.overheadTotal)
  );
  check("ครัวกลางไม่รับค่า Operate", m.centralKitchen?.overhead ?? null, 0);

  const items = await prisma.branchOverheadItem.findMany({ where: { year, month: 11 }, select: { name: true, amount: true } });
  const staff = effectiveCategoryValue(items, m.overheadAuto, "พนักงานผลิต") + effectiveCategoryValue(items, m.overheadAuto, "พนักงาน Office");
  const k = m.centralKitchen!;
  check("ค่าคนครัวกลาง = พนักงานผลิต + Office", r2(k.staffCost), r2(staff));
  check(
    "กำไรครัวกลางคิดใหม่ถูก (ยอดขาย − ต้นทุนทุกตัว)",
    r2(k.profit),
    r2(k.totalSales - k.rent - k.deliveryGp - k.materialCost - k.staffCost - k.internetCost - k.overhead - k.outputVat + k.inputVat)
  );
  console.log(`  (ข้อมูล) ค่าคนครัวกลางจาก HRM: ${Math.round(staff).toLocaleString()} บาท · ${m.rows.length} สาขา`);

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
