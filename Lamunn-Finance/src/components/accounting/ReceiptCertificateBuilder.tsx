"use client";

import { useMemo, useState } from "react";
import { Printer } from "lucide-react";
import ReceiptCertificateArtwork from "./ReceiptCertificateArtwork";
import {
  createReceiptCertificateLines,
  receiptCertificateTotalSatang,
  type ReceiptCertificateLine,
} from "@/lib/accounting/receiptCertificate";

const field = "mt-1 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500";
const compactField = "w-full rounded-md border border-gray-300 bg-white px-2 py-1.5 text-sm text-gray-900 outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500";
const label = "text-sm font-medium text-gray-700";

export default function ReceiptCertificateBuilder({ initialCompanyName }: { initialCompanyName: string }) {
  const [companyName, setCompanyName] = useState(initialCompanyName);
  const [lines, setLines] = useState<ReceiptCertificateLine[]>(createReceiptCertificateLines);
  const [claimantName, setClaimantName] = useState("");
  const [claimantPosition, setClaimantPosition] = useState("");
  const [periodStart, setPeriodStart] = useState("");
  const [periodEnd, setPeriodEnd] = useState("");
  const [approverName, setApproverName] = useState("");
  const totalSatang = useMemo(() => receiptCertificateTotalSatang(lines), [lines]);

  function updateLine(id: number, fieldName: keyof Omit<ReceiptCertificateLine, "id">, value: string) {
    setLines((current) => current.map((line) => line.id === id ? { ...line, [fieldName]: value } : line));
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
        <section className="print:hidden rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 pb-4">
            <div>
              <h2 className="font-semibold text-gray-900">ข้อมูลใบรับรอง</h2>
              <p className="mt-1 text-xs text-gray-500">กรอกข้อมูลแล้วแบบฟอร์ม A4 ด้านขวาจะเปลี่ยนทันที</p>
            </div>
            <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700">
              <Printer size={16} /> พิมพ์ / บันทึก PDF
            </button>
          </div>

          <label className={label}>
            บจ. / หจก. (ผู้ซื้อ/ผู้รับบริการ)
            <input value={companyName} onChange={(event) => setCompanyName(event.target.value)} maxLength={160} className={field} placeholder="กรอกชื่อบริษัท / ห้างหุ้นส่วนจำกัด" />
          </label>

          <div className="mt-5 overflow-x-auto rounded-lg border border-gray-200">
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
                    <td className="px-2 py-1.5"><input type="date" value={line.date} onChange={(event) => updateLine(line.id, "date", event.target.value)} className={compactField} /></td>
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
            <label className={label}>ตั้งแต่วันที่<input type="date" value={periodStart} onChange={(event) => setPeriodStart(event.target.value)} className={field} /></label>
            <label className={label}>ถึงวันที่<input type="date" value={periodEnd} onChange={(event) => setPeriodEnd(event.target.value)} className={field} /></label>
            <label className={`${label} sm:col-span-2`}>ชื่อผู้อนุมัติ<input value={approverName} onChange={(event) => setApproverName(event.target.value)} maxLength={120} className={field} /></label>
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
