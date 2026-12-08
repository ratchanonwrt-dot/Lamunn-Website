import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@lamunn/db-finance";
import { requireSectionApi } from "@/lib/permissions";
import { revalidateAccountingRef, ACC_JOURNAL_TAG } from "@/lib/accounting/refData";
import { parseDateOnly } from "@/lib/dates";
import { createEntry, AccountingError } from "@/lib/accounting/post";
import { JournalWhtError, validateJournalWhtDraft } from "@/lib/accounting/journalWht";
import { validatePvSettlement } from "@/lib/accounting/journalSettlement";
import { toBaht, toSatang } from "@/lib/accounting/money";
import { withholdingFromPercent } from "@/lib/accounting/withholdingMath";
import { parsePurchaseTaxClaimPeriod } from "@/lib/accounting/purchaseTaxClaimPeriod";

interface LineInput {
  accountId: string;
  debit?: string | number;
  credit?: string | number;
  branchId?: string;
  partnerId?: string;
  memo?: string;
  docNo?: string;
}

export async function POST(req: NextRequest) {
  const staff = await requireSectionApi("ACCOUNTING", "edit");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { date, journalType, description, lines, postNow, includeTaxReport, taxClaimPeriod, settlesEntryId, createPaymentFromCurrent, paymentAccountId, whtTaxReview, autokeyDocumentId, autokeyDraftId, autokeyTaxReview } = await req.json();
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
    const fallbackWhtReview = normalizedTaxReview?.whtFormType ? {
      formType: normalizedTaxReview.whtFormType,
      payDate: date,
      incomeType: normalizedTaxReview.incomeType,
      ratePercent: normalizedTaxReview.whtRatePercent,
    } : null;
    const createLinkedPayment = Boolean(createPaymentFromCurrent && journalType === "PURCHASE" && !autokeySource);
    const whtValidation = await validateJournalWhtDraft(createLinkedPayment ? null : whtTaxReview ?? fallbackWhtReview, normalizedLines);
    const claimPeriod = includeTaxReport && taxClaimPeriod
      ? parsePurchaseTaxClaimPeriod(String(taxClaimPeriod), parseDateOnly(date)).toISOString().slice(0, 7)
      : null;
    if (settlesEntryId) {
      if (journalType !== "PAYMENT") return NextResponse.json({ error: "รายการจ่ายชำระ PV ต้องใช้สมุดรายวันจ่าย" }, { status: 400 });
      await validatePvSettlement(String(settlesEntryId), normalizedLines);
    }
    let generatedPayment: { lines: typeof normalizedLines; metadata: Awaited<ReturnType<typeof validateJournalWhtDraft>>["metadata"] } | null = null;
    if (createLinkedPayment) {
      const accountIds = [...new Set([...normalizedLines.map((line) => line.accountId), String(paymentAccountId || "")].filter(Boolean))];
      const linkedAccounts = await prisma.accAccount.findMany({ where: { id: { in: accountIds } }, select: { id: true, code: true, vatRole: true } });
      const accountById = new Map(linkedAccounts.map((account) => [account.id, account]));
      const payableLine = normalizedLines.find((line) => accountById.get(line.accountId)?.code === "2110" && toSatang(line.credit) - toSatang(line.debit) > 0 && line.partnerId);
      if (!payableLine?.partnerId) return NextResponse.json({ error: "แท็บ 1 ต้องมีบรรทัดเครดิตเจ้าหนี้ 2110 และระบุคู่ค้าก่อนสร้างรายการจ่าย" }, { status: 400 });
      const paymentAccount = accountById.get(String(paymentAccountId || ""));
      if (!paymentAccount || (!paymentAccount.code.startsWith("111") && !paymentAccount.code.startsWith("112"))) {
        return NextResponse.json({ error: "กรุณาเลือกบัญชีเงินสดหรือธนาคารในแท็บ 3" }, { status: 400 });
      }
      const payableSatang = toSatang(payableLine.credit) - toSatang(payableLine.debit);
      const formType = whtTaxReview?.formType === "PND3" || whtTaxReview?.formType === "PND53" ? whtTaxReview.formType : null;
      const baseSatang = Number(whtTaxReview?.baseAmountSatang) || normalizedLines.reduce((sum, line) => {
        const account = accountById.get(line.accountId);
        const debitSide = toSatang(line.debit) - toSatang(line.credit);
        return account?.code !== "2110" && !account?.vatRole && debitSide > 0 ? sum + debitSide : sum;
      }, 0);
      const whtSatang = formType ? withholdingFromPercent(baseSatang, Number(whtTaxReview?.ratePercent)).amount : 0;
      const whtAccount = formType ? await prisma.accAccount.findFirst({ where: { code: formType === "PND53" ? "27124" : "2130" }, select: { id: true } }) : null;
      if (formType && !whtAccount) return NextResponse.json({ error: "ไม่พบบัญชีภาษีหัก ณ ที่จ่ายที่กำหนด" }, { status: 400 });
      if (payableSatang - whtSatang <= 0) return NextResponse.json({ error: "ยอดจ่ายสุทธิต้องมากกว่าศูนย์" }, { status: 400 });
      const paymentLines = [
        { accountId: payableLine.accountId, debit: toBaht(payableSatang), credit: 0, branchId: payableLine.branchId, partnerId: payableLine.partnerId, memo: "กลับรายการเจ้าหนี้จาก PV", docNo: payableLine.docNo },
        { accountId: paymentAccount.id, debit: 0, credit: toBaht(payableSatang - whtSatang), branchId: payableLine.branchId, partnerId: payableLine.partnerId, memo: whtSatang ? "จ่ายสุทธิหลังหักภาษี ณ ที่จ่าย" : "จ่ายชำระเจ้าหนี้", docNo: payableLine.docNo },
        ...(whtAccount ? [{ accountId: whtAccount.id, debit: 0, credit: toBaht(whtSatang), branchId: payableLine.branchId, partnerId: payableLine.partnerId, memo: `ภาษีหัก ณ ที่จ่าย ${formType}`, docNo: payableLine.docNo }] : []),
      ];
      const paymentValidation = await validateJournalWhtDraft(whtTaxReview, paymentLines);
      generatedPayment = { lines: paymentLines, metadata: paymentValidation.metadata };
    }
    const entry = await createEntry({
      date: parseDateOnly(date),
      journalType: journalType || "GENERAL",
      description: String(description).trim(),
      // เอกสารจาก AI ต้องเริ่มเป็นร่างเสมอ ต่อให้ client ส่ง postNow ผิดมาก็ห้ามข้ามการตรวจของคน
      status: autokeySource || createLinkedPayment ? "DRAFT" : postNow ? "POSTED" : "DRAFT",
      sourceType: settlesEntryId ? "PV_SETTLEMENT" : autokeySource ? "AI_AUTOKEY" : includeTaxReport ? "MANUAL_TAX" : null,
      sourceKey: settlesEntryId ? String(settlesEntryId) : autokeyDraft ? `${autokeyDraft.document.fileHash}:page:${autokeyDraft.pageNumber}` : autokeyDocument?.fileHash ?? null,
      taxMetadata: { ...whtValidation.metadata, ...(claimPeriod ? { claimPeriod } : {}) },
      userId: staff.staffId,
      lines: normalizedLines,
    });
    const paymentEntry = generatedPayment ? await createEntry({
      date: parseDateOnly(date),
      journalType: "PAYMENT",
      description: `จ่ายชำระ ${entry.entryNo} · ${String(description).trim()}`,
      status: "DRAFT",
      sourceType: "PV_SETTLEMENT",
      sourceKey: entry.id,
      taxMetadata: generatedPayment.metadata,
      userId: staff.staffId,
      lines: generatedPayment.lines,
    }) : null;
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
    if (e instanceof AccountingError || e instanceof JournalWhtError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
