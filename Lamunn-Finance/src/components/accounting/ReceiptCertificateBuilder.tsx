"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, BookOpenCheck, Printer, Save } from "lucide-react";
import AccountingDateInput from "./AccountingDateInput";
import ReceiptCertificateArtwork from "./ReceiptCertificateArtwork";
import {
  createReceiptCertificateLines,
  receiptCertificateTotalSatang,
  type ReceiptCertificateLine,
} from "@/lib/accounting/receiptCertificate";

const field = "mt-1.5 w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-sm text-gray-900 shadow-sm outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
const compactField = "w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm text-gray-900 outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500";
const label = "text-sm font-medium text-gray-700";

export type ReceiptCertificateInitialData = {
  id: string; docNo: string; companyName: string; claimantName: string; claimantPosition: string;
  periodStart: string; periodEnd: string; approverName: string; lines: ReceiptCertificateLine[];
  journalEntry?: { id: string; entryNo: string; status: string } | null;
};

export default function ReceiptCertificateBuilder({ initialCompanyName, initialData }: { initialCompanyName: string; initialData?: ReceiptCertificateInitialData }) {
  const router = useRouter();
  const [companyName, setCompanyName] = useState(initialData?.companyName ?? initialCompanyName);
  const [lines, setLines] = useState<ReceiptCertificateLine[]>(() => {
    const values = initialData?.lines ?? [];
    return createReceiptCertificateLines().map((blank, index) => values[index] ?? blank);
  });
  const [claimantName, setClaimantName] = useState(initialData?.claimantName ?? "");
  const [claimantPosition, setClaimantPosition] = useState(initialData?.claimantPosition ?? "");
  const [periodStart, setPeriodStart] = useState(initialData?.periodStart ?? "");
  const [periodEnd, setPeriodEnd] = useState(initialData?.periodEnd ?? "");
  const [approverName, setApproverName] = useState(initialData?.approverName ?? "");
  const [saving, setSaving] = useState(false);
  const [orderingPosting, setOrderingPosting] = useState(false);
  const [message, setMessage] = useState("");
  const totalSatang = useMemo(() => receiptCertificateTotalSatang(lines), [lines]);

  function updateLine(id: number, fieldName: keyof Omit<ReceiptCertificateLine, "id">, value: string) {
    setLines((current) => current.map((line) => line.id === id ? { ...line, [fieldName]: value } : line));
  }

  async function saveCertificate(redirectAfterCreate = true): Promise<string | null> {
    setSaving(true); setMessage("");
    try {
      const response = await fetch(`/api/accounting/receipt-certificates${initialData ? `/${initialData.id}` : ""}`, {
        method: initialData ? "PUT" : "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ companyName, lines, claimantName, claimantPosition, periodStart, periodEnd, approverName }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "บันทึกไม่สำเร็จ");
      if (!initialData) {
        if (redirectAfterCreate) router.replace(`/accounting/assistant/receipt-certificate/${result.certificate.id}`);
      } else {
        setMessage("บันทึกการแก้ไขแล้ว");
        router.refresh();
      }
      return result.certificate.id as string;
    } catch (error) { setMessage(error instanceof Error ? error.message : "บันทึกไม่สำเร็จ"); return null; }
    finally { setSaving(false); }
  }

  async function orderPosting() {
    if (initialData?.journalEntry) {
      router.push(`/accounting/journal/${initialData.journalEntry.id}/edit`);
      return;
    }
    if (!periodEnd) {
      setMessage("กรุณาระบุช่อง ถึงวันที่ ก่อนสั่งลงบัญชี");
      return;
    }
    setOrderingPosting(true);
    const certificateId = await saveCertificate(false);
    if (certificateId) router.push(`/accounting/journal/new?receiptCertificateId=${encodeURIComponent(certificateId)}`);
    setOrderingPosting(false);
  }

  return (
    <>
      <style jsx global>{`
        @page { size: A4 portrait; margin: 0; }
        @media print {
          html, body { margin: 0 !important; background: white !important; }
          body * { visibility: hidden !important; }
          #receipt-certificate-print, #receipt-certificate-print * { visibility: visible !important; }
          #receipt-certificate-print { position: absolute !important; inset: 0 auto auto 0 !important; width: 210mm !important; margin: 0 !important; padding: 0 !important; box-shadow: none !important; }
          * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
        }
      `}</style>

      <div className="grid items-start gap-6 2xl:grid-cols-[minmax(560px,0.9fr)_minmax(640px,1.1fr)]">
        <section className="print:hidden overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
          <div className="border-b border-gray-100 bg-gradient-to-r from-brand-50 to-white px-6 py-5">
            <button type="button" onClick={() => router.push('/accounting/assistant/receipt-certificate')} className="mb-3 inline-flex items-center gap-1.5 text-xs font-medium text-gray-500 hover:text-brand-700"><ArrowLeft size={14}/> กลับหน้ารายการ</button>
            <h2 className="text-lg font-bold tracking-tight text-gray-900">{initialData ? `แก้ไข ${initialData.docNo}` : "สร้างใบรับรองใหม่"}</h2>
            <p className="mt-1 text-sm text-gray-500">บันทึกค่าใช้จ่ายกรณีไม่มีใบเสร็จ และพิมพ์เอกสาร A4 ได้ทันที</p>
          </div>
          <div className="p-6">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 pb-4">
            <div>
              <h2 className="font-semibold text-gray-900">ข้อมูลใบรับรอง</h2>
              <p className="mt-1 text-xs text-gray-500">กรอกข้อมูลแล้วแบบฟอร์ม A4 ด้านขวาจะเปลี่ยนทันที</p>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => void orderPosting()} disabled={saving || orderingPosting} className="inline-flex items-center gap-2 rounded-xl border border-brand-200 bg-brand-50 px-4 py-2.5 text-sm font-semibold text-brand-700 shadow-sm hover:bg-brand-100 disabled:opacity-50"><BookOpenCheck size={16}/>{initialData?.journalEntry ? `ดูบัญชี ${initialData.journalEntry.entryNo}` : orderingPosting ? "กำลังเตรียมบัญชี..." : "สั่งลงบัญชีเบิกเงินล่วงหน้า"}</button>
              <button type="button" onClick={() => void saveCertificate()} disabled={saving || orderingPosting} className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-brand-700 disabled:opacity-50"><Save size={16}/>{saving ? "กำลังบันทึก..." : "บันทึกใบรับรอง"}</button>
              <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-2 rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-sm font-semibold text-gray-700 hover:bg-gray-50"><Printer size={16} /> พิมพ์ / PDF</button>
            </div>
          </div>
          {message && <div className={`mb-4 rounded-xl px-4 py-3 text-sm ${message.includes("แล้ว") ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>{message}</div>}

          <label className={label}>
            บจ. / หจก. (ผู้ซื้อ/ผู้รับบริการ)
            <input value={companyName} onChange={(event) => setCompanyName(event.target.value)} maxLength={160} className={field} placeholder="กรอกชื่อบริษัท / ห้างหุ้นส่วนจำกัด" />
          </label>

          <div className="mt-5 overflow-x-auto rounded-xl border border-gray-200">
            <table className="min-w-[850px] w-full border-collapse text-sm">
              <thead className="bg-gray-100 text-gray-700">
                <tr>
                  <th className="w-12 px-2 py-2 text-center font-medium">ลำดับ</th>
                  <th className="w-40 px-2 py-2 text-left font-medium">วัน เดือน ปี</th>
                  <th className="px-2 py-2 text-left font-medium">รายละเอียดรายจ่าย</th>
                  <th className="w-36 px-2 py-2 text-right font-medium">จำนวนเงิน</th>
                  <th className="w-44 px-2 py-2 text-left font-medium">หมายเหตุ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {lines.map((line) => (
                  <tr key={line.id}>
                    <td className="px-2 py-1.5 text-center text-gray-400">{line.id}</td>
                    <td className="px-2 py-1.5"><AccountingDateInput value={line.date} onChange={(date) => updateLine(line.id, "date", date)} placeholder="DD/MM/YYYY" displayFormat="DD/MM/YYYY" ariaLabel={`วันที่รายการ ${line.id}`} className={compactField} /></td>
                    <td className="px-2 py-1.5"><input value={line.detail} onChange={(event) => updateLine(line.id, "detail", event.target.value)} maxLength={240} className={compactField} /></td>
                    <td className="px-2 py-1.5"><input type="number" min="0" step="0.01" value={line.amount} onChange={(event) => updateLine(line.id, "amount", event.target.value)} className={`${compactField} text-right tabular-nums`} /></td>
                    <td className="px-2 py-1.5"><input value={line.note} onChange={(event) => updateLine(line.id, "note", event.target.value)} maxLength={160} className={compactField} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <label className={label}>ชื่อผู้เบิกจ่าย<input value={claimantName} onChange={(event) => setClaimantName(event.target.value)} maxLength={120} className={field} /></label>
            <label className={label}>ตำแหน่ง<input value={claimantPosition} onChange={(event) => setClaimantPosition(event.target.value)} maxLength={120} className={field} /></label>
            <label className={label}>ตั้งแต่วันที่<AccountingDateInput value={periodStart} onChange={setPeriodStart} placeholder="DD/MM/YYYY" displayFormat="DD/MM/YYYY" ariaLabel="ตั้งแต่วันที่" className={field} /></label>
            <label className={label}>ถึงวันที่<AccountingDateInput value={periodEnd} onChange={setPeriodEnd} placeholder="DD/MM/YYYY" displayFormat="DD/MM/YYYY" ariaLabel="ถึงวันที่" className={field} /></label>
            <label className={`${label} sm:col-span-2`}>ชื่อผู้อนุมัติ<input value={approverName} onChange={(event) => setApproverName(event.target.value)} maxLength={120} className={field} /></label>
          </div>
          </div>
        </section>

        <section>
          <div className="print:hidden mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-gray-800">ตัวอย่างใบรับรองแทนใบเสร็จรับเงิน</h2>
            <span className="rounded-full bg-gray-100 px-2.5 py-1 text-[11px] text-gray-500">A4 แนวตั้ง</span>
          </div>
          <div className="overflow-auto rounded-xl bg-gray-100 p-3 print:overflow-visible print:rounded-none print:bg-white print:p-0">
            <div id="receipt-certificate-print" className="mx-auto w-[210mm] shadow-sm print:shadow-none">
              <ReceiptCertificateArtwork
                docNo={initialData?.docNo}
                companyName={companyName}
                lines={lines}
                totalSatang={totalSatang}
                claimantName={claimantName}
                claimantPosition={claimantPosition}
                periodStart={periodStart}
                periodEnd={periodEnd}
                approverName={approverName}
              />
            </div>
          </div>
        </section>
      </div>
    </>
  );
}
