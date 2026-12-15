import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@lamunn/db-finance";
import { requireSectionApi } from "@/lib/permissions";
import { revalidateAccountingRef, ACC_JOURNAL_TAG } from "@/lib/accounting/refData";
import { parseDateOnly } from "@/lib/dates";
import { createEntry, postEntry, voidEntry, unpostEntry, restoreEntry, updateEntry, AccountingError } from "@/lib/accounting/post";
import { JournalWhtError, normalizePendingJournalWhtItems, syncJournalWhtCertificate, validateJournalWhtDraft } from "@/lib/accounting/journalWht";
import { validatePvSettlement } from "@/lib/accounting/journalSettlement";
import { parsePurchaseTaxClaimPeriod } from "@/lib/accounting/purchaseTaxClaimPeriod";
import { buildPurchaseSettlementLines } from "@/lib/accounting/purchaseSettlement";
import { primaryJournalTypeForPair } from "@/lib/accounting/journalPairing";
import { buildSalesReceiptLines } from "@/lib/accounting/salesReceipt";
import { toBaht } from "@/lib/accounting/money";
import { JournalTaxInvoiceDateError, journalTaxInvoiceDatesByDocNo, normalizeJournalTaxDocumentNo, parseJournalTaxInvoiceDate } from "@/lib/accounting/journalTaxInvoiceDate";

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

