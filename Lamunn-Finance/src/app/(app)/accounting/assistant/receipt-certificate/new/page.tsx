import ReceiptCertificateBuilder from "@/components/accounting/ReceiptCertificateBuilder";
import { requireSectionPage } from "@/lib/permissions";
import { getAllSettings } from "@/lib/settings";
export const dynamic = "force-dynamic";
export default async function NewReceiptCertificatePage() { await requireSectionPage("ACCOUNTING"); const settings = await getAllSettings(); return <ReceiptCertificateBuilder initialCompanyName={settings.companyName || "บริษัท ยอนเดอร์ บิลเลี่ยน จำกัด"}/>; }
