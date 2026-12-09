import Link from "next/link";
import { requireSectionPage } from "@/lib/permissions";
import { thaiMonthLabel } from "@/lib/format";
import { getAllSettings } from "@/lib/settings";
import PrintButton from "@/components/accounting/PrintButton";
import IncomeStatementTable from "@/components/accounting/IncomeStatementTable";
import { loadBalances, buildIncomeStatement } from "@/lib/accounting/reports";
import { fiscalYearStart, shortThaiDate } from "@/lib/accounting/fiscal";
import { reportPeriodQuery, resolveReportPeriod, type ReportPeriodParams } from "@/lib/accounting/reportPeriod";

export const dynamic = "force-dynamic";

export default async function IncomeStatementPrintPage({ searchParams }: { searchParams: ReportPeriodParams }) {
  await requireSectionPage("ACCOUNTING");

  const period = resolveReportPeriod(searchParams);
  const { year, month, start, end } = period;
  const settings = await getAllSettings();
  const fyStart = period.mode === "all" ? start : fiscalYearStart(end, Number(settings.fiscalYearStartMonth) || 1);
  const [monthBalances, ytdBalances] = await Promise.all([
    loadBalances({ from: start, to: end }),
    loadBalances({ from: fyStart, to: end }),
  ]);
  const current = buildIncomeStatement(monthBalances);
  const cumulative = buildIncomeStatement(ytdBalances);

  return (
    <div>
      <style>{`
        @page { size: A4 portrait; margin: 12mm; }
        @media print {
          html, body { background: white !important; }
          thead { display: table-header-group; }
          tr { break-inside: avoid; }
        }
      `}</style>

      <div className="mx-auto mb-4 flex max-w-[210mm] items-center justify-between gap-3 print:hidden">
        <Link
          href={`/accounting/income-statement?${reportPeriodQuery(period)}`}
          className="text-sm text-gray-500 hover:text-brand-700 hover:underline"
        >
          ← กลับไปงบกำไรขาดทุน
        </Link>
        <PrintButton label="พิมพ์ / บันทึก PDF" />
      </div>

      <main className="mx-auto min-h-[277mm] w-full max-w-[210mm] bg-white px-9 py-8 text-black shadow-sm print:min-h-0 print:max-w-none print:p-0 print:shadow-none">
        <header className="mb-6 text-center">
          <h1 className="text-xl font-bold">{settings.companyName || "ชื่อบริษัท"}</h1>
          <h2 className="mt-1 text-lg font-bold">งบกำไรขาดทุน</h2>
          <p className="mt-1 text-xs">
            {period.mode === "month" ? `สำหรับงวดเดือน ${thaiMonthLabel(year, month - 1)} และสะสมตั้งแต่ ${shortThaiDate(fyStart)} ถึง ${shortThaiDate(end)}` : period.mode === "all" ? "ข้อมูลที่ผ่านรายการทั้งหมด" : `${period.label} และยอดสะสมถึง ${shortThaiDate(end)}`}
          </p>
          <p className="mt-0.5 text-[10px] text-gray-500">หน่วย: บาท</p>
        </header>

        <div className="overflow-visible">
          <IncomeStatementTable current={current} cumulative={cumulative} currentLabel={period.mode === "month" ? thaiMonthLabel(year, month - 1) : period.mode === "all" ? "ทั้งหมด" : "ช่วงที่เลือก"} />
        </div>
      </main>
    </div>
  );
}