/** แก้ไขใบสำคัญร่าง — วันที่/ประเภท/คำอธิบาย/บรรทัดทั้งหมดแทนที่ของเดิม */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const staff = await requireSectionApi("ACCOUNTING", "edit");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { date, journalType, description, lines, paymentLines, paymentDate, postNow, includeTaxReport, taxInvoiceDate, taxClaimPeriod, createPaymentFromCurrent, paymentAccountId, whtTaxReview } = await req.json();
  if (!date || !description) return NextResponse.json({ error: "กรอกวันที่และคำอธิบายรายการ" }, { status: 400 });
  if (!Array.isArray(lines)) return NextResponse.json({ error: "ไม่มีบรรทัดรายการ" }, { status: 400 });

  try {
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
    const existingPayment = journalType === "PURCHASE" || journalType === "SALES" || journalType === "PAYMENT" ? await prisma.accJournalEntry.findFirst({
      where: { sourceType: { in: ["PV_SETTLEMENT", "PURCHASE_TAX_PAYMENT", "PURCHASE_PAYMENT_TAB", "SALES_RECEIPT_TAB"] }, sourceKey: params.id, status: { not: "VOID" } },
    }) : null;
    // เมื่อเอกสารเป็นชุด PV/PY หรือ SV/RV แล้ว ต้องบันทึกสองฝั่งพร้อมกันเสมอ
    // ไม่เช่นนั้นข้อมูลแท็บ 4 ที่แก้ล่าสุดจะถูกแทนด้วยค่าของ PY/RV เก่าเมื่อเปิดใหม่
    const syncLinkedPayment = Boolean((createPaymentFromCurrent || existingPayment) && (journalType === "PURCHASE" || journalType === "SALES" || journalType === "PAYMENT"));
    const syncLinkedReceipt = syncLinkedPayment && journalType === "SALES";
    const primaryJournalType = primaryJournalTypeForPair(journalType, syncLinkedPayment);
    const paymentDateValue = parseDateOnly(paymentDate || date);
    const normalizedWhtItems = normalizePendingJournalWhtItems(whtTaxReview);
    const whtValidation = await validateJournalWhtDraft(syncLinkedPayment ? null : whtTaxReview, normalizedLines);
    const validatedWhtItemCount = whtValidation.metadata.whtItems?.length ?? (whtValidation.metadata.wht ? 1 : 0);
    const shouldKeepPendingWht = !syncLinkedPayment
      && (journalType === "PURCHASE" || journalType === "SALES")
      && normalizedWhtItems.length > validatedWhtItemCount;
    const persistedWhtMetadata = shouldKeepPendingWht ? { pendingWhtItems: normalizedWhtItems } : whtValidation.metadata;
    const invoiceDate = includeTaxReport && taxInvoiceDate ? parseJournalTaxInvoiceDate(taxInvoiceDate, parseDateOnly(date)) : null;
    const invoiceDatesByDocNo = includeTaxReport
      ? journalTaxInvoiceDatesByDocNo(lines as LineInput[], invoiceDate ?? parseDateOnly(date))
      : {};
    const claimPeriod = includeTaxReport && taxClaimPeriod
      ? parsePurchaseTaxClaimPeriod(String(taxClaimPeriod), invoiceDate ?? parseDateOnly(date)).toISOString().slice(0, 7)
      : null;
    const receivedWhtMetadata = journalType === "RECEIPT" && whtTaxReview ? { receivedWht: whtTaxReview } : {};
    const current = await prisma.accJournalEntry.findUnique({ where: { id: params.id }, select: { sourceType: true, sourceKey: true } });
    const linkedPurchaseInvoice = await prisma.accPurchaseTaxInvoice.findFirst({
      where: { entryId: params.id, voided: false },
      select: { id: true },
    });
    if (current?.sourceType === "PV_SETTLEMENT" && current.sourceKey) {
      if (journalType !== "PAYMENT") return NextResponse.json({ error: "รายการจ่ายชำระ PV ต้องใช้สมุดรายวันจ่าย" }, { status: 400 });
      await validatePvSettlement(current.sourceKey, normalizedLines, params.id);
    }
    const entry = await updateEntry(params.id, {
      date: parseDateOnly(date),
      journalType: primaryJournalType || "GENERAL",
      description: String(description).trim(),
      includeTaxReport: Boolean(includeTaxReport),
      taxMetadata: { ...persistedWhtMetadata, ...receivedWhtMetadata, ...(claimPeriod ? { claimPeriod } : {}), ...(invoiceDate ? { invoiceDate: invoiceDate.toISOString().slice(0, 10) } : {}), ...(Object.keys(invoiceDatesByDocNo).length ? { invoiceDatesByDocNo } : {}) },
      lines: normalizedLines,
    });
    if (linkedPurchaseInvoice) {
      // ใบกำกับภาษีซื้อเป็นต้นทางของรายงานภาษี จึงซิงก์ข้อมูลจากแท็บ 1/2 กลับรายการเดิม
      // เพื่อไม่ให้ยอดในร่างบัญชีและรายงานภาษีแยกเป็นคนละชุดข้อมูล
      const lineAccounts = await prisma.accAccount.findMany({
        where: { id: { in: normalizedLines.map((line) => line.accountId) } },
        select: { id: true, code: true, vatRole: true },
      });
      const accountById = new Map(lineAccounts.map((account) => [account.id, account]));
      const inputVatLine = normalizedLines.find((line) => accountById.get(line.accountId)?.vatRole === "INPUT");
      const payableLine = normalizedLines.find((line) => accountById.get(line.accountId)?.code === "2110");
      const totalSatang = payableLine ? Math.round((payableLine.credit - payableLine.debit) * 100) : 0;
      const vatSatang = inputVatLine ? Math.round((inputVatLine.debit - inputVatLine.credit) * 100) : 0;
      const baseSatang = totalSatang - vatSatang;
      if (!inputVatLine?.docNo?.trim() || totalSatang <= 0 || vatSatang < 0 || baseSatang <= 0) {
        throw new AccountingError("รายการที่ผูกจากใบกำกับภาษีซื้อต้องมีเลขที่ใบกำกับ ภาษีซื้อ และเจ้าหนี้ 2110 ที่ถูกต้อง");
      }
      await prisma.accPurchaseTaxInvoice.update({
        where: { id: linkedPurchaseInvoice.id },
        data: {
          invoiceNo: inputVatLine.docNo.trim(),
          invoiceDate: inputVatLine.docNo
            ? parseJournalTaxInvoiceDate(invoiceDatesByDocNo[normalizeJournalTaxDocumentNo(inputVatLine.docNo)], invoiceDate ?? parseDateOnly(date))
            : invoiceDate ?? parseDateOnly(date),
          claimPeriod: claimPeriod ? parseDateOnly(`${claimPeriod}-01`) : invoiceDate ?? parseDateOnly(date),
          baseAmount: toBaht(baseSatang),
          vatAmount: toBaht(vatSatang),
          totalAmount: toBaht(totalSatang),
        },
      });
    }
    let paymentEntry = null;
    if (syncLinkedPayment) {
      const generated = syncLinkedReceipt
        ? await buildSalesReceiptLines(normalizedLines, String(paymentAccountId || ""), whtTaxReview, normalizedPaymentLines)
        : await buildPurchaseSettlementLines(normalizedLines, String(paymentAccountId || ""), whtTaxReview, normalizedPaymentLines, { allowIncompleteWhtDraft: !postNow });
      if (existingPayment?.status === "POSTED") throw new AccountingError(`รายการตัดหนี้ ${existingPayment.entryNo} ผ่านรายการแล้ว จึงแก้จาก PV ไม่ได้`);
      paymentEntry = existingPayment ? await updateEntry(existingPayment.id, {
        date: paymentDateValue, journalType: syncLinkedReceipt ? "RECEIPT" : "PAYMENT", description: `${syncLinkedReceipt ? "รับชำระ" : "จ่ายชำระ"} ${entry.entryNo} · ${String(description).trim()}`,
        includeTaxReport: false, taxMetadata: generated.metadata, lines: generated.lines,
      }) : await createEntry({
        date: paymentDateValue, journalType: syncLinkedReceipt ? "RECEIPT" : "PAYMENT", description: `${syncLinkedReceipt ? "รับชำระ" : "จ่ายชำระ"} ${entry.entryNo} · ${String(description).trim()}`,
        status: "DRAFT", sourceType: syncLinkedReceipt ? "SALES_RECEIPT_TAB" : "PURCHASE_PAYMENT_TAB", sourceKey: entry.id, taxMetadata: generated.metadata, userId: staff.staffId, lines: generated.lines,
      });
    }
    revalidateAccountingRef(ACC_JOURNAL_TAG);
    return NextResponse.json({ entry, paymentEntry });
  } catch (e) {
    if (e instanceof AccountingError || e instanceof JournalWhtError || e instanceof JournalTaxInvoiceDateError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
}

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const staff = await requireSectionApi("ACCOUNTING", "edit");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const body = await req.json();
  const { action } = body;
  try {
    if (action === "syncWht") {
      await syncJournalWhtCertificate(params.id, staff.staffId);
      const certificates = await prisma.accWhtCertificate.findMany({ where: { entryId: params.id, voided: false }, orderBy: { createdAt: "asc" } });
      if (!certificates.length) throw new JournalWhtError("ไม่สามารถสร้างหนังสือรับรองได้ กรุณาตรวจคู่ค้า ที่อยู่ ฐานภาษี และบัญชี ภ.ง.ด. ในรายการนี้");
      return NextResponse.json({ certificate: certificates[0], certificates });
    }
    if (action === "savePayment") {
      const { paymentDate, paymentLines, paymentAccountId, whtTaxReview, postNow } = body;
      if (!paymentDate) return NextResponse.json({ error: "กรุณาระบุวันที่จ่ายชำระในแท็บ 3" }, { status: 400 });

      const primary = await prisma.accJournalEntry.findUnique({
        where: { id: params.id },
        include: { lines: { orderBy: { sortOrder: "asc" } } },
      });
      if (!primary) return NextResponse.json({ error: "ไม่พบใบสำคัญตั้งหนี้" }, { status: 404 });
      if (primary.status !== "POSTED") return NextResponse.json({ error: "ใบสำคัญตั้งหนี้ต้องผ่านรายการก่อนจึงจะเพิ่มการชำระภายหลังได้" }, { status: 400 });
      if (primary.journalType !== "PURCHASE" && primary.journalType !== "SALES") {
        return NextResponse.json({ error: "เพิ่มการชำระภายหลังได้เฉพาะสมุดรายวันซื้อหรือสมุดรายวันขาย" }, { status: 400 });
      }

      const existingPayment = await prisma.accJournalEntry.findFirst({
        where: {
          sourceType: { in: ["PV_SETTLEMENT", "PURCHASE_TAX_PAYMENT", "PURCHASE_PAYMENT_TAB", "SALES_RECEIPT_TAB"] },
          sourceKey: primary.id,
          status: { not: "VOID" },
        },
      });
      if (existingPayment?.status === "POSTED") {
        return NextResponse.json({ error: `รายการชำระ ${existingPayment.entryNo} ผ่านรายการแล้ว` }, { status: 409 });
      }

      const normalizedPaymentLines = Array.isArray(paymentLines) ? (paymentLines as LineInput[]).map((line) => ({
        accountId: line.accountId,
        debit: Number(line.debit) || 0,
        credit: Number(line.credit) || 0,
        branchId: line.branchId || null,
        partnerId: line.partnerId || null,
        memo: line.memo || null,
        docNo: line.docNo || null,
      })) : [];
      const primaryLines = primary.lines.map((line) => ({
        accountId: line.accountId,
        debit: Number(line.debit),
        credit: Number(line.credit),
        branchId: line.branchId,
        partnerId: line.partnerId,
        memo: line.memo,
        docNo: line.docNo,
      }));
      const isReceipt = primary.journalType === "SALES";
      const paymentJournalType: "RECEIPT" | "PAYMENT" = isReceipt ? "RECEIPT" : "PAYMENT";
      const generated = isReceipt
        ? await buildSalesReceiptLines(primaryLines, String(paymentAccountId || ""), whtTaxReview, normalizedPaymentLines)
        : await buildPurchaseSettlementLines(primaryLines, String(paymentAccountId || ""), whtTaxReview, normalizedPaymentLines, { allowIncompleteWhtDraft: !postNow });
      const entryData = {
        date: parseDateOnly(paymentDate),
        journalType: paymentJournalType,
        description: `${isReceipt ? "รับชำระ" : "จ่ายชำระ"} ${primary.entryNo} · ${primary.description}`,
        includeTaxReport: false,
        taxMetadata: generated.metadata,
        lines: generated.lines,
      };
      let paymentEntry = existingPayment
        ? await updateEntry(existingPayment.id, entryData)
        : await createEntry({
          ...entryData,
          status: "DRAFT",
          sourceType: isReceipt ? "SALES_RECEIPT_TAB" : "PURCHASE_PAYMENT_TAB",
          sourceKey: primary.id,
          userId: staff.staffId,
        });
      if (postNow) paymentEntry = await postEntry(paymentEntry.id, staff.staffId);
      revalidateAccountingRef(ACC_JOURNAL_TAG);
      return NextResponse.json({ entry: primary, paymentEntry });
    }
    const linkedPayment = await prisma.accJournalEntry.findFirst({
      where: {
        sourceType: { in: ["PV_SETTLEMENT", "PURCHASE_TAX_PAYMENT", "PURCHASE_PAYMENT_TAB", "SALES_RECEIPT_TAB"] },
        sourceKey: params.id,
        status: { not: "VOID" },
      },
      select: { id: true },
    });
    if (action === "post") {
      if (linkedPayment) {
        // ย้ายเฉพาะร่างเก่าเข้าสู่รูปแบบแท็บ 3; รายการที่ผ่านแล้วจะไม่ถูกแก้ไข
        await prisma.accJournalEntry.updateMany({
          where: { id: linkedPayment.id, status: "DRAFT", sourceType: { in: ["PV_SETTLEMENT", "PURCHASE_TAX_PAYMENT"] } },
          data: { sourceType: "PURCHASE_PAYMENT_TAB" },
        });
      }
      const entry = await postEntry(params.id, staff.staffId);
      if (linkedPayment) await postEntry(linkedPayment.id, staff.staffId);
      return NextResponse.json({ entry });
    }
    if (action === "void") {
      if (linkedPayment) await voidEntry(linkedPayment.id, staff.staffId);
      return NextResponse.json({ entry: await voidEntry(params.id, staff.staffId) });
    }
    if (action === "unpost") {
      if (linkedPayment) await unpostEntry(linkedPayment.id, staff.staffId);
      return NextResponse.json({ entry: await unpostEntry(params.id, staff.staffId) });
    }
    if (action === "restore") {
      const entry = await restoreEntry(params.id, staff.staffId);
      if (linkedPayment) await restoreEntry(linkedPayment.id, staff.staffId);
      return NextResponse.json({ entry });
    }
    return NextResponse.json({ error: "action ต้องเป็น post, unpost, restore, syncWht, savePayment หรือ void" }, { status: 400 });
  } catch (e) {
    if (e instanceof AccountingError || e instanceof JournalWhtError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
}

/** ลบได้เฉพาะใบสำคัญที่ยังเป็นร่าง — ใบที่ผ่านรายการแล้วต้องใช้ "ยกเลิก" เพื่อคงร่องรอยไว้ */
export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const staff = await requireSectionApi("ACCOUNTING", "edit");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const entry = await prisma.accJournalEntry.findUnique({ where: { id: params.id } });
  if (!entry) return NextResponse.json({ error: "ไม่พบใบสำคัญนี้" }, { status: 404 });
  if (entry.status !== "DRAFT") {
    return NextResponse.json({ error: "ใบสำคัญที่ผ่านรายการแล้วลบไม่ได้ — ใช้ปุ่มยกเลิกแทน" }, { status: 400 });
  }
  const linkedPayments = await prisma.accJournalEntry.findMany({
    where: { sourceType: { in: ["PV_SETTLEMENT", "PURCHASE_TAX_PAYMENT", "PURCHASE_PAYMENT_TAB", "SALES_RECEIPT_TAB"] }, sourceKey: params.id },
    select: { id: true, status: true },
  });
  if (linkedPayments.some((payment) => payment.status !== "DRAFT")) {
    return NextResponse.json({ error: "ลบไม่ได้ เพราะรายการชำระในแท็บ 3 ผ่านรายการหรือถูกยกเลิกแล้ว" }, { status: 400 });
  }
  await prisma.$transaction([
    prisma.accJournalEntry.deleteMany({ where: { id: { in: linkedPayments.map((payment) => payment.id) } } }),
    prisma.accJournalEntry.delete({ where: { id: params.id } }),
  ]);
  return NextResponse.json({ ok: true });
}
