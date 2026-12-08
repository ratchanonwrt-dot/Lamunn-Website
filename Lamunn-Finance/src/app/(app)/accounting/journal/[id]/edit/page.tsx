import Link from "next/link";
import { prisma } from "@lamunn/db-finance";
import { getBranchOptions, getEntrySuggestions, getPartnerOptions, getPostableAccounts } from "@/lib/accounting/refData";
import { requireSectionPage } from "@/lib/permissions";
import JournalEntryForm from "@/components/accounting/JournalEntryForm";
import { parseJournalTaxMetadata } from "@/lib/accounting/journalWht";

export const dynamic = "force-dynamic";

export default async function EditJournalEntryPage({ params }: { params: { id: string } }) {
  await requireSectionPage("ACCOUNTING", "edit");

  const [entry, accounts, branches, partners, suggestions] = await Promise.all([
    prisma.accJournalEntry.findUnique({
      where: { id: params.id },
      include: { lines: { orderBy: { sortOrder: "asc" } } },
    }),
    getPostableAccounts(),
    getBranchOptions(),
    getPartnerOptions().then((all) => all.filter((p) => p.isActive)),
    getEntrySuggestions(),
  ]);

  if (!entry) {
    return (
      <div className="rounded-xl border border-dashed border-gray-300 bg-white px-6 py-10 text-center">
        <p className="text-sm font-medium text-gray-700">ไม่พบใบสำคัญนี้</p>
        <Link href="/accounting/journal" className="mt-1 inline-block text-sm text-brand-700 underline">
          กลับไปสมุดรายวัน
        </Link>
      </div>
    );
  }

  if (entry.status !== "DRAFT") {
    return (
      <div className="rounded-xl border border-dashed border-gray-300 bg-white px-6 py-10 text-center">
        <p className="text-sm font-medium text-gray-700">
          ใบสำคัญ {entry.entryNo} {entry.status === "POSTED" ? "ผ่านรายการแล้ว" : "ถูกยกเลิกแล้ว"} — แก้ไขไม่ได้
        </p>
        <p className="mt-1 text-sm text-gray-500">แก้ไขได้เฉพาะใบสำคัญที่ยังเป็นร่าง ถ้าต้องแก้ยอด ให้ยกเลิกใบนี้แล้วคีย์ใหม่แทน</p>
        <Link href="/accounting/journal" className="mt-3 inline-block text-sm text-brand-700 underline">
          กลับไปสมุดรายวัน
        </Link>
      </div>
    );
  }

  const descSuggestions = suggestions.descriptions;
  const memoSuggestions = suggestions.memos;
  const taxMetadata = parseJournalTaxMetadata(entry.taxMetadata);
  const linkedPurchaseInvoice = entry.journalType === "PURCHASE" ? await prisma.accPurchaseTaxInvoice.findFirst({
    where: { entryId: entry.id, voided: false },
    select: { id: true, claimPeriod: true },
  }) : null;
  const linkedPayment = entry.journalType === "PURCHASE" ? await prisma.accJournalEntry.findFirst({
    where: { sourceType: { in: ["PV_SETTLEMENT", "PURCHASE_TAX_PAYMENT", "PURCHASE_PAYMENT_TAB"] }, sourceKey: entry.id, status: { not: "VOID" } },
    include: { lines: { orderBy: { sortOrder: "asc" } } },
  }) : null;
  const linkedPaymentTaxMetadata = parseJournalTaxMetadata(linkedPayment?.taxMetadata);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="mb-1 text-xl font-bold text-gray-900">แก้ไขใบสำคัญร่าง {entry.entryNo}</h1>
          <p className="text-sm text-gray-500">แก้แล้วยังเป็นร่างเหมือนเดิม จนกว่าจะกดผ่านรายการ — เดบิตต้องเท่ากับเครดิตจึงจะบันทึกได้</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href={`/print/journal/${entry.id}`}
            target="_blank"
            className="rounded-lg border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            พิมพ์ PV
          </Link>
          {linkedPayment && (
            <Link
              href={`/print/journal/${linkedPayment.id}`}
              target="_blank"
              className="rounded-lg border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              พิมพ์ PY
            </Link>
          )}
        </div>
      </div>
      <JournalEntryForm
        mode="edit"
        entryId={entry.id}
        accounts={accounts.map((a) => ({ id: a.id, code: a.code, nameTh: a.nameTh, type: a.type, vatRole: a.vatRole }))}
        branches={branches}
        partners={partners}
        defaultDate={entry.date.toISOString().slice(0, 10)}
        descSuggestions={descSuggestions}
        memoSuggestions={memoSuggestions}
        initial={{
          date: entry.date.toISOString().slice(0, 10),
          journalType: entry.journalType,
          sourceType: entry.sourceType,
          description: entry.description,
          includeTaxReport: Boolean(linkedPurchaseInvoice) || entry.sourceType === "AI_AUTOKEY" || entry.sourceType === "MANUAL_TAX",
          taxReportLocked: Boolean(linkedPurchaseInvoice),
          whtTaxReview: taxMetadata.wht ?? null,
          claimPeriod: linkedPurchaseInvoice?.claimPeriod?.toISOString().slice(0, 7) ?? taxMetadata.claimPeriod ?? entry.date.toISOString().slice(0, 7),
          settlesEntryId: ["PV_SETTLEMENT", "PURCHASE_TAX_PAYMENT", "PURCHASE_PAYMENT_TAB"].includes(entry.sourceType ?? "") ? entry.sourceKey : null,
          linkedPayment: linkedPayment ? {
            id: linkedPayment.id,
            entryNo: linkedPayment.entryNo,
            date: linkedPayment.date.toISOString().slice(0, 10),
            status: linkedPayment.status,
            whtTaxReview: linkedPaymentTaxMetadata.wht ?? null,
            lines: linkedPayment.lines.map((line) => ({
              accountId: line.accountId,
              debit: Number(line.debit) ? String(Number(line.debit)) : "",
              credit: Number(line.credit) ? String(Number(line.credit)) : "",
              branchId: line.branchId ?? "",
              partnerId: line.partnerId ?? "",
              memo: line.memo ?? "",
              docNo: line.docNo ?? "",
            })),
          } : null,
          lines: entry.lines.map((l) => ({
            accountId: l.accountId,
            debit: Number(l.debit) ? String(Number(l.debit)) : "",
            credit: Number(l.credit) ? String(Number(l.credit)) : "",
            branchId: l.branchId ?? "",
            partnerId: l.partnerId ?? "",
            memo: l.memo ?? "",
            docNo: l.docNo ?? "",
          })),
        }}
      />
    </div>
  );
}
