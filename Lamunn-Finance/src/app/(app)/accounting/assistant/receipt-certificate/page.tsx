import Link from "next/link";
import { FileText, Plus, ReceiptText } from "lucide-react";
import { prisma } from "@lamunn/db-finance";
import { requireSectionPage } from "@/lib/permissions";
import { fmtSatang } from "@/lib/accounting/money";

export const dynamic = "force-dynamic";
type CertificateLine = { amountSatang: number };
type Certificate = { id: string; docNo: string; companyName: string; claimantName: string; periodStart: Date | null; periodEnd: Date | null; createdAt: Date; lines: CertificateLine[] };

export default async function ReceiptCertificatePage() {
  await requireSectionPage("ACCOUNTING");
  const certificates = await (prisma as any).accReceiptCertificate.findMany({ include: { lines: { orderBy: { sortOrder: "asc" } } }, orderBy: { createdAt: "desc" } }) as Certificate[];
  const grandTotal = certificates.reduce((sum, item) => sum + item.lines.reduce((lineSum, line) => lineSum + line.amountSatang, 0), 0);
  const thaiDate = (value: Date | null) => value ? new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(value) : "ไม่ระบุ";
  return <div className="space-y-6">
    <header className="flex flex-wrap items-start justify-between gap-4"><div><h1 className="text-2xl font-bold tracking-tight text-gray-950">ใบรับรองแทนใบเสร็จรับเงิน</h1><p className="mt-1.5 text-sm leading-6 text-gray-500">บันทึกค่าใช้จ่ายกรณีไม่มีใบเสร็จ เปิดตรวจย้อนหลัง และพิมพ์เอกสาร A4 รายใบ</p></div><Link href="/accounting/assistant/receipt-certificate/new" className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-brand-700"><Plus size={18}/> เพิ่มใบรับรอง</Link></header>
    <section className="grid gap-4 sm:grid-cols-2"><div className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm"><div className="flex items-center gap-3"><span className="rounded-xl bg-brand-50 p-2.5 text-brand-700"><ReceiptText size={22}/></span><div><p className="text-sm text-gray-500">ใบรับรองทั้งหมด</p><p className="mt-0.5 text-2xl font-bold text-gray-950">{certificates.length.toLocaleString("th-TH")} ใบ</p></div></div></div><div className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm"><p className="text-sm text-gray-500">ยอดค่าใช้จ่ายรวม</p><p className="mt-1 text-2xl font-bold tabular-nums text-gray-950">{fmtSatang(grandTotal, { zeroDash: false })} <span className="text-sm font-medium text-gray-500">บาท</span></p></div></section>
    <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm"><div className="border-b border-gray-100 px-5 py-4"><h2 className="font-semibold text-gray-900">รายการใบรับรอง</h2></div>
      {certificates.length ? <div className="divide-y divide-gray-100">{certificates.map((item) => { const total = item.lines.reduce((sum, line) => sum + line.amountSatang, 0); return <Link key={item.id} href={`/accounting/assistant/receipt-certificate/${item.id}`} className="grid gap-3 px-5 py-4 transition hover:bg-brand-50/40 sm:grid-cols-[160px_1fr_190px_150px] sm:items-center"><div><p className="font-semibold text-brand-700">{item.docNo}</p><p className="mt-0.5 text-xs text-gray-400">{item.lines.length} รายการ</p></div><div><p className="font-medium text-gray-900">{item.claimantName || "ไม่ระบุชื่อผู้เบิก"}</p><p className="mt-0.5 truncate text-xs text-gray-500">{item.companyName}</p></div><p className="text-sm text-gray-600">{thaiDate(item.periodStart)} – {thaiDate(item.periodEnd)}</p><p className="text-right font-semibold tabular-nums text-gray-900">{fmtSatang(total, { zeroDash: false })} บาท</p></Link>; })}</div> : <div className="px-6 py-16 text-center"><FileText className="mx-auto text-gray-300" size={40}/><p className="mt-3 font-medium text-gray-700">ยังไม่มีใบรับรอง</p><p className="mt-1 text-sm text-gray-400">กด “เพิ่มใบรับรอง” เพื่อเริ่มบันทึกรายการแรก</p></div>}
    </section>
  </div>;
}
