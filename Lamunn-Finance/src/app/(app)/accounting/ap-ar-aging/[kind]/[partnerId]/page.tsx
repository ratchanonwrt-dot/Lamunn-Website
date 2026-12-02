import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@lamunn/db-finance";
import { ArrowLeft } from "lucide-react";
import { requireSectionPage } from "@/lib/permissions";
import { formatAccountingDate } from "@/lib/accounting/dateFormat";
import { fmtSatang, toSatang } from "@/lib/accounting/money";
import { formatPartnerDisplayName } from "@/lib/accounting/partnerDisplay";

export const dynamic = "force-dynamic";

const JOURNAL_LABELS: Record<string, string> = {
  GENERAL: "รายวันทั่วไป",
  SALES: "รายวันขาย",
  PURCHASE: "รายวันซื้อ",
  RECEIPT: "รายวันรับเงิน",
  PAYMENT: "รายวันจ่ายเงิน",
  ADJUST: "ปรับปรุง",
  CLOSING: "ปิดบัญชี",
};

export default async function AgingPartnerDetailPage({ params }: { params: { kind: string; partnerId: string } }) {
  await requireSectionPage("ACCOUNTING");
  if (params.kind !== "ar" && params.kind !== "ap") notFound();

  const isAr = params.kind === "ar";
  const code = isAr ? "11310" : "2110";
  const [partner, account] = await Promise.all([
    prisma.accPartner.findUnique({ where: { id: params.partnerId }, select: { name: true, branchTag: true } }),
    prisma.accAccount.findUnique({ where: { code }, select: { id: true } }),
  ]);
  if (!partner || !account) notFound();

  const lines = await prisma.accJournalLine.findMany({
    where: { accountId: account.id, partnerId: params.partnerId, status: "POSTED" },
    orderBy: [{ date: "asc" }, { entryId: "asc" }, { sortOrder: "asc" }],
    select: {
      id: true,
      date: true,
      debit: true,
      credit: true,
      memo: true,
      docNo: true,
      entry: { select: { id: true, entryNo: true, description: true, journalType: true } },
    },
  });

  const grouped = new Map<string, {
    id: string;
    date: Date;
    entryId: string;
    entryNo: string;
    journalType: string;
    description: string;
    memo: string | null;
    docNo: string | null;
    increase: number;
    settlement: number;
  }>();

  for (const line of lines) {
    const debit = toSatang(line.debit);
    const credit = toSatang(line.credit);
    const increase = isAr ? debit : credit;
    const settlement = isAr ? credit : debit;
    const current = grouped.get(line.entry.id);
    if (current) {
      current.increase += increase;
      current.settlement += settlement;
      if (!current.memo && line.memo) current.memo = line.memo;
      if (!current.docNo && line.docNo) current.docNo = line.docNo;
    } else {
      grouped.set(line.entry.id, {
        id: line.entry.id,
        date: line.date,
        entryId: line.entry.id,
        entryNo: line.entry.entryNo,
        journalType: line.entry.journalType,
        description: line.entry.description,
        memo: line.memo,
        docNo: line.docNo,
        increase,
        settlement,
      });
    }
  }

  let running = 0;
  const rows = [...grouped.values()].map((row) => {
    running += row.increase - row.settlement;
    return { ...row, running };
  });
  const partnerName = formatPartnerDisplayName(partner.name, partner.branchTag);
  const returnTo = `/accounting/ap-ar-aging/${params.kind}/${params.partnerId}`;

  return (
    <div>
      <Link href={`/accounting/ap-ar-aging?tab=${params.kind}`} className="mb-4 inline-flex items-center gap-1.5 text-sm text-gray-600 hover:text-brand-700">
        <ArrowLeft size={16} /> กลับไป AP / AR Aging
      </Link>

      <div className="mb-5 rounded-xl border border-gray-200 bg-white p-5">
        <p className="text-xs font-medium text-gray-500">{isAr ? "รายละเอียดลูกหนี้" : "รายละเอียดเจ้าหนี้"}</p>
        <h1 className="mt-1 text-xl font-bold text-gray-900">{partnerName}</h1>
        <div className="mt-3 flex flex-wrap gap-x-8 gap-y-2 text-sm">
          <span className="text-gray-500">จำนวนรายการ <strong className="text-gray-900">{rows.length.toLocaleString("th-TH")}</strong></span>
          <span className="text-gray-500">ยอดคงเหลือ <strong className="text-gray-900">{fmtSatang(running, { zeroDash: false })} บาท</strong></span>
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
        <table className="w-full min-w-[68rem] text-sm">
          <thead>
            <tr className="border-b border-gray-200 bg-gray-50 text-xs text-gray-500">
              <th className="px-4 py-2.5 text-left font-medium">วันที่</th>
              <th className="px-3 py-2.5 text-left font-medium">เลขที่ใบสำคัญ</th>
              <th className="px-3 py-2.5 text-left font-medium">ที่มารายการ</th>
              <th className="px-3 py-2.5 text-right font-medium">{isAr ? "ตั้งลูกหนี้" : "ตั้งเจ้าหนี้"}</th>
              <th className="px-3 py-2.5 text-right font-medium">{isAr ? "รับชำระ" : "จ่ายชำระ"}</th>
              <th className="px-4 py-2.5 text-right font-medium">ยอดคงเหลือ</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={6} className="px-4 py-10 text-center text-gray-400">ยังไม่มีรายการที่ผ่านรายการแล้ว</td></tr>
            ) : rows.map((row) => (
              <tr key={row.id} className="border-b border-gray-100 align-top hover:bg-gray-50/60">
                <td className="whitespace-nowrap px-4 py-2.5 text-gray-600">{formatAccountingDate(row.date)}</td>
                <td className="px-3 py-2.5">
                  <Link href={`/print/journal/${row.entryId}?returnTo=${encodeURIComponent(returnTo)}`} className="font-mono text-xs font-semibold text-brand-700 hover:underline">{row.entryNo}</Link>
                  <div className="mt-0.5 text-xs text-gray-400">{JOURNAL_LABELS[row.journalType] ?? row.journalType}</div>
                </td>
                <td className="px-3 py-2.5 text-gray-700">
                  <div>{row.description}</div>
                  {(row.docNo || row.memo) && <div className="mt-0.5 text-xs text-gray-400">{[row.docNo, row.memo].filter(Boolean).join(" · ")}</div>}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">{fmtSatang(row.increase)}</td>
                <td className="px-3 py-2.5 text-right tabular-nums">{fmtSatang(row.settlement)}</td>
                <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{fmtSatang(row.running, { zeroDash: false })}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-gray-800 bg-gray-50 font-bold">
              <td colSpan={5} className="px-4 py-3 text-right">ยอดคงเหลือสุทธิ</td>
              <td className="px-4 py-3 text-right tabular-nums">{fmtSatang(running, { zeroDash: false })}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
