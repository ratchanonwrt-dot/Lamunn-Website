/** พิสูจน์ว่า ภ.ง.ด.3/53 หลายหน้าถูกสร้างเป็น PDF ไฟล์เดียว โดยไม่แตะฐานข้อมูล */
import type { AccWhtFormType } from "@lamunn/db-finance";
import type { WhtReport } from "../src/lib/accounting/taxReports";
import { renderWhtReportPdf, whtPdfFilename } from "../src/lib/accounting/whtPdf";

let fails = 0;
function check(label: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? "✅" : "❌"} ${label}`);
  if (!ok) {
    console.log(`   ได้ ${JSON.stringify(actual)} ควรเป็น ${JSON.stringify(expected)}`);
    fails++;
  }
}

const rows = Array.from({ length: 25 }, (_, index) => ({
  id: `[test]-PND53-${index + 1}`,
  docNo: `[test]-WHT-209001-${String(index + 1).padStart(2, "0")}`,
  payDate: new Date(Date.UTC(2090, 0, index + 1)),
  payeeName: `[test] บริษัทผู้รับเงิน ${index + 1}`,
  payeeTaxId: "0105568147638",
  payeeAddress: `[test] 99 ถนนสุขุมวิท กรุงเทพฯ 10110 ลำดับ ${index + 1}`,
  payeeBranchTag: "00000",
  incomeType: "[test] ค่าบริการ",
  base: 100000,
  rate: 0.03,
  wht: 3000,
}));

async function main() {
  for (const formType of ["PND3", "PND53"] satisfies AccWhtFormType[]) {
    const report: WhtReport = {
      formType,
      rows,
      totalBase: 2500000,
      totalWht: 75000,
      payeeCount: 25,
      glWhtPayable: 75000,
      journalRows: [],
      journalTotal: 0,
    };
    const buffer = await renderWhtReportPdf(report, {
      companyName: "[test] บริษัททดสอบ จำกัด",
      companyTaxId: "0105568147638",
      companyAddress: "[test] 457/2 กรุงเทพมหานคร 10800",
      formType,
      periodLabel: "สำหรับเดือน มกราคม 2633",
    });
    const rawPdf = buffer.toString("latin1");
    const pageCount = rawPdf.match(/\/Type\s*\/Page\b/g)?.length ?? 0;

    check(`${formType} ไฟล์เริ่มต้นด้วย PDF signature`, buffer.subarray(0, 4).toString("ascii"), "%PDF");
    check(`${formType} จำนวน 25 รายการแบ่งเป็น 3 หน้าในไฟล์เดียว`, pageCount, 3);
  }
  check("ชื่อไฟล์รวม ภ.ง.ด.3", whtPdfFilename("PND3", "2090-01"), "pnd3-all-2090-01.pdf");
  check("ชื่อไฟล์รวม ภ.ง.ด.53", whtPdfFilename("PND53", "2090-01"), "pnd53-all-2090-01.pdf");

  if (fails > 0) process.exit(1);
  console.log("✅ verify-wht-combined-pdf ผ่านทั้งหมด");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
