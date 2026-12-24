import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { prisma } from "@lamunn/db-finance";
import { getBranchOptions, getEntrySuggestions, getPartnerOptions, getPostableAccounts } from "@/lib/accounting/refData";
import { requireSectionPage } from "@/lib/permissions";
import JournalEntryForm from "@/components/accounting/JournalEntryForm";
import { inferJournalWhtReview, journalWhtReviewFromCertificate, parseJournalTaxMetadata } from "@/lib/accounting/journalWht";
import { normalizeJournalTaxDocumentNo } from "@/lib/accounting/journalTaxInvoiceDate";

export const dynamic = "force-dynamic";

export default async function EditJournalEntryPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { ledger?: string };
}) {
  const ledgerHref = typeof searchParams.ledger === "string"
    ? `/accounting/ledger?${new URLSearchParams(searchParams.ledger)}`
    : null;
  await requireSectionPage("ACCOUNTING", ledgerHref ? "view" : "edit");

  const [entry, accounts, branches, partners, suggestions] = await Promise.all([
    prisma.accJournalEntry.findUnique({
      where: { id: params.id },
      include: { lines: { orderBy: { sortOrder: "asc" }, include: { account: { select: { code: true, type: true, vatRole: true } } } } },
    }),
    getPostableAccounts(),
    getBranchOptions(),
    getPartnerOptions().then((all) => all.filter((p) => p.isActive)),
    getEntrySuggestions(),
  ]);

  if (!entry || (ledgerHref && entry.status !== "POSTED")) {
    return (
      <div className="rounded-xl border border-dashed border-gray-300 bg-white px-6 py-10 text-center">
        <p className="text-sm font-medium text-gray-700">ไม่พบใบสำคัญนี้</p>
        <Link href={ledgerHref ?? "/accounting/journal"} className="mt-1 inline-block text-sm text-brand-700 underline">
          {ledgerHref ? "กลับไปบัญชีแยกประเภท" : "กลับไปสมุดรายวัน"}
        </Link>
      </div>
    );
  }

  const linkedPayment = entry.journalType === "PURCHASE" || entry.journalType === "SALES" ? await prisma.accJournalEntry.findFirst({
    where: { sourceType: { in: ["PV_SETTLEMENT", "PURCHASE_TAX_PAYMENT", "PURCHASE_PAYMENT_TAB", "SALES_RECEIPT_TAB"] }, sourceKey: entry.id, status: ledgerHref ? "POSTED" : { not: "VOID" } },
    include: { lines: { orderBy: { sortOrder: "asc" }, include: { account: { select: { code: true, type: true, vatRole: true } } } } },
  }) : null;

  const descSuggestions = suggestions.descriptions;
  const memoSuggestions = suggestions.memos;
  const taxMetadata = parseJournalTaxMetadata(entry.taxMetadata);
  const linkedPurchaseInvoice = entry.journalType === "PURCHASE" ? await prisma.accPurchaseTaxInvoice.findFirst({
    where: { entryId: entry.id, voided: false },
    select: { id: true, invoiceDate: true, claimPeriod: true },
  }) : null;
  const linkedPaymentTaxMetadata = parseJournalTaxMetadata(linkedPayment?.taxMetadata);
  const [entryCertificates, linkedCertificates] = await Promise.all([
    prisma.accWhtCertificate.findMany({ where: { entryId: entry.id, voided: false }, orderBy: { createdAt: "asc" } }),
    linkedPayment ? prisma.accWhtCertificate.findMany({ where: { entryId: linkedPayment.id, voided: false }, orderBy: { createdAt: "asc" } }) : [],
  ]);
  const entryCertificateReviews = entryCertificates.map(journalWhtReviewFromCertificate).filter((item): item is NonNullable<typeof item> => Boolean(item));
  const linkedCertificateReviews = linkedCertificates.map(journalWhtReviewFromCertificate).filter((item): item is NonNullable<typeof item> => Boolean(item));
  const inferredEntryReview = inferJournalWhtReview(entry);
  const inferredLinkedReview = linkedPayment ? inferJournalWhtReview(linkedPayment) : null;
  const entryWhtReviews = taxMetadata.whtItems?.length
    ? taxMetadata.whtItems
    : taxMetadata.pendingWhtItems?.length
      ? taxMetadata.pendingWhtItems
      : entryCertificateReviews.length
        ? entryCertificateReviews
        : inferredEntryReview
          ? [inferredEntryReview]
          : [];
  const linkedWhtReviews = linkedPaymentTaxMetadata.whtItems?.length
    ? linkedPaymentTaxMetadata.whtItems
    : linkedPaymentTaxMetadata.pendingWhtItems?.length
      ? linkedPaymentTaxMetadata.pendingWhtItems
    : linkedCertificateReviews.length
        ? linkedCertificateReviews
        : inferredLinkedReview
          ? [inferredLinkedReview]
          : [];
  const certificateEntry = linkedPayment ?? entry;
  const canSyncWhtCertificate = !ledgerHref && certificateEntry.status === "POSTED"
    && Boolean((linkedPayment ? linkedWhtReviews : entryWhtReviews).length);

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="mb-1 text-xl font-bold text-gray-900">{entry.status === "DRAFT" ? "แก้ไขใบสำคัญร่าง" : "ดูรายละเอียดใบสำคัญ"} {entry.entryNo}</h1>
            {entry.status !== "DRAFT" && <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${entry.status === "POSTED" ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"}`}>{entry.status === "POSTED" ? "ผ่านรายการแล้ว" : "ยกเลิกแล้ว"}</span>}
          </div>
          <p className="text-sm text-gray-500">{entry.status === "DRAFT" ? "แก้แล้วยังเป็นร่างเหมือนเดิม จนกว่าจะกดผ่านรายการ — เดบิตต้องเท่ากับเครดิตจึงจะบันทึกได้" : linkedPayment?.status === "POSTED" ? entry.journalType === "SALES" ? "ดูข้อมูล SV, ภาษีขาย, การรับชำระ RV และภาษีถูกหัก ณ ที่จ่ายได้ครบทุกแท็บ" : "ดูข้อมูล PV, ภาษี, การชำระ PY และภาษีหัก ณ ที่จ่ายได้ครบทุกแท็บ" : entry.journalType === "SALES" ? "SV ผ่านรายการแล้ว — เมื่อทราบวันรับเงินให้คีย์การรับชำระในแท็บ 3" : "PV ผ่านรายการแล้ว — เมื่อทราบวันจ่ายให้คีย์การชำระในแท็บ 3"}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href={ledgerHref ?? `/accounting/journal?year=${entry.date.getUTCFullYear()}&month=${entry.date.getUTCMonth() + 1}`}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            <ArrowLeft size={16} aria-hidden="true" /> ย้อนกลับ
          </Link>
          <Link
            href={`/print/journal/${entry.id}`}
            target="_blank"
            className="rounded-lg border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            พิมพ์ {entry.journalType === "PAYMENT" ? "PY" : entry.journalType === "RECEIPT" ? "RV" : entry.journalType === "SALES" ? "SV" : "PV"}
          </Link>
          {linkedPayment && (
            <Link
              href={`/print/journal/${linkedPayment.id}`}
              target="_blank"
              className="rounded-lg border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              พิมพ์ {linkedPayment.journalType === "RECEIPT" ? "RV" : "PY"}
            </Link>
          )}
        </div>
      </div>
      <JournalEntryForm
        key={`${entry.id}:${entry.updatedAt.toISOString()}:${entry.journalType}`}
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
          whtTaxReviews: entryWhtReviews,
          whtTaxReview: entryWhtReviews[0] ?? null,
          whtCertificates: (linkedCertificates.length ? linkedCertificates : entryCertificates).map((certificate) => ({ id: certificate.id, docNo: certificate.docNo, formType: certificate.formType })),
          whtCertificate: (linkedCertificates[0] ?? entryCertificates[0]) ? { id: (linkedCertificates[0] ?? entryCertificates[0]).id, docNo: (linkedCertificates[0] ?? entryCertificates[0]).docNo, formType: (linkedCertificates[0] ?? entryCertificates[0]).formType } : null,
          whtCertificateEntryId: linkedPayment?.id ?? entry.id,
          canSyncWhtCertificate,
          taxInvoiceDate: linkedPurchaseInvoice?.invoiceDate.toISOString().slice(0, 10) ?? taxMetadata.invoiceDate ?? entry.date.toISOString().slice(0, 10),
          claimPeriod: linkedPurchaseInvoice?.claimPeriod?.toISOString().slice(0, 7) ?? taxMetadata.claimPeriod ?? entry.date.toISOString().slice(0, 7),
          settlesEntryId: ["PV_SETTLEMENT", "PURCHASE_TAX_PAYMENT", "PURCHASE_PAYMENT_TAB"].includes(entry.sourceType ?? "") ? entry.sourceKey : null,
          linkedPayment: linkedPayment ? {
            id: linkedPayment.id,
            entryNo: linkedPayment.entryNo,
            date: linkedPayment.date.toISOString().slice(0, 10),
            status: linkedPayment.status,
            whtTaxReviews: linkedWhtReviews,
            whtTaxReview: linkedWhtReviews[0] ?? linkedPaymentTaxMetadata.receivedWht ?? null,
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
            taxInvoiceDate: l.docNo
              ? taxMetadata.invoiceDatesByDocNo?.[normalizeJournalTaxDocumentNo(l.docNo)] ?? taxMetadata.invoiceDate ?? entry.date.toISOString().slice(0, 10)
              : "",
          })),
        }}
        readOnly={entry.status !== "DRAFT"}
        allowPostedPayment={!ledgerHref && entry.status === "POSTED" && (entry.journalType === "PURCHASE" || entry.journalType === "SALES") && linkedPayment?.status !== "POSTED"}
      />
    </div>
  );
}
