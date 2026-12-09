import Link from "next/link";
import { requireSectionPage } from "@/lib/permissions";
import { thaiMonthLabel } from "@/lib/format";
import { getAllSettings } from "@/lib/settings";
import ReportPeriodFilter from "@/components/accounting/ReportPeriodFilter";
import StatementShell from "@/components/accounting/StatementShell";
import IncomeStatementTable from "@/components/accounting/IncomeStatementTable";
import { loadBalances, buildIncomeStatement } from "@/lib/accounting/reports";
import { fiscalYearStart, shortThaiDate } from "@/lib/accounting/fiscal";
import { reportPeriodQuery, resolveReportPeriod, type ReportPeriodParams } from "@/lib/accounting/reportPeriod";

export const dynamic = "force-dynamic";

export default async function IncomeStatementPage({ searchParams }: { searchParams: ReportPeriodParams }) {
  await requireSectionPage("ACCOUNTING");

  const period = resolveReportPeriod(searchParams);
  const { year, month, start, end } = period;

  const settings = await getAllSettings();
  const fyStart = period.mode === "all" ? start : fiscalYearStart(end, Number(settings.fiscalYearStartMonth) || 1);

  // สองคอลัมน์ใช้ฐานข้อมูลชุดเดียวกัน แต่แยกช่วงเดือนและยอดสะสมเพื่อให้ตรวจย้อนกลับได้ตรงกัน
  const [monthBalances, ytdBalances] = await Promise.all([
    loadBalances({ from: start, to: end }),
    loadBalances({ from: fyStart, to: end }),
  ]);

  const pl = buildIncomeStatement(monthBalances);
  const ytd = buildIncomeStatement(ytdBalances);
  const hasData = pl.revenue.lines.length > 0 || ytd.revenue.lines.length > 0 || pl.netProfit !== 0 || ytd.netProfit !== 0;

  return (
    <div>
      <h1 className="mb-1 text-xl font-bold text-gray-900">งบกำไรขาดทุน</h1>
      <p className="mb-4 text-sm text-gray-500">
        รายได้หักต้นทุนและค่าใช้จ่ายของงวด — เทียบเดือนที่เลือกกับยอดสะสมตั้งแต่ต้นรอบบัญชีในตารางเดียว
      </p>

      <ReportPeriodFilter basePath="/accounting/income-statement" {...period} from={period.fromText} to={period.toText} />

      {!hasData ? (
        <div className="rounded-xl border border-dashed border-gray-300 bg-white px-6 py-10 text-center">
          <p className="text-sm font-medium text-gray-700">ยังไม่มีรายได้หรือค่าใช้จ่ายที่ผ่านรายการในงวดนี้</p>
          <p className="mt-1 text-sm text-gray-500">
            ลอง <Link href="/accounting/daily-posting" className="text-brand-700 underline">ลงบัญชียอดขายรายวัน</Link> ก่อน
            แล้วกลับมาดูงบใบนี้อีกครั้ง
          </p>
        </div>
      ) : (
        <StatementShell
          companyName={settings.companyName}
          title="งบกำไรขาดทุน"
          subtitle={period.mode === "month" ? `สำหรับงวดเดือน ${thaiMonthLabel(year, month - 1)} และสะสมตั้งแต่ ${shortThaiDate(fyStart)} ถึง ${shortThaiDate(end)}` : period.mode === "all" ? "ข้อมูลที่ผ่านรายการทั้งหมด" : `${period.label} และยอดสะสมถึง ${shortThaiDate(end)}`}
          printHref={`/print/income-statement?${reportPeriodQuery(period)}`}
        >
          <IncomeStatementTable current={pl} cumulative={ytd} currentLabel={period.mode === "month" ? thaiMonthLabel(year, month - 1) : period.mode === "all" ? "ทั้งหมด" : "ช่วงที่เลือก"} />
        </StatementShell>
      )}
    </div>
  );
}
