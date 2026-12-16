import { bahtTextFromSatang } from "@/lib/accounting/bahtText";
import { fmtSatang, signedInputToSatang } from "@/lib/accounting/money";
import {
  formatReceiptCertificateDate,
  type ReceiptCertificateLine,
} from "@/lib/accounting/receiptCertificate";

export default function ReceiptCertificateArtwork({
  docNo,
  companyName,
  lines,
  totalSatang,
  claimantName,
  claimantPosition,
  periodStart,
  periodEnd,
  approverName,
}: {
  docNo?: string;
  companyName: string;
  lines: ReceiptCertificateLine[];
  totalSatang: number;
  claimantName: string;
  claimantPosition: string;
  periodStart: string;
  periodEnd: string;
  approverName: string;
}) {
  const displayCompany = companyName.trim() || "ชื่อบริษัท / ห้างหุ้นส่วนจำกัด";

  return (
    <article className="box-border min-h-[297mm] w-[210mm] bg-white px-[14mm] py-[12mm] [font-family:Tahoma,'Noto_Sans_Thai',sans-serif] text-[10px] leading-relaxed text-[#181818]">
      <header className="relative border-b-2 border-black pb-3 text-center">
        <h1 className="text-[20px] font-bold tracking-[0.02em]">ใบรับรองแทนใบเสร็จรับเงิน</h1>
        <p className="mt-1 text-[9px] text-gray-600">RECEIPT CERTIFICATE</p>
        {docNo && <p className="absolute bottom-3 right-0 text-[9px] font-semibold">เลขที่ {docNo}</p>}
      </header>

      <div className="mt-5 grid grid-cols-[72px_1fr_112px] items-end gap-2 text-[11px]">
        <span>บจ. / หจก.</span>
        <span className="border-b border-dotted border-black px-1 pb-0.5">{displayCompany}</span>
        <span className="text-center text-[10px]">(ผู้ซื้อ/ผู้รับบริการ)</span>
      </div>

      <table className="mt-4 w-full table-fixed border-collapse text-[10px] leading-snug">
        <colgroup>
          <col className="w-[14%]" />
          <col className="w-[54%]" />
          <col className="w-[15%]" />
          <col className="w-[17%]" />
        </colgroup>
        <thead>
          <tr className="h-[8mm] bg-[#ececec] text-center text-[10.5px]">
            <th className="border border-black font-semibold">วัน เดือน ปี</th>
            <th className="border border-black font-semibold">รายละเอียดรายจ่าย</th>
            <th className="border border-black font-semibold">จำนวนเงิน (บาท)</th>
            <th className="border border-black font-semibold">หมายเหตุ</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => {
            const amount = Math.max(0, signedInputToSatang(line.amount));
            return (
              <tr key={line.id} className="h-[5.2mm] align-middle even:bg-[#fafafa]">
                <td className="border-x border-b border-[#777] px-1.5 text-center">{formatReceiptCertificateDate(line.date) || "\u00a0"}</td>
                <td className="border-x border-b border-[#777] px-1.5">{line.detail || "\u00a0"}</td>
                <td className="border-x border-b border-[#777] px-1.5 text-right tabular-nums">{amount ? fmtSatang(amount, { zeroDash: false }) : "\u00a0"}</td>
                <td className="border-x border-b border-[#777] px-1.5">{line.note || "\u00a0"}</td>
              </tr>
            );
          })}
          <tr className="h-[9mm] bg-[#e5e5e5] text-[11px]">
            <td colSpan={2} className="border border-y-[3px] border-black px-2">
              <div className="grid grid-cols-[1fr_auto] items-center gap-3">
                <span className="text-center">( {bahtTextFromSatang(totalSatang)} )</span>
                <span className="font-semibold">รวมทั้งสิ้น</span>
              </div>
            </td>
            <td className="border border-y-[3px] border-black px-1 text-right font-semibold tabular-nums">{fmtSatang(totalSatang, { zeroDash: false })}</td>
            <td className="border border-y-[3px] border-black bg-white">&nbsp;</td>
          </tr>
        </tbody>
      </table>

      <section className="mt-5 text-[10px] leading-7">
        <div className="grid grid-cols-[58px_1fr_108px_1fr] items-end gap-2 text-[12px]">
          <span>ข้าพเจ้า</span>
          <span className="min-h-6 border-b border-dotted border-black px-1">{claimantName}</span>
          <span>(ผู้เบิกจ่าย) ตำแหน่ง</span>
          <span className="min-h-6 border-b border-dotted border-black px-1">{claimantPosition}</span>
        </div>
        <p>ขอรับรองว่า รายจ่ายข้างต้นนี้ไม่อาจเรียกเก็บใบเสร็จรับเงินจากผู้รับได้ และข้าพเจ้าได้จ่ายไปในงานของทาง</p>
        <div className="grid grid-cols-[145px_1fr_62px_110px_52px_110px] items-end gap-2">
          <span>บริษัท/ห้างหุ้นส่วนจำกัด</span>
          <span className="min-h-6 border-b border-dotted border-black px-1">{displayCompany}</span>
          <span>ตั้งแต่วันที่</span>
          <span className="min-h-6 border-b border-dotted border-black px-1 text-center">{formatReceiptCertificateDate(periodStart)}</span>
          <span>ถึงวันที่</span>
          <span className="min-h-6 border-b border-dotted border-black px-1 text-center">{formatReceiptCertificateDate(periodEnd)}</span>
        </div>
      </section>

      <section className="ml-auto mt-8 w-[50%] space-y-8 text-[11px]">
        <div className="grid grid-cols-[44px_1fr_78px] items-end gap-2">
          <span className="text-center">ลงชื่อ</span>
          <span className="min-h-6 border-b border-dotted border-black px-1 text-center">{claimantName}</span>
          <span>(ผู้เบิกจ่าย)</span>
        </div>
        <div className="grid grid-cols-[44px_1fr_78px] items-end gap-2">
          <span className="text-center">ลงชื่อ</span>
          <span className="min-h-6 border-b border-dotted border-black px-1 text-center">{approverName}</span>
          <span>(ผู้อนุมัติ)</span>
        </div>
      </section>
    </article>
  );
}
