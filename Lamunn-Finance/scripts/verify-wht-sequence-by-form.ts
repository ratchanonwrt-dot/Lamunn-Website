/** พิสูจน์เลขหนังสือรับรองแยกตาม ภ.ง.ด.3/53 และการเก็บเลขที่ยกเลิก
 *
 * ข้อมูลอยู่ปี ค.ศ. 2098 ชื่อขึ้นต้น [test] และ finally ลบเฉพาะ id ที่สคริปต์สร้าง
 * รัน: npx tsx scripts/verify-wht-sequence-by-form.ts
 */
import { prisma } from "@lamunn/db-finance";
import { buildWhtReport } from "../src/lib/accounting/taxReports";
import { nextWhtDocNo, whtDocNoPrefix } from "../src/lib/accounting/withholding";

let fails = 0;

function check(label: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? "ผ่าน" : "ไม่ผ่าน ❌"}  ${label}${ok ? "" : ` (ได้ ${JSON.stringify(actual)} ควรเป็น ${JSON.stringify(expected)})`}`);
  if (!ok) fails++;
}

function suffix(docNo: string) {
  return Number(docNo.slice(docNo.lastIndexOf("-") + 1));
}

async function main() {
  const certificateIds: string[] = [];
  const payDate = new Date(Date.UTC(2098, 7, 15));
  const start = new Date(Date.UTC(2098, 7, 1));
  const end = new Date(Date.UTC(2098, 7, 31, 23, 59, 59));

  check("ก่อน ธ.ค. 2569 คงเลขชุดเดิม", whtDocNoPrefix(new Date(Date.UTC(2026, 10, 30)), "PND3"), "WHT-6911-");
  check("ธ.ค. 2569 ภ.ง.ด.3 ใช้เลขแยกประเภท", whtDocNoPrefix(new Date(Date.UTC(2026, 11, 1)), "PND3"), "WHT3-6912-");
  check("ธ.ค. 2569 ภ.ง.ด.53 ใช้เลขแยกประเภท", whtDocNoPrefix(new Date(Date.UTC(2026, 11, 1)), "PND53"), "WHT53-6912-");

  const offlineDocNos: string[] = [];
  const offlineDb = {
    accWhtCertificate: {
      findFirst: async ({ where }: { where: { docNo: { startsWith: string } } }) => {
        const docNo = offlineDocNos.filter((value) => value.startsWith(where.docNo.startsWith)).sort().at(-1);
        return docNo ? { docNo } : null;
      },
    },
  };
  const offlinePnd3First = await nextWhtDocNo(payDate, "PND3", offlineDb as never);
  offlineDocNos.push(offlinePnd3First); // สมมติใบนี้ถูกยกเลิก แต่ยังต้องคงเลขไว้ในฐานข้อมูล
  check("เลข ภ.ง.ด.3 เริ่มต้นแยกชุด", offlinePnd3First, "WHT3-4108-0001");
  check("เลข ภ.ง.ด.53 เริ่มต้นแยกจาก ภ.ง.ด.3", await nextWhtDocNo(payDate, "PND53", offlineDb as never), "WHT53-4108-0001");
  check("เลข ภ.ง.ด.3 ที่ยกเลิกไม่ถูกใช้ซ้ำ", await nextWhtDocNo(payDate, "PND3", offlineDb as never), "WHT3-4108-0002");

  if (process.env.SKIP_DATABASE === "1") {
    if (fails) throw new Error(`ไม่ผ่าน ${fails} ข้อ`);
    console.log("✅ verify-wht-sequence-by-form (offline) ผ่านทั้งหมด");
    return;
  }

  try {
    const firstPnd53BeforePnd3 = await nextWhtDocNo(payDate, "PND53");
    const firstPnd3No = await nextWhtDocNo(payDate, "PND3");
    const firstPnd3 = await prisma.accWhtCertificate.create({
      data: {
        docNo: firstPnd3No,
        payDate,
        formType: "PND3",
        payeeName: "[test] ผู้รับเงิน ภ.ง.ด.3 ที่ยกเลิก",
        incomeType: "[test] ค่าบริการ",
        baseAmount: 1000,
        whtRate: 0.03,
        whtAmount: 30,
      },
    });
    certificateIds.push(firstPnd3.id);

    check("ภ.ง.ด.3 ไม่ทำให้เลขถัดไปของ ภ.ง.ด.53 เปลี่ยน", await nextWhtDocNo(payDate, "PND53"), firstPnd53BeforePnd3);

    await prisma.accWhtCertificate.update({ where: { id: firstPnd3.id }, data: { voided: true } });
    const secondPnd3No = await nextWhtDocNo(payDate, "PND3");
    check("เลขที่ยกเลิกไม่ถูกนำกลับมาใช้", suffix(secondPnd3No), suffix(firstPnd3No) + 1);

    const secondPnd3 = await prisma.accWhtCertificate.create({
      data: {
        docNo: secondPnd3No,
        payDate,
        formType: "PND3",
        payeeName: "[test] ผู้รับเงิน ภ.ง.ด.3 ที่ใช้งาน",
        incomeType: "[test] ค่าบริการ",
        baseAmount: 2000,
        whtRate: 0.03,
        whtAmount: 60,
      },
    });
    certificateIds.push(secondPnd3.id);

    const report = await buildWhtReport(start, end, "PND3");
    const ownRows = report.rows.filter((row) => certificateIds.includes(row.id));
    check("รายงานยังแสดงใบที่ยกเลิก", ownRows.map((row) => row.voided), [true, false]);
    check("ยอดรายงานไม่นับใบที่ยกเลิก", ownRows.filter((row) => !row.voided).reduce((sum, row) => sum + row.wht, 0), 6000);
  } finally {
    console.log("ลบข้อมูลทดสอบด้วย id ที่สร้างในรอบนี้...");
    for (const id of certificateIds.reverse()) {
      await prisma.accWhtCertificate.delete({ where: { id } }).catch(() => undefined);
    }
  }

  if (fails) throw new Error(`ไม่ผ่าน ${fails} ข้อ`);
  console.log("✅ verify-wht-sequence-by-form ผ่านทั้งหมด");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
