import Link from "next/link";
import { prisma } from "@lamunn/db-finance";
import { requireSectionPage } from "@/lib/permissions";
import { thaiMonthLabel } from "@/lib/format";
import { getAllSettings } from "@/lib/settings";
import ReportPeriodFilter from "@/components/accounting/ReportPeriodFilter";
import TaxReportTabs from "@/components/accounting/TaxReportTabs";
import StatementShell from "@/components/accounting/StatementShell";
import PurchaseTaxInvoiceForm from "@/components/accounting/PurchaseTaxInvoiceForm";
import VoidDocButton from "@/components/accounting/VoidDocButton";
import EditPurchaseInvoiceButton from "@/components/accounting/EditPurchaseInvoiceButton";
import EditJournalInputVatBaseButton from "@/components/accounting/EditJournalInputVatBaseButton";
import { FileSpreadsheet, Printer } from "lucide-react";
import { buildInputVatReport } from "@/lib/accounting/taxReports";
import { fmtSatang, toSatang } from "@/lib/accounting/money";
import { formatPartnerDisplayName } from "@/lib/accounting/partnerDisplay";
import { formatAccountingDate } from "@/lib/accounting/dateFormat";
import InputVatVendorSearch from "@/components/accounting/InputVatVendorSearch";
import { filterInputVatReportByVendor } from "@/lib/accounting/inputVatVendorSearch";
import { reportPeriodQuery, resolveReportPeriod, type ReportPeriodParams } from "@/lib/accounting/reportPeriod";
import { purchasePaymentAccountCodeWhere } from "@/lib/accounting/purchasePaymentAccounts";

export const dynamic = "force-dynamic";

