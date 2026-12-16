import ReceiptCertificateBuilder from "@/components/accounting/ReceiptCertificateBuilder";
import { requireSectionPage } from "@/lib/permissions";
import { getAllSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

export default async function ReceiptCertificatePage() {
  await requireSectionPage("ACCOUNTING");
  const settings = await getAllSettings();

  return (
    <div>
      <div className="mb-5">
        <h1 className="text-xl font-bold text-gray-900">ใบรับรองแทนใบเสร็จรับเงิน</h1>
        <p className="mt-1 text-sm text-gray-500">จัดทำรายการรายจ่ายที่ไม่สามารถเรียกใบเสร็จรับเงินได้ พร้อมพิมพ์หรือบันทึกเป็น PDF ขนาด A4</p>
      </div>
      <ReceiptCertificateBuilder initialCompanyName={settings.companyName || "บริษัท ยอนเดอร์ บิลเลี่ยน จำกัด"} />
    </div>
  );
}
