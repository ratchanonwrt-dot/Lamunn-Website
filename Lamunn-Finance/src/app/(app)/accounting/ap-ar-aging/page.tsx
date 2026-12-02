import Link from "next/link";
import { prisma } from "@lamunn/db-finance";
import { requireSectionPage } from "@/lib/permissions";
import AgingFilterBar from "@/components/accounting/AgingFilterBar";
import { buildAgingRows, type AgingRow, type AgingTransaction } from "@/lib/accounting/apArAging";
import { formatAccountingDate } from "@/lib/accounting/dateFormat";
import { formatPartnerDisplayName } from "@/lib/accounting/partnerDisplay";
import { fmtSatang, signedInputToSatang, toSatang } from "@/lib/accounting/money";

export const dynamic = "force-dynamic";

type SearchParams = { tab?: string; from?: string; to?: string; name?: string; amount?: string };
type ReportKind = "AR" | "AP";

function parseDate(value: string | undefined, endOfDay = false): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function filterRows(rows: AgingRow[], filters: { from: Date | null; to: Date | null; name: string; amountSatang: number | null }) {
  const name = filters.name.trim().toLocaleLowerCase("th");
  return rows.filter((row) => {
    if (filters.from && row.transactionDate < filters.from) return false;
    if (filters.to && row.transactionDate > filters.to) return false;
    if (name && !row.partnerName.toLocaleLowerCase("th").includes(name)) return false;
    if (filters.amountSatang !== null && row.balanceSatang !== filters.amountSatang) return false;
    return true;
  });
}

async function loadRows(kind: ReportKind, to: Date | null): Promise<AgingRow[]> {
  const code = kind === "AR" ? "11310" : "2110";
  const account = await prisma.accAccount.findUnique({ where: { code }, select: { id: true } });
  if (!account) return [];

  const lines = await prisma.accJournalLine.findMany({
    where: {
      accountId: account.id,
      status: "POSTED",
      partnerId: { not: null },
      ...(to ? { date: { lte: to } } : {}),
    },
    orderBy: [{ date: "asc" }, { entryId: "asc" }, { sortOrder: "asc" }],
    select: {
      id: true,
      entryId: true,
      date: true,
      debit: true,
      credit: true,
      partnerId: true,
      partner: { select: { name: true, branchTag: true } },
    },
  });

  // ใบสำคัญหนึ่งใบอาจมีบรรทัดบัญชีเดียวกันหลายบรรทัด จึงรวมต่อคู่ค้า/ใบสำคัญก่อนทำ FIFO
  const grouped = new Map<string, AgingTransaction>();
  for (const line of lines) {
    if (!line.partnerId || !line.partner) continue;
    const key = `${line.entryId}:${line.partnerId}`;
    const debit = toSatang(line.debit);
    const credit = toSatang(line.credit);
    const amountSatang = kind === "AR" ? debit - credit : credit - debit;
    const current = grouped.get(key);
    if (current) {
      current.amountSatang += amountSatang;
    } else {
      grouped.set(key, {
        id: key,
        partnerId: line.partnerId,
        partnerName: formatPartnerDisplayName(line.partner.name, line.partner.branchTag),
        date: line.date,
        amountSatang,
      });
    }
  }

  return buildAgingRows([...grouped.values()]);
}

export default async function ApArAgingPage({ searchParams }: { searchParams: SearchParams }) {
  await requireSectionPage("ACCOUNTING");

  const from = parseDate(searchParams.from);
  const to = parseDate(searchParams.to, true);
  const name = searchParams.name?.trim() ?? "";
  const rawAmount = searchParams.amount?.trim() ?? "";
  const parsedAmount = rawAmount ? signedInputToSatang(rawAmount) : null;
  const activeTab: "ar" | "ap" = searchParams.tab === "ap" ? "ap" : "ar";

  const allRows = await loadRows(activeTab === "ar" ? "AR" : "AP", to);
  const filters = { from, to, name, amountSatang: parsedAmount };
  const rows = filterRows(allRows, filters);

  function tabHref(tab: "ar" | "ap") {
    const qs = new URLSearchParams();
    qs.set("tab", tab);
    if (searchParams.from) qs.set("from", searchParams.from);
    if (searchParams.to) qs.set("to", searchParams.to);
    if (name) qs.set("name", name);
    if (rawAmount) qs.set("amount", rawAmount);
    return `/accounting/ap-ar-aging?${qs}`;
  }

  return (
    <div>
      <h1 className="mb-1 text-xl font-bold text-gray-900">AP / AR Aging</h1>
      <p className="mb-4 text-sm text-gray-500">รายงานลูกหนี้และเจ้าหนี้จากรายการบัญชีที่ผ่านรายการแล้ว พร้อมวันที่รับชำระหรือจ่ายชำระและยอดคงเหลือ</p>

      <div className="mb-4 flex gap-2 border-b border-gray-200">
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

      <AgingFilterBar from={searchParams.from ?? ""} to={searchParams.to ?? ""} name={name} amount={rawAmount} tab={activeTab} />

      <AgingTable
        title={activeTab === "ar" ? "ลูกหนี้ (AR)" : "เจ้าหนี้ (AP)"}
        partyLabel={activeTab === "ar" ? "ชื่อลูกหนี้" : "ชื่อเจ้าหนี้"}
        settlementLabel={activeTab === "ar" ? "วันที่รับชำระ" : "วันที่จ่ายชำระ"}
        rows={rows}
        tone={activeTab === "ar" ? "blue" : "amber"}
        kind={activeTab}
      />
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
  const headerClass = tone === "blue" ? "bg-blue-50 text-blue-900" : "bg-amber-50 text-amber-900";

  return (
    <section className="overflow-hidden rounded-xl border border-gray-200 bg-white">
      <div className={`flex items-center justify-between px-4 py-3 ${headerClass}`}>
        <h2 className="font-bold">{title}</h2>
        <span className="text-sm font-medium">{rows.length.toLocaleString("th-TH")} รายการ</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[48rem] text-sm">
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50 text-xs text-gray-500">
              <th className="px-4 py-2.5 text-left font-medium">{partyLabel}</th>
              <th className="px-3 py-2.5 text-left font-medium">วันที่เกิดรายการ</th>
              <th className="px-3 py-2.5 text-left font-medium">{settlementLabel}</th>
              <th className="px-4 py-2.5 text-right font-medium">ยอดคงเหลือ</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-4 py-10 text-center text-gray-400">ไม่พบรายการตามเงื่อนไขที่เลือก</td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={row.id} className="border-b border-gray-100 hover:bg-gray-50/60">
                  <td className="px-4 py-2.5 font-medium">
                    <Link href={`/accounting/ap-ar-aging/${kind}/${row.partnerId}`} className="text-brand-700 hover:underline">
                      {row.partnerName}
                    </Link>
                  </td>
                  <td className="px-3 py-2.5 text-gray-600">{formatAccountingDate(row.transactionDate)}</td>
                  <td className="px-3 py-2.5 text-gray-600">{row.settlementDate ? formatAccountingDate(row.settlementDate) : "—"}</td>
                  <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-gray-900">{fmtSatang(row.balanceSatang, { zeroDash: false })}</td>
                </tr>
              ))
            )}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-gray-800 bg-gray-50 font-bold">
              <td colSpan={3} className="px-4 py-3 text-right">รวมยอดคงเหลือ</td>
              <td className="px-4 py-3 text-right tabular-nums">{fmtSatang(total, { zeroDash: false })}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
