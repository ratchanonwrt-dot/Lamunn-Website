import { notFound } from "next/navigation";
import { prisma } from "@lamunn/db-finance";
import ReceiptCertificateBuilder from "@/components/accounting/ReceiptCertificateBuilder";
import { requireSectionPage } from "@/lib/permissions";
import { getAllSettings } from "@/lib/settings";
export const dynamic = "force-dynamic";
type StoredLine = { expenseDate: Date | null; detail: string; amountSatang: number; note: string | null };
type StoredCertificate = { id: string; docNo: string; companyName: string; claimantName: string; claimantPosition: string | null; periodStart: Date | null; periodEnd: Date | null; approverName: string | null; lines: StoredLine[] };
type LinkedJournal = { id: string; entryNo: string; status: string };
const dateInput = (value: Date | null) => value ? value.toISOString().slice(0, 10) : "";
export default async function ReceiptCertificateDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requireSectionPage("ACCOUNTING"); const { id } = await params;
  const [settings, item, journalEntry] = await Promise.all([
    getAllSettings(),
    (prisma as any).accReceiptCertificate.findUnique({ where: { id }, include: { lines: { orderBy: { sortOrder: "asc" } } } }) as Promise<StoredCertificate | null>,
    prisma.accJournalEntry.findFirst({ where: { sourceType: "RECEIPT_CERTIFICATE", sourceKey: id }, select: { id: true, entryNo: true, status: true } }) as Promise<LinkedJournal | null>,
  ]); if (!item) notFound();
  return <ReceiptCertificateBuilder initialCompanyName={settings.companyName || "บริษัท ยอนเดอร์ บิลเลี่ยน จำกัด"} initialData={{ id: item.id, docNo: item.docNo, companyName: item.companyName, claimantName: item.claimantName, claimantPosition: item.claimantPosition || "", periodStart: dateInput(item.periodStart), periodEnd: dateInput(item.periodEnd), approverName: item.approverName || "", journalEntry, lines: item.lines.map((line, index) => ({ id: index + 1, date: dateInput(line.expenseDate), detail: line.detail, amount: (line.amountSatang / 100).toFixed(2), note: line.note || "" })) }}/>;
}
