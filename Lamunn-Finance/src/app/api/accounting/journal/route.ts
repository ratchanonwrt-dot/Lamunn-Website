import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@lamunn/db-finance";
import { requireSectionApi } from "@/lib/permissions";
import { revalidateAccountingRef, ACC_JOURNAL_TAG } from "@/lib/accounting/refData";
import { parseDateOnly } from "@/lib/dates";
import { createEntry, postEntry, AccountingError } from "@/lib/accounting/post";
import { JournalWhtError, normalizePendingJournalWhtItems, validateJournalWhtDraft } from "@/lib/accounting/journalWht";
import { validatePvSettlement } from "@/lib/accounting/journalSettlement";
import { parsePurchaseTaxClaimPeriod } from "@/lib/accounting/purchaseTaxClaimPeriod";
import { buildPurchaseSettlementLines } from "@/lib/accounting/purchaseSettlement";
import { primaryJournalTypeForPair } from "@/lib/accounting/journalPairing";
import { buildSalesReceiptLines } from "@/lib/accounting/salesReceipt";
import { JournalTaxInvoiceDateError, journalTaxInvoiceDatesByDocNo, parseJournalTaxInvoiceDate } from "@/lib/accounting/journalTaxInvoiceDate";

interface LineInput {
  accountId: string;
  debit?: string | number;
  credit?: string | number;
  branchId?: string;
  partnerId?: string;
  memo?: string;
  docNo?: string;
  taxInvoiceDate?: string;
}

