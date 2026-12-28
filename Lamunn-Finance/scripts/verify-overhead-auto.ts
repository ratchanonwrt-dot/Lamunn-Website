/** พิสูจน์ค่าตั้งต้นของค่า Operate ส่วนกลาง (ค่าคงที่ + เงินเดือนจาก HRM) และการรวมกับยอดที่แก้เอง
 *
 * ส่วนตรรกะใช้ข้อมูลสมมติปี 2092 ล้วน ไม่เขียนฐานข้อมูลใดเลย ส่วนท้ายอ่าน HRM จริงแบบ SELECT อย่างเดียว
 * (ข้ามถ้าไม่มี HRM_DATABASE_URL) เทียบยอดก่อนหักที่คิวรีได้กับการบวกทีละบรรทัดเอง
 * รัน: npx tsx scripts/verify-overhead-auto.ts   (จากโฟลเดอร์ Lamunn-Finance)
 */
import { PrismaClient } from "@lamunn/db-finance";
import { effectiveOverheadTotal, hrmReadyDate, loadHrmPayrollYear, resolveAutoOverhead } from "../src/lib/overheadAuto";

let fails = 0;
function check(label: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`  ${ok ? "ผ่าน  " : "ไม่ผ่าน ❌"}  ${label}${ok ? "" : `  (ได้ ${JSON.stringify(actual)} ควรเป็น ${JSON.stringify(expected)})`}`);
  if (!ok) fails++;
}