export default async function InputVatPage({ searchParams }: { searchParams: ReportPeriodParams & { q?: string } }) {
  const { permissions } = await requireSectionPage("ACCOUNTING");
  const canEdit = permissions.ACCOUNTING.canEdit;

  const period = resolveReportPeriod(searchParams);
  const { year, month, start, end } = period;
  const vendorQuery = String(searchParams.q ?? "").trim().slice(0, 100);

  const [settings, report, partners, expenseAccounts, paymentAccounts, searchableInvoices] = await Promise.all([
    getAllSettings(),
    buildInputVatReport(start, end),
    prisma.accPartner.findMany({
      where: { isActive: true },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        type: true,
        phone: true,
        taxId: true,
        branchTag: true,
        address: true,
        branches: {
          where: { isActive: true },
          orderBy: [{ isDefault: "desc" }, { branchTag: "asc" }],
          select: { id: true, branchTag: true, address: true, isDefault: true, isActive: true },
        },
      },
    }),
    // บัญชีสำหรับสร้างใบสำคัญให้อัตโนมัติ — เดบิตเป็นค่าใช้จ่าย/สินทรัพย์ เครดิตเป็นเงิน/เจ้าหนี้
    prisma.accAccount.findMany({
      where: { isActive: true, isPostable: true, type: { in: ["EXPENSE", "ASSET"] }, vatRole: null },
      orderBy: { code: "asc" },
      select: { id: true, code: true, nameTh: true },
    }),
    // รองรับทั้งบัญชีเงิน/เงินทดรองและลูกหนี้การค้าที่ใช้หักกลบก่อนรับชำระ
    prisma.accAccount.findMany({
      where: {
        isActive: true,
        isPostable: true,
        type: "ASSET",
        vatRole: null,
        ...purchasePaymentAccountCodeWhere(),
      },
      orderBy: { code: "asc" },
      select: { id: true, code: true, nameTh: true },
    }),
    vendorQuery
      ? prisma.accPurchaseTaxInvoice.findMany({
          where: { voided: false },
          orderBy: [{ invoiceDate: "desc" }, { invoiceNo: "asc" }],
        })
      : Promise.resolve([]),
  ]);
  const currentPeriodReport = filterInputVatReportByVendor(report, vendorQuery);
  const allPeriodReport = filterInputVatReportByVendor({
    rows: searchableInvoices.map((invoice) => ({
      id: invoice.id,
      kind: "DOC" as const,
      date: invoice.invoiceDate,
      claimPeriod: invoice.claimPeriod,
      invoiceNo: invoice.invoiceNo,
      entryNo: null,
      vendorName: invoice.vendorName,
      taxId: invoice.vendorTaxId,
      branchTag: invoice.vendorBranchTag,
      description: invoice.description,
      base: toSatang(invoice.baseAmount),
      vat: toSatang(invoice.vatAmount),
      total: toSatang(invoice.totalAmount),
      isClaimable: invoice.isClaimable,
    })),
    totalBase: 0,
    totalVat: 0,
    claimableVat: 0,
    nonClaimableVat: 0,
    docCount: 0,
    aiAutokeyCount: 0,
  }, vendorQuery);
  // ถ้าไม่พบในงวดที่เปิดอยู่ ให้แสดงผลจากทะเบียนทุกงวดแทน เพื่อไม่ให้เอกสารที่ระบบกันซ้ำหาไม่เจอ
  const showingCrossPeriod = Boolean(vendorQuery && currentPeriodReport.rows.length === 0 && allPeriodReport.rows.length > 0);
  const visibleReport = showingCrossPeriod ? allPeriodReport : currentPeriodReport;
  const searchTotalCount = showingCrossPeriod ? searchableInvoices.length : report.rows.length;

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="mb-1 text-xl font-bold text-gray-900">รายงานภาษีซื้อ</h1>
          <p className="text-sm text-gray-500">
            ใบกำกับภาษีที่ผู้ขายออกให้เรา — ใช้แนบไปกับ ภ.พ.30 · ใบสำคัญที่คนคีย์เองจะไม่ถูกนำเข้ารายงาน
          </p>
        </div>
        <div className="flex flex-wrap items-start gap-2">
          {report.rows.length > 0 && (
            <>
              <Link
                href={`/print/input-vat?${reportPeriodQuery(period)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-1.5 rounded-lg border border-brand-300 bg-white px-3 py-2 text-sm font-medium text-brand-700 hover:bg-brand-50"
              >
                <Printer size={15} /> พิมพ์ / PDF
              </Link>
              <a
                href={`/api/accounting/tax-reports/input-vat/export?${reportPeriodQuery(period)}`}
                className="flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-3 py-2 text-sm font-medium text-emerald-700 hover:bg-emerald-50"
              >
                <FileSpreadsheet size={15} /> Export Excel
              </a>
            </>
          )}
          {canEdit && (
            <PurchaseTaxInvoiceForm
              partners={partners}
              expenseAccounts={expenseAccounts}
              paymentAccounts={paymentAccounts}
              vatRate={Number(settings.vatRate)}
            />
          )}
        </div>
      </div>

      <TaxReportTabs />
      <ReportPeriodFilter basePath="/accounting/tax-reports/input-vat" {...period} from={period.fromText} to={period.toText} extras={vendorQuery ? { q: vendorQuery } : {}} />
      <InputVatVendorSearch initialQuery={vendorQuery} resultCount={visibleReport.rows.length} totalCount={searchTotalCount} />

      {showingCrossPeriod && (
        <div className="mb-4 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800">
          ไม่พบในงวด {thaiMonthLabel(year, month - 1)} แต่พบในทะเบียนใบกำกับภาษีซื้อจากงวดอื่น — แสดงรายการให้เปิดดูและแก้ไขได้ด้านล่าง
        </div>
      )}

      {visibleReport.nonClaimableVat !== 0 && (
        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          มีภาษีซื้อต้องห้าม {fmtSatang(visibleReport.nonClaimableVat, { zeroDash: false })} บาทในรายการที่แสดง —
          แสดงในรายงานตามปกติ แต่ไม่ถูกนำไปหักใน ภ.พ.30
        </div>
      )}

      {visibleReport.rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-gray-300 bg-white px-6 py-10 text-center">
          <p className="text-sm font-medium text-gray-700">
            {report.rows.length === 0
              ? `${period.mode === "month" ? `เดือน ${thaiMonthLabel(year, month - 1)}` : period.label} ยังไม่มีใบกำกับภาษีซื้อ`
              : `ไม่พบรายการที่ตรงกับ “${vendorQuery}”`}
          </p>
          {report.rows.length === 0 && canEdit && <p className="mt-1 text-sm text-gray-500">กด &ldquo;บันทึกใบกำกับภาษีซื้อ&rdquo; ด้านบนเพื่อเริ่มบันทึก</p>}
        </div>
      ) : (
        <StatementShell
          companyName={settings.companyName}
          title="รายงานภาษีซื้อ"
          subtitle={showingCrossPeriod
            ? `ผลค้นหาทะเบียนทุกงวด · ${vendorQuery}`
            : `${period.mode === "month" ? `สำหรับเดือนภาษี ${thaiMonthLabel(year, month - 1)}` : period.label}${vendorQuery ? ` · ค้นหา ${vendorQuery}` : ""}`}
        >
          <table className="w-full min-w-[60rem] text-sm">
            <thead>
              <tr className="border-b border-gray-200 text-xs uppercase tracking-wide text-gray-400">
                <th className="w-12 py-2 pr-2 text-right font-medium">ลำดับ</th>
                <th className="py-2 px-2 text-left font-medium">วันที่</th>
                {showingCrossPeriod && <th className="py-2 px-2 text-left font-medium">งวดเคลม</th>}
                <th className="py-2 px-2 text-left font-medium">เลขที่ใบกำกับ</th>
                <th className="py-2 px-2 text-left font-medium">ชื่อผู้ขาย</th>
                <th className="py-2 px-2 text-left font-medium">เลขผู้เสียภาษี</th>
                <th className="py-2 px-2 text-right font-medium">มูลค่าสินค้า/บริการ</th>
                <th className="py-2 px-2 text-right font-medium">ภาษีซื้อ</th>
                {canEdit && <th className="py-2 pl-2" />}
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {visibleReport.rows.map((r, i) => (
                <tr key={r.id} className="border-b border-gray-50">
                  <td className="py-1.5 pr-2 text-right text-xs text-gray-400">{i + 1}</td>
                  <td className="py-1.5 px-2 font-mono text-xs text-gray-500">{formatAccountingDate(r.date)}</td>
                  {showingCrossPeriod && (
                    <td className="whitespace-nowrap py-1.5 px-2 text-xs font-medium text-blue-700">
                      {thaiMonthLabel((r.claimPeriod ?? r.date).getUTCFullYear(), (r.claimPeriod ?? r.date).getUTCMonth())}
                    </td>
                  )}
                  <td className="py-1.5 px-2 font-mono text-xs text-gray-700">
                    {/* แถว AI โชว์เลขใบกำกับที่ตรวจแล้วเท่านั้น เพื่อไม่ให้คนเข้าใจว่าใบสำคัญคีย์เองถูกนำเข้ารายงาน */}
                    {r.invoiceNo ? (
                      r.invoiceNo
                    ) : (
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 font-sans text-amber-700">ยังไม่ใส่เลขที่ใบกำกับ</span>
                    )}
                    {r.kind === "AI_AUTOKEY" && (
                      <span className="ml-1.5 whitespace-nowrap rounded bg-indigo-100 px-1.5 py-0.5 font-sans text-xs text-indigo-700">
                        AI Autokey {r.entryNo}
                      </span>
                    )}
                  </td>
                  <td className="py-1.5 px-2 text-gray-800">
                    {formatPartnerDisplayName(r.vendorName, r.branchTag)}
                    {!r.isClaimable && (
                      <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-700">ต้องห้าม</span>
                    )}
                    <span className="ml-1.5 text-xs text-gray-400">{r.description}</span>
                  </td>
                  <td className="py-1.5 px-2 font-mono text-xs text-gray-500">{r.taxId ?? "-"}</td>
                  <td className="py-1.5 px-2 text-right">{fmtSatang(r.base)}</td>
                  <td className="py-1.5 px-2 text-right">{fmtSatang(r.vat)}</td>
                  {canEdit && (
                    <td className="py-1.5 pl-2 text-right print:hidden">
                      {/* แถวจากสมุดรายวันแก้ฐานภาษีในรายงานได้ โดยไม่แก้ยอดภาษีหรือเดบิต/เครดิตของใบสำคัญ */}
                      {r.kind === "DOC" ? (
                        <span className="inline-flex gap-1.5">
                          <EditPurchaseInvoiceButton id={r.id} vatRate={Number(settings.vatRate)} />
                          <VoidDocButton endpoint="/api/accounting/purchase-tax-invoices" id={r.id} />
                        </span>
                      ) : (
                        <span className="inline-flex gap-1.5">
                          <EditJournalInputVatBaseButton lineId={r.id} currentBaseSatang={r.base} />
                          <Link
                            href={`/accounting/journal?year=${year}&month=${month}&q=${encodeURIComponent(r.entryNo ?? "")}`}
                            className="whitespace-nowrap rounded-lg border border-gray-200 px-2.5 py-1 text-xs text-gray-500 hover:bg-gray-50"
                          >
                            ตรวจรายการ AI
                          </Link>
                        </span>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-gray-800 font-bold tabular-nums">
                <td colSpan={showingCrossPeriod ? 6 : 5} className="py-2 pr-2">
                  รวม {visibleReport.rows.length} รายการ
                  {visibleReport.aiAutokeyCount > 0 ? ` (${visibleReport.docCount} บันทึกเอง + ${visibleReport.aiAutokeyCount} จาก AI Autokey)` : ""}
                </td>
                <td className="py-2 px-2 text-right">{fmtSatang(visibleReport.totalBase, { zeroDash: false })}</td>
                <td className="py-2 px-2 text-right">{fmtSatang(visibleReport.totalVat, { zeroDash: false })}</td>
                {canEdit && <td className="print:hidden" />}
              </tr>
              {visibleReport.nonClaimableVat !== 0 && (
                <tr className="tabular-nums text-sm text-gray-600">
                  <td colSpan={6} className="py-1.5 pr-2 text-right">
                    ในจำนวนนี้ ขอเครดิตได้
                  </td>
                  <td className="py-1.5 px-2 text-right font-semibold">{fmtSatang(visibleReport.claimableVat, { zeroDash: false })}</td>
                  {canEdit && <td className="print:hidden" />}
                </tr>
              )}
            </tfoot>
          </table>
        </StatementShell>
      )}
    </div>
  );
}
