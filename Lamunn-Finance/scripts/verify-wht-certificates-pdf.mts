/** พิสูจน์ว่าแต่ละแบบดาวน์โหลดหนังสือรับรอง 50 ทวิของตัวเอง ทุกใบอยู่ใน PDF เดียว */
import type { AccWhtFormType } from "@lamunn/db-finance";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  renderWhtCertificatesPdf,
  whtCertificatesPdfFilename,
  type WhtCertificatePdfItem,
} from "../src/lib/accounting/whtCertificatesPdf";

let fails = 0;
function check(label: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? "✅" : "❌"} ${label}`);
  if (!ok) {
    console.log(`   ได้ ${JSON.stringify(actual)} ควรเป็น ${JSON.stringify(expected)}`);
    fails++;
  }
}

function itemsFor(formType: AccWhtFormType): WhtCertificatePdfItem[] {
  return Array.from({ length: 3 }, (_, index) => ({
    id: `[test]-${formType}-${index + 1}`,
    docNo: `[test]-WHT-9001-${formType}-${index + 1}`,
    formType,
    payDate: new Date(Date.UTC(2090, 0, index + 1)),
    payeeName: `[test] ผู้รับเงิน ${formType} ${index + 1}`,
    payeeTaxId: formType === "PND3" ? "1103700123456" : "0105568147638",
    payeeAddress: `[test] 99 ถนนสุขุมวิท กรุงเทพมหานคร 10110`,
    payeeBranchTag: formType === "PND53" ? "00000" : null,
    incomeType: "[test] ค่าบริการ ม.40(8)",
    base: 100000,
    wht: 3000,
    signerName: "[test] ผู้จัดทำ",
  }));
}

async function main() {
  for (const formType of ["PND3", "PND53"] satisfies AccWhtFormType[]) {
    const items = itemsFor(formType);
    check(`${formType} มีเฉพาะเอกสารแบบเดียวกัน`, items.every((item) => item.formType === formType), true);
    const buffer = await renderWhtCertificatesPdf(items, {
      companyName: "[test] บริษัททดสอบ จำกัด",
      formType,
      periodLabel: "สำหรับเดือน มกราคม 2633",
    });
    const rawPdf = buffer.toString("latin1");
    const pageCount = rawPdf.match(/\/Type\s*\/Page\b/g)?.length ?? 0;

    check(`${formType} ไฟล์เริ่มต้นด้วย PDF signature`, buffer.subarray(0, 4).toString("ascii"), "%PDF");
    check(`${formType} หนังสือรับรอง 3 ใบรวมเป็นไฟล์เดียว 3 หน้า`, pageCount, 3);
    if (process.env.WHT_PDF_PREVIEW === formType) {
      const outputDir = path.join(process.cwd(), "tmp", "pdfs");
      await mkdir(outputDir, { recursive: true });
      await writeFile(path.join(outputDir, `wht-certificates-${formType.toLowerCase()}-preview.pdf`), buffer);
    }
  }

  check(
    "ชื่อไฟล์หนังสือรับรอง ภ.ง.ด.3 แยกชัดเจน",
    whtCertificatesPdfFilename("PND3", "2090-01"),
    "pnd3-wht-certificates-all-2090-01.pdf",
  );
  check(
    "ชื่อไฟล์หนังสือรับรอง ภ.ง.ด.53 แยกชัดเจน",
    whtCertificatesPdfFilename("PND53", "2090-01"),
    "pnd53-wht-certificates-all-2090-01.pdf",
  );

  if (fails > 0) process.exit(1);
  console.log("✅ verify-wht-certificates-pdf ผ่านทั้งหมด");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