async function main() {
  const Y = 2092;
  const hrm = { factoryP1: 100000, factoryP2: 120000.5, office: 80000 };

  console.log("วันที่ข้อมูลพร้อม (5 ของเดือนถัดไป เวลาไทย)");
  check("พ.ย. → 5 ธ.ค. 00:00 ไทย", hrmReadyDate(Y, 11).toISOString(), `${Y}-12-04T17:00:00.000Z`);
  check("ธ.ค. → 5 ม.ค. ปีถัดไป", hrmReadyDate(Y, 12).toISOString(), `${Y + 1}-01-04T17:00:00.000Z`);

  console.log("ก่อนวันที่ 5 → เงินเดือนเว้นว่าง ค่าคงที่ยังมา");
  const before = resolveAutoOverhead(Y, 11, hrm, new Date(Date.UTC(Y, 11, 4, 16, 59)), true);
  check("พนักงานผลิต ว่าง", before["พนักงานผลิต"].amount, null);
  check("พนักงาน Office ว่าง", before["พนักงาน Office"].amount, null);
  check("ค่าไฟ 50,000", before["ค่าไฟครัวกลาง"].amount, 50000);
  check("ค่าขนส่ง 50,000", before["ค่าขนส่ง"].amount, 50000);

  console.log("ตั้งแต่วันที่ 5 → ใช้ยอดจาก HRM");
  const after = resolveAutoOverhead(Y, 11, hrm, new Date(Date.UTC(Y, 11, 4, 17, 0)), true);
  check("พนักงานผลิต = งวด1 + งวด2", after["พนักงานผลิต"].amount, 220000.5);
  check("พนักงาน Office", after["พนักงาน Office"].amount, 80000);

  console.log("ปิดงวดโรงงานไม่ครบ / HRM เชื่อมไม่ได้ → ว่าง");
  const half = resolveAutoOverhead(Y, 11, { ...hrm, factoryP2: null }, new Date(Date.UTC(Y + 1, 0, 1)), true);
  check("โรงงานมีแค่งวด 1 → ว่าง", half["พนักงานผลิต"].amount, null);
  check("Office ยังได้", half["พนักงาน Office"].amount, 80000);
  const down = resolveAutoOverhead(Y, 11, hrm, new Date(Date.UTC(Y + 1, 0, 1)), false);
  check("HRM ล่ม → เงินเดือนว่าง", [down["พนักงานผลิต"].amount, down["พนักงาน Office"].amount], [null, null]);
  check("HRM ล่ม → ค่าคงที่ยังมา", down["ค่าไฟครัวกลาง"].amount, 50000);

  console.log("ยอดรวม: แก้เองทับค่าตั้งต้น + รายการอื่นบวกเพิ่ม");
  check("ไม่มีแถวแก้เอง = ค่าตั้งต้นทั้งหมด", effectiveOverheadTotal([], after), 50000 + 50000 + 220000.5 + 80000);
  check(
    "แก้ค่าไฟเป็น 42,000 + รายการอื่น 3,000",
    effectiveOverheadTotal([{ name: "ค่าไฟครัวกลาง", amount: 42000 }, { name: "[test] ค่าน้ำ", amount: 3000 }], after),
    42000 + 50000 + 220000.5 + 80000 + 3000
  );
  check("แก้เองเป็น 0 = นับ 0 จริง (ไม่ย้อนไปค่าตั้งต้น)", effectiveOverheadTotal([{ name: "ค่าขนส่ง", amount: 0 }], after), 50000 + 220000.5 + 80000);
  check("เงินเดือนว่าง นับเป็น 0", effectiveOverheadTotal([], before), 100000);

  if (!process.env.HRM_DATABASE_URL) {
    console.log("ข้าม: ไม่มี HRM_DATABASE_URL — ไม่ได้เทียบกับ HRM จริง");
  } else {
    console.log("อ่าน HRM จริง (SELECT อย่างเดียว) — เทียบกับการบวกทีละบรรทัด");
    const year = 2026;
    const got = await loadHrmPayrollYear(year);
    check("เชื่อม HRM ได้", got.available, true);
    const hrmDb = new PrismaClient({ datasourceUrl: process.env.HRM_DATABASE_URL });
    try {
      const lines = await hrmDb.$queryRawUnsafe<{ pt: string; ps: string; v: number }[]>(
        `SELECT r."periodType"::text pt, to_char(r."periodStart",'YYYY-MM-DD') ps, l."basePay"::float8 + l."otPay"::float8 + l."holidayPay"::float8 + l."transportPay"::float8 + l."otherIncomeAmount"::float8 v
           FROM employee_manage.factory_payroll_run_lines l JOIN employee_manage.payroll_runs r ON r.id = l."payrollRunId"
          WHERE r."periodStart" >= '2026-01-01' AND r."periodStart" < '2027-01-01'
         UNION ALL
         SELECT r."periodType"::text, to_char(r."periodStart",'YYYY-MM-DD'), l."basePay"::float8 + l."otPay"::float8 + l."holidayPay"::float8 + l."transportPay"::float8 + l."otherIncomeAmount"::float8 + l."tiktokCommission"::float8
           FROM employee_manage.office_payroll_run_lines l JOIN employee_manage.payroll_runs r ON r.id = l."payrollRunId"
          WHERE r."periodStart" >= '2026-01-01' AND r."periodStart" < '2027-01-01'`
      );
      const sums = new Map<string, number>();
      for (const l of lines) sums.set(`${l.pt}|${l.ps}`, (sums.get(`${l.pt}|${l.ps}`) ?? 0) + Number(l.v));
      for (const m of [9, 10, 11]) {
        const mm = String(m).padStart(2, "0");
        const r = got.byMonth.get(m);
        const round = (n: number | undefined) => (n === undefined ? null : Math.round(n * 100) / 100);
        check(`${year}-${mm} โรงงานงวด 1`, r?.factoryP1 ?? null, round(sums.get(`FACTORY_PERIOD_1|${year}-${mm}-01`)));
        check(`${year}-${mm} โรงงานงวด 2`, r?.factoryP2 ?? null, round(sums.get(`FACTORY_PERIOD_2|${year}-${mm}-16`)));
        check(`${year}-${mm} Office`, r?.office ?? null, round(sums.get(`OFFICE_MONTHLY|${year}-${mm}-01`)));
      }
    } finally {
      await hrmDb.$disconnect();
    }
  }

  console.log(fails === 0 ? "\nผ่านทั้งหมด" : `\nไม่ผ่าน ${fails} ข้อ`);
  process.exit(fails === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
