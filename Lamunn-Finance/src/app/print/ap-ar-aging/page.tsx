import Link from "next/link";
import { requireSectionPage } from "@/lib/permissions";
import { getAllSettings } from "@/lib/settings";
import PrintButton from "@/components/accounting/PrintButton";
import { agingKindFilters, agingReportFilters, agingReportQuery, loadAgingReport, type AgingSearchParams, type AgingKind } from "@/lib/accounting/apArAgingReport";
import { formatAccountingDate } from "@/lib/accounting/dateFormat";
import { fmtSatang } from "@/lib/accounting/money";
import { summarizeAgingRows } from "@/lib/accounting/apArAging";

export const dynamic = "force-dynamic";

export default async function AgingPrintPage({ searchParams }: { searchParams: AgingSearchParams }) {
  await requireSectionPage("ACCOUNTING");
  const filters = agingReportFilters(searchParams);
  const kinds: AgingKind[] = filters.kind === "all" ? ["ar", "ap"] : [filters.kind];
  const [reports, settings] = await Promise.all([Promise.all(kinds.map(async (kind) => ({ kind, rows: await loadAgingReport(agingKindFilters(filters, kind)) }))), getAllSettings()]);
  const query = agingReportQuery(filters);

  return (
    <div>
      <style>{`
        @page { size: A4 landscape; margin: 10mm; }
        @media print {
          html, body { background: white !important; }
          thead { display: table-header-group; }
          tr { break-inside: avoid; }
        }
      `}</style>
      <div className="mx-auto mb-4 flex max-w-[297mm] items-center justify-between gap-3 print:hidden">
        <Link href={`/accounting/ap-ar-aging?${query}`} className="text-sm text-gray-500 hover:text-brand-700 hover:underline">← กลับรายงาน</Link>
        <PrintButton label="พิมพ์ / บันทึก PDF" />
      </div>
      <main className="mx-auto min-h-[190mm] w-full max-w-[297mm] bg-white px-8 py-6 text-black shadow-sm print:min-h-0 print:max-w-none print:p-0 print:shadow-none">
        <header className="mb-5 text-center">
          <h1 className="text-xl font-bold">{settings.companyName || "ชื่อบริษัท"}</h1>
          <h2 className="mt-2 text-lg font-bold">{filters.kind === "all" ? "รายงานลูกหนี้และเจ้าหนี้ (AP / AR Aging)" : filters.kind === "ar" ? "รายงานลูกหนี้ (AR Aging)" : "รายงานเจ้าหนี้ (AP Aging)"}</h2>
          {(filters.fromText || filters.toText) && <p className="mt-1 text-sm">ช่วงวันที่ {filters.fromText ? formatAccountingDate(filters.fromText) : "เริ่มต้น"} – {filters.toText ? formatAccountingDate(filters.toText) : "ปัจจุบัน"}</p>}
        </header>
        {reports.map(({ kind, rows }) => { const isAr = kind === "ar"; const total = rows.reduce((sum, row) => sum + row.balanceSatang, 0); const summaries = summarizeAgingRows(rows); return <section key={kind} className="mb-7 break-inside-avoid-page">
        {filters.kind === "all" && <h3 className="mb-2 font-bold">{isAr ? "ลูกหนี้ (AR)" : "เจ้าหนี้ (AP)"}</h3>}
        <table className="w-full border-collapse text-xs tabular-nums">
          <thead>
            <tr className="bg-gray-100">
              <th className="border border-black px-3 py-2 text-left">{isAr ? "ชื่อลูกหนี้" : "ชื่อเจ้าหนี้"}</th>
              <th className="w-24 border border-black px-3 py-2 text-center">จำนวนรายการ</th>
              <th className="w-36 border border-black px-3 py-2 text-left">วันที่รายการแรก</th>
              <th className="w-40 border border-black px-3 py-2 text-left">{isAr ? "วันที่รับชำระล่าสุด" : "วันที่จ่ายชำระล่าสุด"}</th>
              <th className="w-48 border border-black px-3 py-2 text-right">ยอดคงเหลือ (บาท)</th>
            </tr>
          </thead>
          <tbody>
            {summaries.length === 0 ? <tr><td colSpan={5} className="border border-black px-3 py-8 text-center">ไม่พบรายการตามเงื่อนไขที่เลือก</td></tr> : summaries.map((row) => (
              <tr key={row.partnerId}>
                <td className="border border-black px-3 py-2">{row.partnerName}</td>
                <td className="border border-black px-3 py-2 text-center">{row.transactionCount.toLocaleString("th-TH")}</td>
                <td className="border border-black px-3 py-2">{formatAccountingDate(row.firstTransactionDate)}</td>
                <td className="border border-black px-3 py-2">{row.latestSettlementDate ? formatAccountingDate(row.latestSettlementDate) : "—"}</td>
                <td className="border border-black px-3 py-2 text-right">{fmtSatang(row.balanceSatang, { zeroDash: false })}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr className="font-bold"><td colSpan={4} className="border border-black px-3 py-2 text-right">รวมยอดคงเหลือ</td><td className="border border-black px-3 py-2 text-right">{fmtSatang(total, { zeroDash: false })}</td></tr></tfoot>
        </table></section>; })}
      </main>
    </div>
  );
}
