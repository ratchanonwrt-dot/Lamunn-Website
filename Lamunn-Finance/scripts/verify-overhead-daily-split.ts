/** พิสูจน์การหารค่า Operate ส่วนกลางรายวันตามจำนวนสาขาที่เปิดวันนั้น
 *
 * ใช้ข้อมูลสมมติล้วน ไม่เขียนฐานข้อมูล — ส่วนท้ายอ่านยอดขายจริง (อ่านอย่างเดียว) ของเดือนที่มีข้อมูล
 * แล้วตรวจว่าส่วนแบ่งทุกสาขารวมกันเท่ากับยอดทั้งเดือนพอดี
 * รัน: npx tsx --env-file=.env scripts/verify-overhead-daily-split.ts   (จากโฟลเดอร์ Lamunn-Finance)
 */
import { prisma } from "@lamunn/db-finance";
import { splitOverheadByOpenDays } from "../src/lib/branchProfitCalc";

let fails = 0;
function check(label: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`  ${ok ? "ผ่าน  " : "ไม่ผ่าน ❌"}  ${label}${ok ? "" : `  (ได้ ${JSON.stringify(actual)} ควรเป็น ${JSON.stringify(expected)})`}`);
  if (!ok) fails++;
}
const r2 = (n: number) => Math.round(n * 100) / 100;
const range = (a: number, b: number) => new Set(Array.from({ length: b - a + 1 }, (_, i) => a + i));

async function main() {
  console.log("ตัวอย่างเจ้าของ: 1-15 เปิด 23 สาขา, วันที่ 16 เปิดเพิ่มเป็น 24 (เดือน 30 วัน)");
  const total = 300000; // 10,000 บาท/วัน
  const m = new Map<string, Set<number>>();
  for (let i = 1; i <= 23; i++) m.set(`old${i}`, range(1, 30));
  m.set("new", range(16, 30));
  const s = splitOverheadByOpenDays(total, m);
  check("สาขาเดิม = 15×10000/23 + 15×10000/24", r2(s.get("old1")!), r2((15 * 10000) / 23 + (15 * 10000) / 24));
  check("สาขาใหม่ = 15×10000/24 (คิดแค่วันที่เปิด)", r2(s.get("new")!), r2((15 * 10000) / 24));
  check("รวมทุกสาขา = ยอดทั้งเดือน", r2([...s.values()].reduce((a, b) => a + b, 0)), total);

  console.log("สาขาปิดกลางเดือน / เดือนที่ยังไม่จบ");
  const m2 = new Map<string, Set<number>>([
    ["a", range(1, 10)],
    ["b", range(1, 5)],
  ]);
  const s2 = splitOverheadByOpenDays(100000, m2);
  check("10 วันที่มีสาขาเปิด → วันละ 10,000; a = 5×5000 + 5×10000", r2(s2.get("a")!), 75000);
  check("b = 5×5000", r2(s2.get("b")!), 25000);
  check("รวม = ยอดทั้งเดือน", r2(s2.get("a")! + s2.get("b")!), 100000);
  check("ไม่มีสาขาเปิดเลย → ว่าง", splitOverheadByOpenDays(5000, new Map()).size, 0);

  console.log("ยอดขายจริง (อ่านอย่างเดียว) — ผลรวมส่วนแบ่ง = ยอดทั้งเดือน");
  const [branches, rows] = await Promise.all([
    prisma.branch.findMany({ select: { id: true, type: true } }),
    prisma.dailySales.findMany({
      where: { date: { gte: new Date(Date.UTC(2026, 10, 1)), lte: new Date(Date.UTC(2026, 10, 30)) } },
      select: { branchId: true, date: true, cashPos: true, transfer: true, cashTransferCombined: true, grab: true, lineman: true, shopee: true },
    }),
  ]);
  const type = new Map(branches.map((b) => [b.id, b.type]));
  const open = new Map<string, Set<number>>();
  for (const r of rows) {
    const sf = type.get(r.branchId) === "CASH" ? (r.cashPos ?? 0) + (r.transfer ?? 0) : r.cashTransferCombined ?? 0;
    if (sf + r.grab + r.lineman + r.shopee <= 0) continue;
    const set = open.get(r.branchId) ?? new Set<number>();
    set.add(r.date.getUTCDate());
    open.set(r.branchId, set);
  }
  const s3 = splitOverheadByOpenDays(882819, open);
  check(`พ.ย. 2569: ${open.size} สาขา รวมส่วนแบ่ง = 882,819`, r2([...s3.values()].reduce((a, b) => a + b, 0)), 882819);
  const shares = [...s3.values()];
  console.log(`  (ข้อมูล) น้อยสุด ${Math.round(Math.min(...shares)).toLocaleString()} / มากสุด ${Math.round(Math.max(...shares)).toLocaleString()} บาท`);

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
