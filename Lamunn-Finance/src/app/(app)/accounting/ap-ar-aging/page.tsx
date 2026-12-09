import Link from "next/link";
import { FileSpreadsheet, Printer } from "lucide-react";
import { requireSectionPage } from "@/lib/permissions";
import AgingFilterBar from "@/components/accounting/AgingFilterBar";
import { summarizeAgingRows, type AgingRow } from "@/lib/accounting/apArAging";
import { agingKindFilters, agingReportFilters, agingReportQuery, loadAgingReport, type AgingSearchParams, type AgingTab } from "@/lib/accounting/apArAgingReport";
import { formatAccountingDate } from "@/lib/accounting/dateFormat";
import { fmtSatang } from "@/lib/accounting/money";

export const dynamic = "force-dynamic";

export default async function ApArAgingPage({ searchParams }: { searchParams: AgingSearchParams }) {
  await requireSectionPage("ACCOUNTING");

  const filters = agingReportFilters(searchParams);
  const [arRows, apRows] = await Promise.all([
    filters.kind === "ap" ? Promise.resolve([]) : loadAgingReport(agingKindFilters(filters, "ar")),
    filters.kind === "ar" ? Promise.resolve([]) : loadAgingReport(agingKindFilters(filters, "ap")),
  ]);
  const activeTab = filters.kind;
  const query = agingReportQuery(filters);

  function tabHref(tab: AgingTab) {
    const qs = new URLSearchParams();
    qs.set("tab", tab);
    if (searchParams.from) qs.set("from", searchParams.from);
    if (searchParams.to) qs.set("to", searchParams.to);
    if (filters.name) qs.set("name", filters.name);
    if (filters.amount) qs.set("amount", filters.amount);
    return `/accounting/ap-ar-aging?${qs}`;
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="mb-1 text-xl font-bold text-gray-900">AP / AR Aging</h1>
          <p className="text-sm text-gray-500">รายงานลูกหนี้และเจ้าหนี้จากรายการบัญชีที่ผ่านรายการแล้ว พร้อมวันที่รับชำระหรือจ่ายชำระและยอดคงเหลือ</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a href={`/print/ap-ar-aging?${query}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border border-brand-300 bg-white px-3 py-2 text-sm font-medium text-brand-700 hover:bg-brand-50">
            <Printer size={16} /> พิมพ์ / PDF
          </a>
          <a href={`/api/accounting/ap-ar-aging/export?${query}`} className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-2 text-sm font-medium text-emerald-700 hover:bg-emerald-50">
            <FileSpreadsheet size={16} /> Export Excel
          </a>
        </div>
      </div>

      <div className="mb-4 flex gap-2 border-b border-gray-200">
        <Link
          href={tabHref("all")}
          className={`border-b-2 px-5 py-3 text-sm font-semibold transition-colors ${activeTab === "all" ? "border-brand-600 text-brand-700" : "border-transparent text-gray-500 hover:text-gray-800"}`}
        >
          ทั้งหมด
        </Link>
        <Link
          href={tabHref("ar")}
          className={`border-b-2 px-5 py-3 text-sm font-semibold transition-colors ${activeTab === "ar" ? "border-blue-600 text-blue-700" : "border-transparent text-gray-500 hover:text-gray-800"}`}
        >
          ลูกหนี้ (AR)
        </Link>
        <Link
          href={tabHref("ap")}
          className={`border-b-2 px-5 py-3 text-sm font-semibold transition-colors ${activeTab === "ap" ? "border-amber-500 text-amber-700" : "border-transparent text-gray-500 hover:text-gray-800"}`}
        >
          เจ้าหนี้ (AP)
        </Link>
      </div>

      <AgingFilterBar from={filters.fromText} to={filters.toText} name={filters.name} amount={filters.amount} tab={activeTab} />

      <div className="space-y-5">
        {activeTab !== "ap" && <AgingTable title="ลูกหนี้ (AR)" partyLabel="ชื่อลูกหนี้" settlementLabel="วันที่รับชำระ" rows={arRows} tone="blue" kind="ar" />}
        {activeTab !== "ar" && <AgingTable title="เจ้าหนี้ (AP)" partyLabel="ชื่อเจ้าหนี้" settlementLabel="วันที่จ่ายชำระ" rows={apRows} tone="amber" kind="ap" />}
      </div>
    </div>
  );
}

function AgingTable({
  title,
  partyLabel,
  settlementLabel,
  rows,
  tone,
  kind,
}: {
  title: string;
  partyLabel: string;
  settlementLabel: string;
  rows: AgingRow[];
  tone: "blue" | "amber";
  kind: "ar" | "ap";
}) {
  const total = rows.reduce((sum, row) => sum + row.balanceSatang, 0);
  const summaries = summarizeAgingRows(rows);
  const headerClass = tone === "blue" ? "bg-blue-50 text-blue-900" : "bg-amber-50 text-amber-900";

  return (
    <section className="overflow-hidden rounded-xl border border-gray-200 bg-white">
      <div className={`flex items-center justify-between px-4 py-3 ${headerClass}`}>
        <h2 className="font-bold">{title}</h2>
        <span className="text-sm font-medium">{summaries.length.toLocaleString("th-TH")} ราย · {rows.length.toLocaleString("th-TH")} รายการ</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[48rem] text-sm">
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50 text-xs text-gray-500">
              <th className="px-4 py-2.5 text-left font-medium">{partyLabel}</th>
              <th className="px-3 py-2.5 text-center font-medium">จำนวนรายการ</th>
              <th className="px-3 py-2.5 text-left font-medium">วันที่รายการแรก</th>
              <th className="px-3 py-2.5 text-left font-medium">{settlementLabel}ล่าสุด</th>
              <th className="px-4 py-2.5 text-right font-medium">ยอดคงเหลือ</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-gray-400">ไม่พบรายการตามเงื่อนไขที่เลือก</td>
              </tr>
            ) : (
              summaries.map((row) => (
                <tr key={row.partnerId} className="border-b border-gray-100 hover:bg-gray-50/60">
                  <td className="px-4 py-2.5 font-medium">
                    <Link href={`/accounting/ap-ar-aging/${kind}/${row.partnerId}`} className="text-brand-700 hover:underline">
                      {row.partnerName}
                    </Link>
                  </td>
                  <td className="px-3 py-2.5 text-center text-gray-600">{row.transactionCount.toLocaleString("th-TH")}</td>
                  <td className="px-3 py-2.5 text-gray-600">{formatAccountingDate(row.firstTransactionDate)}</td>
                  <td className="px-3 py-2.5 text-gray-600">{row.latestSettlementDate ? formatAccountingDate(row.latestSettlementDate) : "—"}</td>
                  <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-gray-900">{fmtSatang(row.balanceSatang, { zeroDash: false })}</td>
                </tr>
              ))
            )}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-gray-800 bg-gray-50 font-bold">
              <td colSpan={4} className="px-4 py-3 text-right">รวมยอดคงเหลือ</td>
              <td className="px-4 py-3 text-right tabular-nums">{fmtSatang(total, { zeroDash: false })}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
