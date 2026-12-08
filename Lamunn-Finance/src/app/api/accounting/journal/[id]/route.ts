import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@lamunn/db-finance";
import { requireSectionApi } from "@/lib/permissions";
import { revalidateAccountingRef, ACC_JOURNAL_TAG } from "@/lib/accounting/refData";
import { parseDateOnly } from "@/lib/dates";
import { createEntry, postEntry, voidEntry, unpostEntry, restoreEntry, updateEntry, AccountingError } from "@/lib/accounting/post";
import { JournalWhtError, validateJournalWhtDraft } from "@/lib/accounting/journalWht";
import { validatePvSettlement } from "@/lib/accounting/journalSettlement";
import { parsePurchaseTaxClaimPeriod } from "@/lib/accounting/purchaseTaxClaimPeriod";
import { buildPurchaseSettlementLines } from "@/lib/accounting/purchaseSettlement";

interface LineInput {
  accountId: string;
  debit?: string | number;
  credit?: string | number;
  branchId?: string;
  partnerId?: string;
  memo?: string;
  docNo?: string;
}

/** แก้ไขใบสำคัญร่าง — วันที่/ประเภท/คำอธิบาย/บรรทัดทั้งหมดแทนที่ของเดิม */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const staff = await requireSectionApi("ACCOUNTING", "edit");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { date, journalType, description, lines, paymentLines, includeTaxReport, taxClaimPeriod, createPaymentFromCurrent, paymentAccountId, whtTaxReview } = await req.json();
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
    const syncLinkedPayment = Boolean(createPaymentFromCurrent && journalType === "PURCHASE");
    const whtValidation = await validateJournalWhtDraft(syncLinkedPayment ? null : whtTaxReview, normalizedLines);
    const claimPeriod = includeTaxReport && taxClaimPeriod
      ? parsePurchaseTaxClaimPeriod(String(taxClaimPeriod), parseDateOnly(date)).toISOString().slice(0, 7)
      : null;
    const current = await prisma.accJournalEntry.findUnique({ where: { id: params.id }, select: { sourceType: true, sourceKey: true } });
    if (current?.sourceType === "PV_SETTLEMENT" && current.sourceKey) {
      if (journalType !== "PAYMENT") return NextResponse.json({ error: "รายการจ่ายชำระ PV ต้องใช้สมุดรายวันจ่าย" }, { status: 400 });
      await validatePvSettlement(current.sourceKey, normalizedLines, params.id);
    }
    const entry = await updateEntry(params.id, {
      date: parseDateOnly(date),
      journalType: journalType || "GENERAL",
      description: String(description).trim(),
      includeTaxReport: Boolean(includeTaxReport),
      taxMetadata: { ...whtValidation.metadata, ...(claimPeriod ? { claimPeriod } : {}) },
      lines: normalizedLines,
    });
    let paymentEntry = null;
    if (syncLinkedPayment) {
      const generated = await buildPurchaseSettlementLines(normalizedLines, String(paymentAccountId || ""), whtTaxReview, normalizedPaymentLines);
      const existingPayment = await prisma.accJournalEntry.findFirst({
        where: { sourceType: { in: ["PV_SETTLEMENT", "PURCHASE_TAX_PAYMENT"] }, sourceKey: params.id, status: { not: "VOID" } },
      });
      if (existingPayment?.status === "POSTED") throw new AccountingError(`รายการตัดหนี้ ${existingPayment.entryNo} ผ่านรายการแล้ว จึงแก้จาก PV ไม่ได้`);
      paymentEntry = existingPayment ? await updateEntry(existingPayment.id, {
        date: parseDateOnly(date), journalType: "PAYMENT", description: `จ่ายชำระ ${entry.entryNo} · ${String(description).trim()}`,
        includeTaxReport: false, taxMetadata: generated.metadata, lines: generated.lines,
      }) : await createEntry({
        date: parseDateOnly(date), journalType: "PAYMENT", description: `จ่ายชำระ ${entry.entryNo} · ${String(description).trim()}`,
        status: "DRAFT", sourceType: "PV_SETTLEMENT", sourceKey: entry.id, taxMetadata: generated.metadata, userId: staff.staffId, lines: generated.lines,
      });
    }
    revalidateAccountingRef(ACC_JOURNAL_TAG);
    return NextResponse.json({ entry, paymentEntry });
  } catch (e) {
    if (e instanceof AccountingError || e instanceof JournalWhtError) return NextResponse.json({ error: e.message }, { status: 400 });
    throw e;
  }
}

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const staff = await requireSectionApi("ACCOUNTING", "edit");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { action } = await req.json();
  try {
    if (action === "post") return NextResponse.json({ entry: await postEntry(params.id, staff.staffId) });
    if (action === "void") return NextResponse.json({ entry: await voidEntry(params.id, staff.staffId) });
    if (action === "unpost") return NextResponse.json({ entry: await unpostEntry(params.id, staff.staffId) });
    if (action === "restore") return NextResponse.json({ entry: await restoreEntry(params.id, staff.staffId) });
    return NextResponse.json({ error: "action ต้องเป็น post, unpost, restore หรือ void" }, { status: 400 });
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
  await prisma.accJournalEntry.delete({ where: { id: params.id } });
  return NextResponse.json({ ok: true });
}
