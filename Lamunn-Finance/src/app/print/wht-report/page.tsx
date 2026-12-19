import Link from "next/link";
import type { AccWhtFormType } from "@lamunn/db-finance";
import { requireSectionPage } from "@/lib/permissions";
import { getAllSettings } from "@/lib/settings";
import { thaiMonthLabel } from "@/lib/format";
import { fmtSatang } from "@/lib/accounting/money";
import { buildWhtReport } from "@/lib/accounting/taxReports";
import { formatWhtPayeeDisplayName, WHT_FORM_SHORT } from "@/lib/accounting/whtTypes";
import { formatAccountingDate } from "@/lib/accounting/dateFormat";
import PrintButton from "@/components/accounting/PrintButton";
import { reportPeriodQuery, resolveReportPeriod, type ReportPeriodParams } from "@/lib/accounting/reportPeriod";

export const dynamic = "force-dynamic";

export default async function WhtReportPrintPage({ searchParams }: { searchParams: ReportPeriodParams & { formType?: string } }) {
  await requireSectionPage("ACCOUNTING");
  const period = resolveReportPeriod(searchParams);
  const { year, month, start, end } = period;
  const formType: AccWhtFormType = searchParams.formType === "PND3" ? "PND3" : "PND53";
  const [settings, report] = await Promise.all([getAllSettings(), buildWhtReport(start, end, formType)]);
  const reportPath = formType === "PND3" ? "pnd3" : "pnd53";

  return (
    <div>
      <style>{`
        @page { size: A4 landscape; margin: 10mm; }
        @media print { html, body { background: white !important; } thead { display: table-header-group; } tfoot { display: table-footer-group; } tr { break-inside: avoid; } }
      `}</style>
      <div className="mx-auto mb-4 flex max-w-[297mm] items-center justify-between print:hidden">
        <Link href={`/accounting/tax-reports/${reportPath}?${reportPeriodQuery(period)}`} className="text-sm text-gray-500 hover:text-brand-700 hover:underline">
          ← กลับรายงาน {WHT_FORM_SHORT[formType]}
        </Link>
        <PrintButton label="พิมพ์ / บันทึก PDF" />
      </div>

      <main className="mx-auto min-h-[190mm] w-full max-w-[297mm] bg-white px-7 py-6 text-black shadow-sm print:min-h-0 print:max-w-none print:p-0 print:shadow-none">
        <header className="mb-5 text-center">
          <h1 className="text-xl font-bold">{settings.companyName || "ชื่อบริษัท"}</h1>
          {settings.companyAddress && <p className="mt-1 text-[10px]">{settings.companyAddress}</p>}
          {settings.companyTaxId && <p className="mt-0.5 text-[10px]">เลขประจำตัวผู้เสียภาษี {settings.companyTaxId}</p>}
          <h2 className="mt-3 text-lg font-bold">{WHT_FORM_SHORT[formType]} — ภาษีเงินได้หัก ณ ที่จ่าย</h2>
          <p className="mt-0.5 text-sm">{period.mode === "month" ? `สำหรับเดือน ${thaiMonthLabel(year, month - 1)}` : period.label} · ผู้รับเงิน {report.payeeCount} ราย</p>
        </header>

        <table className="w-full table-fixed border-collapse text-[9px] leading-tight tabular-nums">
          <colgroup>
            <col className="w-[4%]" /><col className="w-[8%]" /><col className="w-[11%]" /><col className="w-[15%]" /><col className="w-[18%]" />
            <col className="w-[11%]" /><col className="w-[14%]" /><col className="w-[8%]" /><col className="w-[5%]" /><col className="w-[6%]" />
          </colgroup>
          <thead>
            <tr className="bg-gray-100">
              {["ลำดับ", "วันที่จ่าย", "เลขที่หนังสือรับรอง", "ผู้รับเงิน", "ที่อยู่", "เลขผู้เสียภาษี", "ประเภทเงินได้", "จำนวนเงินที่จ่าย", "อัตรา", "ภาษีที่หัก"].map((header) => (
                <th key={header} className="border border-black px-1.5 py-2 font-semibold">{header}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {report.rows.length === 0 ? (
              <tr><td colSpan={10} className="border border-black px-3 py-8 text-center text-gray-500">ไม่มีรายการในเดือนนี้</td></tr>
            ) : report.rows.map((row, index) => (
              <tr key={row.id}>
                <td className="border border-black px-1.5 py-1.5 text-center">{index + 1}</td>
                <td className="whitespace-nowrap border border-black px-1.5 py-1.5">{formatAccountingDate(row.payDate)}</td>
                <td className={`break-words border border-black px-1.5 py-1.5 font-mono ${row.voided ? "font-bold text-red-700" : ""}`}>
                  {row.docNo}{row.voided ? " — ยกเลิก" : ""}
                </td>
                <td className="break-words border border-black px-1.5 py-1.5">{formatWhtPayeeDisplayName(formType, row.payeeName, row.payeeBranchTag)}</td>
                <td className="break-words border border-black px-1.5 py-1.5">{row.payeeAddress ?? "-"}</td>
                <td className="break-words border border-black px-1.5 py-1.5 font-mono">{row.payeeTaxId ?? "-"}</td>
                <td className="break-words border border-black px-1.5 py-1.5">{row.incomeType}</td>
                <td className="border border-black px-1.5 py-1.5 text-right">{row.voided ? "-" : fmtSatang(row.base, { zeroDash: false })}</td>
                <td className="border border-black px-1.5 py-1.5 text-right">{row.voided ? "-" : `${(row.rate * 100).toFixed(2)}%`}</td>
                <td className="border border-black px-1.5 py-1.5 text-right">{row.voided ? "-" : fmtSatang(row.wht, { zeroDash: false })}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="font-bold">
              <td colSpan={7} className="border border-black px-2 py-2 text-right">
                รวมใช้งาน {report.activeCount} รายการ · ผู้รับเงิน {report.payeeCount} ราย{report.voidedCount ? ` · ยกเลิก ${report.voidedCount} รายการ` : ""}
              </td>
              <td className="border border-black px-1.5 py-2 text-right">{fmtSatang(report.totalBase, { zeroDash: false })}</td>
              <td className="border border-black" />
              <td className="border border-black px-1.5 py-2 text-right">{fmtSatang(report.totalWht, { zeroDash: false })}</td>
            </tr>
          </tfoot>
        </table>
      </main>
    </div>
  );
}
