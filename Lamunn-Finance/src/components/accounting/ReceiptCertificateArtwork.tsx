import { bahtTextFromSatang } from "@/lib/accounting/bahtText";
import { fmtSatang, signedInputToSatang } from "@/lib/accounting/money";
import {
  formatReceiptCertificateDate,
  type ReceiptCertificateLine,
} from "@/lib/accounting/receiptCertificate";

export default function ReceiptCertificateArtwork({
  companyName,
  lines,
  totalSatang,
  claimantName,
  claimantPosition,
  periodStart,
  periodEnd,
  approverName,
}: {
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
    <article className="box-border min-h-[297mm] w-[210mm] bg-white px-[12mm] py-[10mm] [font-family:Arial,sans-serif] text-[10px] leading-normal text-black">
      <h1 className="text-center text-[18px] font-bold">ใบรับรองแทนใบเสร็จรับเงิน</h1>

      <div className="mt-5 grid grid-cols-[76px_1fr_118px] items-end gap-2 text-[11px]">
        <span>บจ. / หจก.</span>
        <span className="border-b border-dotted border-black px-1 pb-0.5">{displayCompany}</span>
        <span className="text-center text-[10px]">(ผู้ซื้อ/ผู้รับบริการ)</span>
      </div>

      <table className="mt-4 w-full table-fixed border-collapse text-[10px]">
        <colgroup>
          <col className="w-[14%]" />
          <col className="w-[54%]" />
          <col className="w-[15%]" />
          <col className="w-[17%]" />
        </colgroup>
        <thead>
          <tr className="h-[7mm] bg-[#d8d8d8] text-center text-[11px]">
            <th className="border border-b-2 border-black font-normal">วัน เดือน ปี</th>
            <th className="border border-b-2 border-black font-normal">รายละเอียดรายจ่าย</th>
            <th className="border border-b-2 border-black font-normal">จำนวนเงิน</th>
            <th className="border border-b-2 border-black font-normal">หมายเหตุ</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => {
            const amount = Math.max(0, signedInputToSatang(line.amount));
            return (
              <tr key={line.id} className="h-[5mm] align-middle">
                <td className="border-x border-black px-1 text-center">{formatReceiptCertificateDate(line.date) || "\u00a0"}</td>
                <td className="border-x border-black px-1">{line.detail || "\u00a0"}</td>
                <td className="border-x border-black px-1 text-right tabular-nums">{amount ? fmtSatang(amount, { zeroDash: false }) : "\u00a0"}</td>
                <td className="border-x border-black px-1">{line.note || "\u00a0"}</td>
              </tr>
            );
          })}
          <tr className="h-[8mm] bg-[#d8d8d8] text-[11px]">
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

      <section className="mt-4 text-[10px] leading-7">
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

      <section className="ml-auto mt-7 w-[48%] space-y-7 text-[11px]">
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