export async function POST(req: NextRequest) {
  const staff = await requireSectionApi("ACCOUNTING", "edit");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { date, journalType, description, lines, paymentLines, paymentDate, postNow, includeTaxReport, taxInvoiceDate, taxClaimPeriod, settlesEntryId, createPaymentFromCurrent, paymentAccountId, whtTaxReview, autokeyDocumentId, autokeyDraftId, autokeyTaxReview } = await req.json();
  if (!date || !description) return NextResponse.json({ error: "กรอกวันที่และคำอธิบายรายการ" }, { status: 400 });
  if (!Array.isArray(lines)) return NextResponse.json({ error: "ไม่มีบรรทัดรายการ" }, { status: 400 });

  try {
    const autokeyDocument = autokeyDocumentId
      ? await prisma.accAutokeyDocument.findUnique({ where: { id: String(autokeyDocumentId) } })
      : null;
    const autokeyDraft = autokeyDraftId
      ? await prisma.accAutokeyDraft.findUnique({ where: { id: String(autokeyDraftId) }, include: { document: true } })
      : null;
    if (autokeyDocumentId && !autokeyDocument) return NextResponse.json({ error: "ไม่พบเอกสาร AI Autokey" }, { status: 404 });
    if (autokeyDraftId && !autokeyDraft) return NextResponse.json({ error: "ไม่พบร่าง AI Autokey ของหน้านี้" }, { status: 404 });
    if (autokeyDocument && autokeyDraft) return NextResponse.json({ error: "ข้อมูลอ้างอิง AI Autokey ซ้ำซ้อน" }, { status: 400 });
    if (autokeyDocument?.entryId) return NextResponse.json({ error: "เอกสารนี้สร้างใบสำคัญแล้ว" }, { status: 409 });
    if (autokeyDraft?.entryId) return NextResponse.json({ error: "หน้าเอกสารนี้สร้างใบสำคัญแล้ว" }, { status: 409 });
    const autokeySource = autokeyDraft?.document ?? autokeyDocument;
    const normalizedTaxReview = autokeySource ? {
      isClaimableVat: autokeyTaxReview?.isClaimableVat !== false,
      whtFormType: ["PND3", "PND53"].includes(autokeyTaxReview?.whtFormType) ? autokeyTaxReview.whtFormType as "PND3" | "PND53" : null,
      whtRatePercent: Number.isFinite(Number(autokeyTaxReview?.whtRatePercent)) ? Number(autokeyTaxReview.whtRatePercent) : null,
      incomeType: String(autokeyTaxReview?.incomeType || "").trim().slice(0, 160) || null,
    } : null;
    if (normalizedTaxReview?.whtFormType && (!(normalizedTaxReview.whtRatePercent && normalizedTaxReview.whtRatePercent > 0 && normalizedTaxReview.whtRatePercent <= 100) || !normalizedTaxReview.incomeType)) {
      return NextResponse.json({ error: "กรุณายืนยันอัตราหักและประเภทเงินได้ก่อนบันทึกร่าง" }, { status: 400 });
    }
    if (autokeySource) {
      const accountIds = (lines as LineInput[]).map((line) => line.accountId).filter(Boolean);
      const taxAccounts = await prisma.accAccount.findMany({
        where: { id: { in: accountIds }, vatRole: { in: ["INPUT", "WHT"] } },
        select: { id: true, vatRole: true, type: true },
      });
      if (!normalizedTaxReview?.isClaimableVat && taxAccounts.some((account) => account.vatRole === "INPUT")) {
        return NextResponse.json({ error: "เลือกภาษีซื้อต้องห้ามแล้ว กรุณารวม VAT เป็นค่าใช้จ่ายและนำบรรทัดบัญชีภาษีซื้อออก" }, { status: 400 });
      }
      if (normalizedTaxReview?.whtFormType && !taxAccounts.some((account) => account.vatRole === "WHT" && account.type === "LIABILITY")) {
        return NextResponse.json({ error: "เลือกหัก ณ ที่จ่ายแล้ว แต่ยังไม่มีบรรทัดบัญชีภาษีหัก ณ ที่จ่าย" }, { status: 400 });
      }
    }
    const normalizedLines = (lines as LineInput[]).map((l) => ({
      accountId: l.accountId,
      debit: Number(l.debit) || 0,
      credit: Number(l.credit) || 0,
      branchId: l.branchId || null,
      partnerId: l.partnerId || null,
      memo: l.memo || null,
      docNo: l.docNo || null,
    }));
    const normalizedPaymentLines = Array.isArray(paymentLines) ? (paymentLines as LineInput[]).map((l) => ({
      accountId: l.accountId, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0,
      branchId: l.branchId || null, partnerId: l.partnerId || null, memo: l.memo || null, docNo: l.docNo || null,
    })) : [];
    const fallbackWhtReview = normalizedTaxReview?.whtFormType ? {
      formType: normalizedTaxReview.whtFormType,
      payDate: date,
      incomeType: normalizedTaxReview.incomeType,
      ratePercent: normalizedTaxReview.whtRatePercent,
    } : null;
    const createLinkedPayment = Boolean(createPaymentFromCurrent && (journalType === "PURCHASE" || journalType === "SALES" || journalType === "PAYMENT") && !autokeySource);
    const createLinkedReceipt = createLinkedPayment && journalType === "SALES";
    // ถ้าผู้ใช้เลือกสมุดรายวันจ่าย แต่คีย์ทั้งตั้งหนี้ในแท็บ 1 และตัดหนี้ในแท็บ 3
    // ต้องสร้างเป็นเอกสารคู่ PV/PY ไม่ใช่นำบรรทัดแท็บ 1 ไปออกเลข PY แล้วทิ้งแท็บ 3
    const primaryJournalType = primaryJournalTypeForPair(journalType, createLinkedPayment);
    const normalizedWhtItems = normalizePendingJournalWhtItems(whtTaxReview ?? fallbackWhtReview);
    const whtValidation = await validateJournalWhtDraft(createLinkedPayment ? null : whtTaxReview ?? fallbackWhtReview, normalizedLines);
    // ผู้ใช้ต้องบันทึกร่าง PV/SV ได้ก่อนแท็บชำระสมบูรณ์ โดยข้อมูลแท็บ 4 ต้องไม่หาย
    // แต่ pending ยังไม่ใช่รายการ ภ.ง.ด. จนกว่าจะย้ายไป PY/RV และผ่านรายการ
    const validatedWhtItemCount = whtValidation.metadata.whtItems?.length ?? (whtValidation.metadata.wht ? 1 : 0);
    const shouldKeepPendingWht = !createLinkedPayment
      && (journalType === "PURCHASE" || journalType === "SALES")
      && normalizedWhtItems.length > validatedWhtItemCount;
    const persistedWhtMetadata = shouldKeepPendingWht ? { pendingWhtItems: normalizedWhtItems } : whtValidation.metadata;
    // ยังไม่ทราบวันจ่ายสามารถผ่าน PV/SV ก่อนได้ ข้อมูลหัก ณ ที่จ่ายที่ยังไม่เกิดการชำระ
    // จะคงเป็น pending และยังไม่เข้ารายงาน ภ.ง.ด. จนกว่าจะบันทึก PY/RV ภายหลัง
    const invoiceDate = includeTaxReport && taxInvoiceDate ? parseJournalTaxInvoiceDate(taxInvoiceDate, parseDateOnly(date)) : null;
    const invoiceDatesByDocNo = includeTaxReport
      ? journalTaxInvoiceDatesByDocNo(lines as LineInput[], invoiceDate ?? parseDateOnly(date))
      : {};
    const claimPeriod = includeTaxReport && taxClaimPeriod
      ? parsePurchaseTaxClaimPeriod(String(taxClaimPeriod), invoiceDate ?? parseDateOnly(date)).toISOString().slice(0, 7)
      : null;
    const receivedWhtMetadata = journalType === "RECEIPT" && whtTaxReview ? { receivedWht: whtTaxReview } : {};
    if (settlesEntryId) {
      if (journalType !== "PAYMENT") return NextResponse.json({ error: "รายการจ่ายชำระ PV ต้องใช้สมุดรายวันจ่าย" }, { status: 400 });
      await validatePvSettlement(String(settlesEntryId), normalizedLines);
    }
    const generatedPayment = createLinkedPayment
      ? createLinkedReceipt
        ? await buildSalesReceiptLines(normalizedLines, String(paymentAccountId || ""), whtTaxReview, normalizedPaymentLines)
        : await buildPurchaseSettlementLines(normalizedLines, String(paymentAccountId || ""), whtTaxReview, normalizedPaymentLines, { allowIncompleteWhtDraft: !postNow })
      : null;
    const paymentDateValue = parseDateOnly(paymentDate || date);
    let entry = await createEntry({
      date: parseDateOnly(date),
      journalType: primaryJournalType || "GENERAL",
      description: String(description).trim(),
      // เอกสารจาก AI ต้องเริ่มเป็นร่างเสมอ ต่อให้ client ส่ง postNow ผิดมาก็ห้ามข้ามการตรวจของคน
      status: autokeySource || createLinkedPayment ? "DRAFT" : postNow ? "POSTED" : "DRAFT",
      sourceType: settlesEntryId ? "PV_SETTLEMENT" : autokeySource ? "AI_AUTOKEY" : includeTaxReport ? "MANUAL_TAX" : null,
      sourceKey: settlesEntryId ? String(settlesEntryId) : autokeyDraft ? `${autokeyDraft.document.fileHash}:page:${autokeyDraft.pageNumber}` : autokeyDocument?.fileHash ?? null,
      taxMetadata: { ...persistedWhtMetadata, ...receivedWhtMetadata, ...(claimPeriod ? { claimPeriod } : {}), ...(invoiceDate ? { invoiceDate: invoiceDate.toISOString().slice(0, 10) } : {}), ...(Object.keys(invoiceDatesByDocNo).length ? { invoiceDatesByDocNo } : {}) },
      userId: staff.staffId,
      lines: normalizedLines,
    });
    let paymentEntry = generatedPayment ? await createEntry({
      date: paymentDateValue,
      journalType: createLinkedReceipt ? "RECEIPT" : "PAYMENT",
      description: `${createLinkedReceipt ? "รับชำระ" : "จ่ายชำระ"} ${entry.entryNo} · ${String(description).trim()}`,
      status: "DRAFT",
      sourceType: createLinkedReceipt ? "SALES_RECEIPT_TAB" : "PURCHASE_PAYMENT_TAB",
      sourceKey: entry.id,
      taxMetadata: generatedPayment.metadata,
      userId: staff.staffId,
      lines: generatedPayment.lines,
    }) : null;
    if (postNow && paymentEntry) {
      // SV/RV หรือ PV/PY เป็นเอกสารชุดเดียวกัน จึงผ่านรายการพร้อมกันหลังสร้างร่างทั้งคู่สำเร็จ
      entry = await postEntry(entry.id, staff.staffId);
      paymentEntry = await postEntry(paymentEntry.id, staff.staffId);
    }
    if (autokeyDraft) {
      await prisma.accAutokeyDraft.update({
        where: { id: autokeyDraft.id },
        data: {
          entryId: entry.id,
          reviewedBy: staff.staffId,
          reviewedAt: new Date(),
          reviewedData: { date, journalType, description, lines, taxReview: normalizedTaxReview },
        },
      });
      const remaining = await prisma.accAutokeyDraft.count({ where: { documentId: autokeyDraft.documentId, entryId: null } });
      await prisma.accAutokeyDocument.update({
        where: { id: autokeyDraft.documentId },
        data: { status: remaining === 0 ? "DRAFTED" : "REVIEW", reviewedBy: staff.staffId, reviewedAt: new Date() },
      });
    } else if (autokeyDocument) {
      await prisma.accAutokeyDocument.update({
        where: { id: autokeyDocument.id },
        data: {
          entryId: entry.id,
          status: "DRAFTED",
          reviewedBy: staff.staffId,
          reviewedAt: new Date(),
          reviewedData: { date, journalType, description, lines, taxReview: normalizedTaxReview },
        },
      });
    }
    revalidateAccountingRef(ACC_JOURNAL_TAG);
    return NextResponse.json({ entry, paymentEntry });
  } catch (e) {
    if (e instanceof AccountingError || e instanceof JournalWhtError || e instanceof JournalTaxInvoiceDateError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
