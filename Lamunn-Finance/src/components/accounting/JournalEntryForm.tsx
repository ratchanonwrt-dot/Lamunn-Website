"use client";

import { useEffect, useMemo, useRef, useState, useTransition, type DragEvent } from "react";
import { useRouter } from "next/navigation";
import { BadgeDollarSign, BookOpen, CheckCircle2, Clock3, GripVertical, Plus, Printer, ReceiptText, Trash2 } from "lucide-react";
import AccountCombobox from "@/components/accounting/AccountCombobox";
import AccountingDateInput from "@/components/accounting/AccountingDateInput";
import PartnerCombobox from "@/components/accounting/PartnerCombobox";
import PurchaseTaxClaimPeriodSelect from "@/components/accounting/PurchaseTaxClaimPeriodSelect";
import { useServerRefresh } from "@/components/accounting/useServerRefresh";
import { signedInputToSatang } from "@/lib/accounting/money";
import { resolvePartnerAccountId } from "@/lib/accounting/partnerAccounts";
import { reorderList } from "@/lib/accounting/reorderList";
import { withholdingFromPercent } from "@/lib/accounting/withholdingMath";
import { WHT_FORM_LABELS, WHT_INCOME_TYPES, type JournalWhtTaxReview } from "@/lib/accounting/whtTypes";

interface AccountOption {
  id: string;
  code: string;
  nameTh: string;
  type?: "ASSET" | "LIABILITY" | "EQUITY" | "REVENUE" | "EXPENSE" | null;
  vatRole?: "INPUT" | "OUTPUT" | "WHT" | null;
}

interface BranchOption {
  id: string;
  name: string;
}

interface PartnerOption {
  id: string;
  name: string;
  type: "DEBTOR" | "CREDITOR";
  phone: string | null;
  taxId?: string | null;
  branchTag: string | null;
  address?: string | null;
}

interface Line {
  accountId: string;
  debit: string;
  credit: string;
  branchId: string;
  partnerId: string;
  memo: string;
  /** เลขที่ใบกำกับภาษี/เอกสารอ้างอิง — รายงานภาษีซื้อ/ขายใช้เลขนี้แทนเลขที่ใบสำคัญ */
  docNo: string;
  /** วันที่ของใบกำกับบรรทัดนี้ — ใช้เมื่อใบสำคัญเดียวมีใบกำกับหลายใบ */
  taxInvoiceDate?: string;
}

export interface JournalEntryInitial {
  date: string;
  journalType: string;
  sourceType?: string | null;
  description: string;
  lines: Line[];
  includeTaxReport?: boolean;
  taxReportLocked?: boolean;
  whtTaxReview?: JournalWhtTaxReview | null;
  whtTaxReviews?: JournalWhtTaxReview[];
  whtCertificate?: { id: string; docNo: string; formType: "PND3" | "PND53" } | null;
  whtCertificates?: { id: string; docNo: string; formType: "PND3" | "PND53" }[];
  /** ใบสำคัญที่เก็บรายการ WHT จริง — PV ที่มี PY ผูกอยู่ต้องออกหนังสือจาก PY */
  whtCertificateEntryId?: string | null;
  canSyncWhtCertificate?: boolean;
  settlesEntryId?: string | null;
  taxInvoiceDate?: string | null;
  claimPeriod?: string | null;
  linkedPayment?: {
    id: string;
    entryNo: string;
    date: string;
    status: string;
    whtTaxReview?: JournalWhtTaxReview | null;
    whtTaxReviews?: JournalWhtTaxReview[];
    lines: Line[];
  } | null;
}

type Sheet = "ACCOUNTING" | "TAX" | "PAYMENT" | "WHT";

interface OutstandingPurchase {
  id: string;
  entryNo: string;
  date: string;
  description: string;
  partnerId: string;
  partnerName: string;
  payableAccountId: string;
  amountSatang: number;
  baseAmountSatang: number;
}

const JOURNAL_TYPES = [
  { value: "GENERAL", label: "สมุดรายวันทั่วไป" },
  { value: "SALES", label: "สมุดรายวันขาย" },
  { value: "PURCHASE", label: "สมุดรายวันซื้อ" },
  { value: "RECEIPT", label: "สมุดรายวันรับเงิน" },
  { value: "PAYMENT", label: "สมุดรายวันจ่ายเงิน" },
  { value: "ADJUST", label: "ใบสำคัญปรับปรุง" },
];

const emptyLine = (): Line => ({ accountId: "", debit: "", credit: "", branchId: "", partnerId: "", memo: "", docNo: "", taxInvoiceDate: "" });

function satang(v: string): number {
  return signedInputToSatang(v);
}

const inputMoney = (s: number) => (Math.abs(s) / 100).toFixed(2);

const fmt = (s: number) => (s / 100).toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** ฟอร์มคีย์ใบสำคัญเอง — ตัวเลขเดบิต/เครดิตรวมโชว์สดตลอด และปุ่มบันทึกจะกดไม่ได้จนกว่าจะลงตัว
 * (บังคับกฎบัญชีคู่ตั้งแต่หน้าจอ ไม่ต้องรอ error จากเซิร์ฟเวอร์)
 * ใช้ทั้งคีย์ใหม่ (mode="create") และแก้ไขร่าง (mode="edit" — ต้องส่ง entryId + initial มาด้วย) */
export default function JournalEntryForm({
  accounts,
  branches,
  partners,
  defaultDate,
  descSuggestions = [],
  memoSuggestions = [],
  mode = "create",
  entryId,
  initial,
  autokeyDocumentId,
  autokeyDraftId,
  autokeyTaxReview,
  onSaved,
  readOnly = false,
  allowPostedPayment = false,
  sourceReceiptCertificateId,
}: {
  accounts: AccountOption[];
  branches: BranchOption[];
  partners: PartnerOption[];
  defaultDate: string;
  descSuggestions?: string[];
  memoSuggestions?: string[];
  mode?: "create" | "edit";
  entryId?: string;
  initial?: JournalEntryInitial;
  autokeyDocumentId?: string;
  autokeyDraftId?: string;
  autokeyTaxReview?: { isClaimableVat: boolean; whtFormType: "PND3" | "PND53" | null; whtRatePercent: number | null; incomeType: string | null };
  onSaved?: (entry: { id: string; entryNo: string }) => void;
  readOnly?: boolean;
  allowPostedPayment?: boolean;
  sourceReceiptCertificateId?: string;
}) {
  const router = useRouter();
  const { refreshing, refresh } = useServerRefresh();
  const [date, setDate] = useState(initial?.date ?? defaultDate);
  const [journalType, setJournalType] = useState(initial?.journalType ?? "GENERAL");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [lines, setLines] = useState<Line[]>(initial?.lines && initial.lines.length >= 2 ? initial.lines : [emptyLine(), emptyLine()]);
  const [draggedLineIndex, setDraggedLineIndex] = useState<number | null>(null);
  const [dragOverLineIndex, setDragOverLineIndex] = useState<number | null>(null);
  const [draggedPaymentLineIndex, setDraggedPaymentLineIndex] = useState<number | null>(null);
  const [dragOverPaymentLineIndex, setDragOverPaymentLineIndex] = useState<number | null>(null);
  const [draggedWhtIndex, setDraggedWhtIndex] = useState<number | null>(null);
  const [dragOverWhtIndex, setDragOverWhtIndex] = useState<number | null>(null);
  const [paymentDraftLines, setPaymentDraftLines] = useState<Line[]>(initial?.linkedPayment?.lines && initial.linkedPayment.lines.length >= 2 ? initial.linkedPayment.lines : [emptyLine(), emptyLine()]);
  const [paymentDate, setPaymentDate] = useState(initial?.linkedPayment?.date ?? "");
  const [paymentDateTouched, setPaymentDateTouched] = useState(Boolean(initial?.linkedPayment?.date));
  const [activeSheet, setActiveSheet] = useState<Sheet>("ACCOUNTING");
  const [includeTaxReport, setIncludeTaxReport] = useState(initial?.includeTaxReport ?? Boolean(autokeyDocumentId || autokeyDraftId));
  const taxReportLocked = Boolean(initial?.taxReportLocked);
  const [taxInvoiceDate, setTaxInvoiceDate] = useState(initial?.taxInvoiceDate ?? initial?.date ?? defaultDate);
  const [claimPeriod, setClaimPeriod] = useState(initial?.claimPeriod ?? (initial?.date ?? defaultDate).slice(0, 7));
  const initialWhtItems = initial?.linkedPayment?.whtTaxReviews?.length
    ? initial.linkedPayment.whtTaxReviews
    : initial?.whtTaxReviews?.length
      ? initial.whtTaxReviews
      : [];
  const initialWht = initialWhtItems[0] ?? initial?.linkedPayment?.whtTaxReview ?? initial?.whtTaxReview ?? (autokeyTaxReview?.whtFormType ? {
    formType: autokeyTaxReview.whtFormType,
    payDate: initial?.date ?? defaultDate,
    incomeType: autokeyTaxReview.incomeType ?? "",
    ratePercent: autokeyTaxReview.whtRatePercent ?? 0,
  } : null);
  const [whtFormType, setWhtFormType] = useState<"PND3" | "PND53" | "">(initialWht?.formType ?? "");
  const [showWhtTab, setShowWhtTab] = useState(Boolean(initialWht?.formType));
  const [whtPayDate, setWhtPayDate] = useState(initialWht?.payDate ?? initial?.linkedPayment?.date ?? initial?.date ?? defaultDate);
  const [whtIncomeType, setWhtIncomeType] = useState(initialWht?.incomeType ?? "");
  const [whtRatePercent, setWhtRatePercent] = useState(initialWht?.ratePercent ? String(initialWht.ratePercent) : "");
  const [whtBaseText, setWhtBaseText] = useState(initialWht?.baseAmountSatang ? inputMoney(initialWht.baseAmountSatang) : "");
  const [whtPartnerId, setWhtPartnerId] = useState(initialWht?.partnerId ?? initial?.linkedPayment?.lines.find((line) => line.partnerId)?.partnerId ?? initial?.lines.find((line) => line.partnerId)?.partnerId ?? "");
  const [extraWhtItems, setExtraWhtItems] = useState<JournalWhtTaxReview[]>(initialWhtItems.slice(1));
  const [issuedWhtCertificates, setIssuedWhtCertificates] = useState(
    initial?.whtCertificates?.length
      ? initial.whtCertificates
      : initial?.whtCertificate
        ? [initial.whtCertificate]
        : [],
  );
  const [issuingWhtCertificate, setIssuingWhtCertificate] = useState(false);
  const [settlesEntryId, setSettlesEntryId] = useState(initial?.settlesEntryId ?? "");
  const [outstandingPurchases, setOutstandingPurchases] = useState<OutstandingPurchase[]>([]);
  const [loadingPurchases, setLoadingPurchases] = useState(false);
  const initialPaymentAccountId = (initial?.linkedPayment?.lines ?? initial?.lines)?.find((line) => {
    const account = accounts.find((item) => item.id === line.accountId);
    return account?.code.startsWith("111") || account?.code.startsWith("112");
  })?.accountId ?? accounts.find((account) => account.code === "11111")?.id ?? "";
  const [settlementPaymentAccountId, setSettlementPaymentAccountId] = useState(initialPaymentAccountId);
  const [submitting, setSubmitting] = useState(false);
  // ค้างสถานะ "กำลังบันทึก" ไว้จนหน้าสมุดรายวันขึ้นจอจริง — ของเดิมปุ่มกลับมากดได้ทั้งที่ยังไม่ไปไหน
  const [navigating, startTransition] = useTransition();
  const busy = submitting || navigating || refreshing || issuingWhtCertificate;
  const [error, setError] = useState<string | null>(null);
  const isSalesWorkflow = journalType === "SALES" || journalType === "RECEIPT";
  const primaryDocumentLabel = journalType === "PAYMENT" ? "PY" : journalType === "RECEIPT" ? "RV" : isSalesWorkflow ? "SV" : "PV";
  const postedPaymentMode = readOnly && allowPostedPayment;

  const totals = useMemo(() => {
    let debit = 0;
    let credit = 0;
    for (const l of lines) {
      debit += satang(l.debit);
      credit += satang(l.credit);
    }
    return { debit, credit, diff: debit - credit };
  }, [lines]);
  const paymentTotals = useMemo(() => paymentDraftLines.reduce((totals, line) => ({ debit: totals.debit + satang(line.debit), credit: totals.credit + satang(line.credit) }), { debit: 0, credit: 0 }), [paymentDraftLines]);

  const filledLines = lines.filter((l) => l.accountId && (satang(l.debit) !== 0 || satang(l.credit) !== 0));
  const isAutokey = Boolean(autokeyDocumentId || autokeyDraftId);
  const accountById = useMemo(() => new Map(accounts.map((account) => [account.id, account])), [accounts]);
  const receiptDebitAccounts = useMemo(
    () => accounts.filter((account) => (
      account.type === "EXPENSE"
      || (account.type === "ASSET" && account.code !== "11122.01" && !/กสิกร|kasikorn/i.test(account.nameTh))
    )),
    [accounts],
  );
  const receiptKasikornAccounts = useMemo(
    () => accounts.filter((account) => account.code === "11122.01" || /กสิกร|kasikorn/i.test(account.nameTh)),
    [accounts],
  );
  const taxLines = useMemo(
    () => lines.map((line, index) => ({ line, index, account: accountById.get(line.accountId) })).filter((item) => Boolean(item.account?.vatRole || ["27123", "27124", "2130"].includes(item.account?.code ?? ""))),
    [accountById, lines],
  );
  const paymentTaxLines = useMemo(
    () => paymentDraftLines.map((line, index) => ({ line, index, account: accountById.get(line.accountId) })).filter((item) => Boolean(item.account?.vatRole || ["27123", "27124", "2130"].includes(item.account?.code ?? ""))),
    [accountById, paymentDraftLines],
  );
  const vatLines = taxLines.filter(({ account }) => account?.vatRole === "INPUT" || account?.vatRole === "OUTPUT");
  const paymentLines = useMemo(
    () => lines.map((line, index) => ({ line, index, account: accountById.get(line.accountId) })).filter(({ line, account }) => {
      if (!account) return false;
      return Boolean(line.partnerId) || account.code.startsWith("111") || account.code.startsWith("112") || account.code.startsWith("11310") || account.code.startsWith("2110");
    }),
    [accountById, lines],
  );
  const selectedPurchase = outstandingPurchases.find((item) => item.id === settlesEntryId) ?? null;
  const paymentAccounts = accounts.filter((account) => account.code.startsWith("111") || account.code.startsWith("112"));
  const currentPurchasePayable = useMemo(() => {
    if (!["PURCHASE", "PAYMENT"].includes(journalType) || isAutokey || initial?.sourceType === "AI_AUTOKEY") return null;
    const paymentDebitAccountIds = new Set(paymentDraftLines
      .filter((line) => satang(line.debit) - satang(line.credit) > 0)
      .map((line) => line.accountId));
    for (const [index, line] of lines.entries()) {
      const account = accountById.get(line.accountId);
      const amountSatang = satang(line.credit) - satang(line.debit);
      // รองรับหนี้สินค้างจ่ายทุกบัญชีที่แท็บ 3 เดบิตกลับ ไม่จำกัดเฉพาะ 2110
      // และต้องทำงานต่อได้แม้เอกสารเดิมถูกแปลงจาก PY เป็น PV ร่างแล้ว
      const isSettlementLiability = account?.code === "2110"
        || (account?.type === "LIABILITY" && paymentDebitAccountIds.has(line.accountId));
      if (isSettlementLiability && line.partnerId && amountSatang > 0) {
        const partner = partners.find((item) => item.id === line.partnerId);
        return { index, line, account, amountSatang, partnerName: partner?.name ?? "คู่ค้า" };
      }
    }
    return null;
  }, [accountById, initial?.sourceType, isAutokey, journalType, lines, partners, paymentDraftLines]);
  const currentSalesReceivable = useMemo(() => {
    if (journalType !== "SALES" || isAutokey) return null;
    for (const [index, line] of lines.entries()) {
      const account = accountById.get(line.accountId);
      const amountSatang = satang(line.debit) - satang(line.credit);
      if (account?.code === "11310" && line.partnerId && amountSatang > 0) {
        const partner = partners.find((item) => item.id === line.partnerId);
        return { index, line, account, amountSatang, partnerName: partner?.name ?? "ลูกค้า" };
      }
    }
    return null;
  }, [accountById, isAutokey, journalType, lines, partners]);
  const currentSettlementTarget = currentPurchasePayable ?? currentSalesReceivable;
  const currentPurchaseBase = useMemo(() => lines.reduce((sum, line) => {
    const account = accountById.get(line.accountId);
    const debitSide = satang(line.debit) - satang(line.credit);
    return account && !account.vatRole && account.code !== "2110" && debitSide > 0 ? sum + debitSide : sum;
  }, 0), [accountById, lines]);
  const missingTaxDocNo = includeTaxReport && taxLines.some(({ line, account }) => (account?.vatRole === "INPUT" || account?.vatRole === "OUTPUT") && !line.docNo.trim());
  const primaryWhtPayableAmount = useMemo(() => taxLines.reduce((sum, { line, account }) => account?.type === "LIABILITY" && (account.vatRole === "WHT" || ["27123", "27124", "2130"].includes(account.code)) ? sum + satang(line.credit) - satang(line.debit) : sum, 0), [taxLines]);
  const paymentWhtPayableAmount = useMemo(() => paymentTaxLines.reduce((sum, { line, account }) => account?.type === "LIABILITY" && (account.vatRole === "WHT" || ["27123", "27124", "2130"].includes(account.code)) ? sum + satang(line.credit) - satang(line.debit) : sum, 0), [paymentTaxLines]);
  const paymentWhtReceivableAmount = useMemo(() => paymentTaxLines.reduce((sum, { line, account }) => account?.code === "1160" && account.type === "ASSET" ? sum + satang(line.debit) - satang(line.credit) : sum, 0), [paymentTaxLines]);
  const whtPayableAmount = isSalesWorkflow ? paymentWhtReceivableAmount : paymentWhtPayableAmount > 0 ? paymentWhtPayableAmount : primaryWhtPayableAmount;
  const derivedWhtBaseAmount = useMemo(() => lines.reduce((sum, line) => {
    const account = accountById.get(line.accountId);
    const amount = isSalesWorkflow ? satang(line.credit) - satang(line.debit) : satang(line.debit) - satang(line.credit);
    return account && !account.vatRole && account.code !== "11310" && account.code !== "2110" && amount > 0 ? sum + amount : sum;
  }, 0), [accountById, isSalesWorkflow, lines]);
  const whtBaseAmount = whtBaseText.trim() ? Math.abs(satang(whtBaseText)) : derivedWhtBaseAmount;
  const expectedWhtAmount = withholdingFromPercent(whtBaseAmount, whtRatePercent).amount;
  const primaryWhtItem: JournalWhtTaxReview | null = useMemo(() => whtFormType ? {
    formType: whtFormType,
    payDate: whtPayDate,
    incomeType: whtIncomeType.trim(),
    ratePercent: Number(whtRatePercent),
    baseAmountSatang: whtBaseAmount,
    ...(whtPartnerId ? { partnerId: whtPartnerId } : {}),
  } : null, [whtBaseAmount, whtFormType, whtIncomeType, whtPartnerId, whtPayDate, whtRatePercent]);
  const currentWhtItems = useMemo(() => [...(primaryWhtItem ? [primaryWhtItem] : []), ...(!isSalesWorkflow ? extraWhtItems : [])], [extraWhtItems, isSalesWorkflow, primaryWhtItem]);
  const totalExpectedWhtAmount = currentWhtItems.reduce((sum, item) => sum + withholdingFromPercent(item.baseAmountSatang ?? 0, item.ratePercent).amount, 0);
  const hasWhtPayable = whtPayableAmount > 0;
  const requiredWhtAccountCode = isSalesWorkflow ? "1160" : whtFormType === "PND53" ? "27124" : "27123";
  const acceptedWhtAccountCodes = whtFormType === "PND3" ? ["27123", "2130"] : [requiredWhtAccountCode];
  const createsCurrentWht = Boolean(currentSettlementTarget && currentWhtItems.length && totalExpectedWhtAmount > 0);
  const effectiveWhtPayableAmount = hasWhtPayable ? whtPayableAmount : createsCurrentWht ? totalExpectedWhtAmount : 0;
  const whtAccountMatches = currentWhtItems.every((item) => {
    const acceptedCodes = item.formType === "PND53" ? ["27124"] : ["27123", "2130"];
    return [...taxLines, ...paymentTaxLines].some(({ line, account }) => acceptedCodes.includes(account?.code ?? "") && (!item.partnerId || line.partnerId === item.partnerId) && (isSalesWorkflow ? satang(line.debit) - satang(line.credit) : satang(line.credit) - satang(line.debit)) > 0)
      || Boolean(currentSettlementTarget && accounts.some((account) => acceptedCodes.includes(account.code)));
  });
  const whtReviewReady = currentWhtItems.length === 0
    ? !hasWhtPayable
    : currentWhtItems.every((item) => Boolean(item.payDate && item.incomeType.trim() && item.partnerId) && item.ratePercent > 0 && (item.baseAmountSatang ?? 0) > 0)
      && effectiveWhtPayableAmount > 0 && totalExpectedWhtAmount === effectiveWhtPayableAmount && whtAccountMatches;
  const taxReviewReady = !autokeyTaxReview?.whtFormType || ((autokeyTaxReview.whtRatePercent ?? 0) > 0 && Boolean(autokeyTaxReview.incomeType?.trim()));
  const effectiveSettlementPaymentAccountId = paymentDraftLines.find((line) => {
    const account = accountById.get(line.accountId);
    return Boolean(account && (account.code.startsWith("111") || account.code.startsWith("112")) && (satang(line.debit) !== 0 || satang(line.credit) !== 0));
  })?.accountId ?? settlementPaymentAccountId;
  const requiresPurchasePair = (journalType === "PURCHASE" || journalType === "SALES" || (journalType === "PAYMENT" && Boolean(currentPurchasePayable))) && !isAutokey && initial?.sourceType !== "AI_AUTOKEY";
  const filledPaymentDraftLines = paymentDraftLines.filter((line) => line.accountId && (satang(line.debit) !== 0 || satang(line.credit) !== 0));
  const paymentStarted = Boolean(initial?.linkedPayment?.id || paymentDateTouched || filledPaymentDraftLines.length);
  const purchasePairReady = !requiresPurchasePair || Boolean(currentSettlementTarget && paymentDate && effectiveSettlementPaymentAccountId && paymentTotals.debit > 0 && paymentTotals.debit === paymentTotals.credit && filledPaymentDraftLines.length >= 2);
  const paymentReadyOrAbsent = !paymentStarted || purchasePairReady;
  const standalonePaymentDescription = description.trim() || filledPaymentDraftLines.find((line) => line.memo.trim())?.memo.trim() || "";
  // แท็บ 3 ใช้คีย์ PY โดยตรงได้เมื่อแท็บ 1 ยังว่าง เช่น ค่าใช้จ่ายที่จ่ายทันทีโดยไม่ตั้งเจ้าหนี้
  const standalonePaymentReady = mode === "create"
    && filledLines.length === 0
    && paymentTotals.debit > 0
    && paymentTotals.debit === paymentTotals.credit
    && filledPaymentDraftLines.length >= 2
    && standalonePaymentDescription.length > 0
    && whtReviewReady;
  const standalonePaymentDraftReady = mode === "create"
    && filledLines.length === 0
    && paymentTotals.debit > 0
    && paymentTotals.debit === paymentTotals.credit
    && filledPaymentDraftLines.length >= 2
    && standalonePaymentDescription.length > 0;
  const canSaveDraftPrimary = totals.diff === 0 && totals.debit > 0 && filledLines.length >= 2 && description.trim().length > 0;
  const canSavePrimary = totals.diff === 0 && totals.debit > 0 && filledLines.length >= 2 && description.trim().length > 0 && taxReviewReady && (!paymentStarted || whtReviewReady) && !missingTaxDocNo && paymentReadyOrAbsent;
  const canSaveDraft = canSaveDraftPrimary || standalonePaymentDraftReady;
  const canSave = canSavePrimary || standalonePaymentReady;
  const documentPartnerId = lines.find((line) => line.partnerId && partners.some((partner) => partner.id === line.partnerId && partner.type === "CREDITOR"))?.partnerId ?? "";
  const autoPaymentSignatureRef = useRef<string | null>(null);
  // PY/RV ที่บันทึกแล้วเป็นข้อมูลต้นฉบับของแท็บ 3 ต้องไม่ถูก useEffect สร้างใหม่ตอนเปิด PV/SV
  const paymentLinesEditedRef = useRef(Boolean(initial?.linkedPayment?.lines?.length));

  useEffect(() => {
    // เมื่อแท็บ 3 มีบัญชีภาษีหัก ณ ที่จ่าย ต้องแสดงแท็บ 4 เพื่อบังคับตรวจรายละเอียด ภ.ง.ด. ชุดเดียวกัน
    if (paymentWhtPayableAmount > 0) setShowWhtTab(true);
  }, [paymentWhtPayableAmount]);

  useEffect(() => {
    if (activeSheet !== "PAYMENT" && activeSheet !== "WHT") return;
    let cancelled = false;
    setLoadingPurchases(true);
    const query = settlesEntryId ? `?includeId=${encodeURIComponent(settlesEntryId)}` : "";
    fetch(`/api/accounting/journal/outstanding-purchases${query}`)
      .then((response) => response.json())
      .then((data) => { if (!cancelled) setOutstandingPurchases(Array.isArray(data.rows) ? data.rows : []); })
      .catch(() => { if (!cancelled) setOutstandingPurchases([]); })
      .finally(() => { if (!cancelled) setLoadingPurchases(false); });
    return () => { cancelled = true; };
  }, [activeSheet, settlesEntryId]);

  useEffect(() => {
    if (!settlesEntryId || !settlementPaymentAccountId) return;
    const purchase = outstandingPurchases.find((item) => item.id === settlesEntryId);
    if (!purchase) return;
    const generatedWht = currentWhtItems.map((item) => {
      const amount = withholdingFromPercent(item.baseAmountSatang ?? 0, item.ratePercent).amount;
      const account = accounts.find((candidate) => candidate.code === (item.formType === "PND53" ? "27124" : "27123")) ?? (item.formType === "PND3" ? accounts.find((candidate) => candidate.code === "2130") : undefined);
      return { item, amount, account };
    }).filter((item) => item.amount > 0 && item.account);
    const totalWht = generatedWht.reduce((sum, item) => sum + item.amount, 0);
    const netPayment = purchase.amountSatang - totalWht;
    if (netPayment <= 0) return;
    setLines([
      { ...emptyLine(), accountId: purchase.payableAccountId, debit: inputMoney(purchase.amountSatang), partnerId: purchase.partnerId, memo: `ตัดเจ้าหนี้ ${purchase.entryNo}` },
      { ...emptyLine(), accountId: settlementPaymentAccountId, credit: inputMoney(netPayment), partnerId: purchase.partnerId, memo: generatedWht.length ? "จ่ายสุทธิหลังหักภาษี ณ ที่จ่าย" : "จ่ายชำระเจ้าหนี้" },
      ...generatedWht.map(({ item, amount, account }) => ({ ...emptyLine(), accountId: account!.id, credit: inputMoney(amount), partnerId: item.partnerId || purchase.partnerId, memo: `ภาษีหัก ณ ที่จ่าย ${item.formType}` })),
    ]);
  }, [accounts, currentWhtItems, outstandingPurchases, settlesEntryId, settlementPaymentAccountId]);

  useEffect(() => {
    if (!currentSettlementTarget || !settlementPaymentAccountId) return;
    // ยังไม่รู้วันจ่าย = ยังไม่สร้างรายการ PY/RV อัตโนมัติ ผู้ใช้เริ่มการชำระเมื่อเลือกวันที่ในแท็บ 3
    if (!paymentDateTouched) return;
    // เมื่อนักบัญชีเริ่มแก้แท็บ 3 เอง ต้องถือว่ารายการชุดนั้นเป็นต้นฉบับ
    // ห้ามการเปลี่ยนแท็บ 4 หรือข้อมูลต้นทางสร้างรายการอัตโนมัติมาเขียนทับ
    if (paymentLinesEditedRef.current) return;
    const generatedWht = currentWhtItems.map((item) => {
      const amount = withholdingFromPercent(item.baseAmountSatang ?? 0, item.ratePercent).amount;
      const accountCode = isSalesWorkflow ? "1160" : item.formType === "PND53" ? "27124" : "27123";
      const account = accounts.find((candidate) => candidate.code === accountCode) ?? (!isSalesWorkflow && item.formType === "PND3" ? accounts.find((candidate) => candidate.code === "2130") : undefined);
      return { item, amount, account };
    }).filter((item) => item.amount > 0 && item.account);
    const totalWht = generatedWht.reduce((sum, item) => sum + item.amount, 0);
    // สร้างรายการชำระอัตโนมัติเฉพาะตอนที่ต้นทาง/บัญชีจ่าย/ภาษีเปลี่ยนจริง
    // ห้ามรันซ้ำจากการแก้บรรทัดในแท็บ 3 เพราะจะเขียนทับรายการที่นักบัญชีกรอกเอง
    const autoPaymentSignature = JSON.stringify({
      accountId: currentSettlementTarget.line.accountId,
      amountSatang: currentSettlementTarget.amountSatang,
      partnerId: currentSettlementTarget.line.partnerId,
      docNo: currentSettlementTarget.line.docNo,
      settlementPaymentAccountId,
      isSalesWorkflow,
      wht: generatedWht.map(({ item, amount, account }) => ({
        accountId: account!.id,
        amount,
        formType: item.formType,
        partnerId: item.partnerId,
      })),
    });
    if (autoPaymentSignatureRef.current === autoPaymentSignature) return;
    autoPaymentSignatureRef.current = autoPaymentSignature;
    setPaymentDraftLines(isSalesWorkflow ? [
      { ...emptyLine(), accountId: settlementPaymentAccountId, debit: inputMoney(currentSettlementTarget.amountSatang - totalWht), partnerId: currentSettlementTarget.line.partnerId, memo: generatedWht.length ? "รับเงินสุทธิหลังถูกหักภาษี ณ ที่จ่าย" : "รับชำระลูกหนี้", docNo: currentSettlementTarget.line.docNo },
      ...generatedWht.map(({ item, amount, account }) => ({ ...emptyLine(), accountId: account!.id, debit: inputMoney(amount), partnerId: item.partnerId || currentSettlementTarget.line.partnerId, memo: "ภาษีถูกหัก ณ ที่จ่าย", docNo: currentSettlementTarget.line.docNo })),
      { ...emptyLine(), accountId: currentSettlementTarget.line.accountId, credit: inputMoney(currentSettlementTarget.amountSatang), partnerId: currentSettlementTarget.line.partnerId, memo: "ตัดลูกหนี้จากแท็บ 1", docNo: currentSettlementTarget.line.docNo },
    ] : [
      { ...emptyLine(), accountId: currentSettlementTarget.line.accountId, debit: inputMoney(currentSettlementTarget.amountSatang), partnerId: currentSettlementTarget.line.partnerId, memo: "กลับรายการตั้งหนี้จากแท็บ 1", docNo: currentSettlementTarget.line.docNo },
      { ...emptyLine(), accountId: settlementPaymentAccountId, credit: inputMoney(currentSettlementTarget.amountSatang - totalWht), partnerId: currentSettlementTarget.line.partnerId, memo: generatedWht.length ? "จ่ายสุทธิหลังหักภาษี ณ ที่จ่าย" : "จ่ายชำระเจ้าหนี้", docNo: currentSettlementTarget.line.docNo },
      ...generatedWht.map(({ item, amount, account }) => ({ ...emptyLine(), accountId: account!.id, credit: inputMoney(amount), partnerId: item.partnerId || currentSettlementTarget.line.partnerId, memo: `ภาษีหัก ณ ที่จ่าย ${item.formType}`, docNo: currentSettlementTarget.line.docNo })),
    ]);
  }, [accounts, currentSettlementTarget, currentWhtItems, isSalesWorkflow, paymentDateTouched, settlementPaymentAccountId]);

  function update(i: number, patch: Partial<Line>) {
    setLines((prev) => prev.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
  }

  function startLineDrag(event: DragEvent<HTMLButtonElement>, index: number) {
    if (readOnly) {
      event.preventDefault();
      return;
    }
    setDraggedLineIndex(index);
    setDragOverLineIndex(index);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", String(index));
  }

  function dropLine(event: DragEvent<HTMLTableRowElement>, targetIndex: number) {
    event.preventDefault();
    const sourceIndex = draggedLineIndex ?? Number(event.dataTransfer.getData("text/plain"));
    if (!Number.isInteger(sourceIndex) || sourceIndex < 0 || sourceIndex === targetIndex) {
      setDraggedLineIndex(null);
      setDragOverLineIndex(null);
      return;
    }
    setLines((current) => reorderList(current, sourceIndex, targetIndex));
    setDraggedLineIndex(null);
    setDragOverLineIndex(null);
  }

  function endLineDrag() {
    setDraggedLineIndex(null);
    setDragOverLineIndex(null);
  }

  function startPaymentLineDrag(event: DragEvent<HTMLButtonElement>, index: number) {
    if (readOnly && !postedPaymentMode) {
      event.preventDefault();
      return;
    }
    setDraggedPaymentLineIndex(index);
    setDragOverPaymentLineIndex(index);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", String(index));
  }

  function dropPaymentLine(event: DragEvent<HTMLTableRowElement>, targetIndex: number) {
    event.preventDefault();
    const sourceIndex = draggedPaymentLineIndex ?? Number(event.dataTransfer.getData("text/plain"));
    paymentLinesEditedRef.current = true;
    setPaymentDraftLines((current) => reorderList(current, sourceIndex, targetIndex));
    setDraggedPaymentLineIndex(null);
    setDragOverPaymentLineIndex(null);
  }

  function endPaymentLineDrag() {
    setDraggedPaymentLineIndex(null);
    setDragOverPaymentLineIndex(null);
  }

  function applyWhtOrder(items: JournalWhtTaxReview[]) {
    const [first, ...rest] = items;
    if (!first) return;
    setWhtFormType(first.formType);
    setWhtPayDate(first.payDate);
    setWhtIncomeType(first.incomeType);
    setWhtRatePercent(first.ratePercent ? String(first.ratePercent) : "");
    setWhtBaseText(first.baseAmountSatang ? inputMoney(first.baseAmountSatang) : "");
    setWhtPartnerId(first.partnerId ?? "");
    setExtraWhtItems(rest);
  }

  function startWhtDrag(event: DragEvent<HTMLButtonElement>, index: number) {
    if ((readOnly && !postedPaymentMode) || currentWhtItems.length < 2) {
      event.preventDefault();
      return;
    }
    setDraggedWhtIndex(index);
    setDragOverWhtIndex(index);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", String(index));
  }

  function dropWht(event: DragEvent<HTMLDivElement>, targetIndex: number) {
    event.preventDefault();
    event.stopPropagation();
    const sourceIndex = draggedWhtIndex ?? Number(event.dataTransfer.getData("text/plain"));
    applyWhtOrder(reorderList(currentWhtItems, sourceIndex, targetIndex));
    setDraggedWhtIndex(null);
    setDragOverWhtIndex(null);
  }

  function endWhtDrag() {
    setDraggedWhtIndex(null);
    setDragOverWhtIndex(null);
  }

  function addPurchaseTaxLine() {
    const source = vatLines.find(({ account }) => account?.vatRole === "INPUT");
    if (!source) return;
    // หนึ่งบรรทัดภาษีซื้อเท่ากับหนึ่งใบกำกับในรายงาน จึงคัดลอกเฉพาะบัญชี/คู่ค้า
    // แต่เว้นเลขที่และยอดภาษีไว้ให้กรอกตามเอกสารใบใหม่ ไม่คัดลอกยอดเดิมจนเกิดภาษีซ้ำ
    setLines((prev) => [...prev, {
      ...emptyLine(),
      accountId: source.line.accountId,
      branchId: source.line.branchId,
      partnerId: source.line.partnerId,
      memo: "ภาษีซื้อ",
      taxInvoiceDate,
    }]);
  }

  function updateVatAmount(i: number, role: "INPUT" | "OUTPUT", value: string) {
    const normalized = value.trimStart();
    const isNegative = normalized.startsWith("-") || normalized.startsWith("(");
    const unsigned = isNegative ? normalized.replace(/^-/, "").replace(/^\(/, "") : value;
    const debitSide = role === "INPUT" ? !isNegative : isNegative;
    update(i, debitSide ? { debit: unsigned, credit: "" } : { debit: "", credit: unsigned });
  }

  function updatePaymentLine(i: number, patch: Partial<Line>) {
    paymentLinesEditedRef.current = true;
    setPaymentDraftLines((prev) => prev.map((line, index) => index === i ? { ...line, ...patch } : line));
    if (patch.accountId && i === 1) setSettlementPaymentAccountId(patch.accountId);
    if (patch.accountId && accountById.get(patch.accountId)?.vatRole === "WHT") setShowWhtTab(true);
  }

  function selectPurchaseForPayment(id: string) {
    setSettlesEntryId(id);
    const purchase = outstandingPurchases.find((item) => item.id === id);
    if (!purchase) return;
    setJournalType("PAYMENT");
    setDescription(`จ่ายชำระ ${purchase.entryNo} · ${purchase.partnerName}`);
    setWhtPayDate(date);
    setWhtBaseText(inputMoney(purchase.baseAmountSatang));
  }

  function selectWhtForm(formType: "PND3" | "PND53" | "") {
    setWhtFormType(formType);
    setShowWhtTab(true);
    if (formType && !whtPartnerId) setWhtPartnerId(currentSettlementTarget?.line.partnerId ?? selectedPurchase?.partnerId ?? "");
    if (formType && !whtBaseText.trim()) setWhtBaseText(inputMoney(selectedPurchase?.baseAmountSatang ?? (isSalesWorkflow ? derivedWhtBaseAmount : currentPurchaseBase)));
  }

  function addWhtItem() {
    const partnerId = currentSettlementTarget?.line.partnerId ?? selectedPurchase?.partnerId ?? "";
    setExtraWhtItems((items) => [...items, {
      formType: "PND53",
      payDate: whtPayDate || date,
      incomeType: "",
      ratePercent: 3,
      baseAmountSatang: 0,
      ...(partnerId ? { partnerId } : {}),
    }]);
    setShowWhtTab(true);
  }

  function updateExtraWhtItem(index: number, patch: Partial<JournalWhtTaxReview>) {
    setExtraWhtItems((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item));
  }

  async function issueWhtCertificate() {
    const targetEntryId = initial?.whtCertificateEntryId ?? entryId;
    if (!targetEntryId) return;
    setIssuingWhtCertificate(true);
    setError(null);
    try {
      const response = await fetch(`/api/accounting/journal/${targetEntryId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "syncWht" }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error || "สร้างหนังสือรับรองไม่สำเร็จ");
        return;
      }
      const certificates = Array.isArray(data.certificates)
        ? data.certificates
        : data.certificate
          ? [data.certificate]
          : [];
      setIssuedWhtCertificates(certificates);
      refresh();
    } finally {
      setIssuingWhtCertificate(false);
    }
  }

  function updatePartner(i: number, partnerId: string) {
    const partner = partners.find((item) => item.id === partnerId);
    const linkedAccountId = partner ? resolvePartnerAccountId(partner.type, accounts) : null;
    // ผู้ใช้ที่เลือกบัญชีไว้แล้วย่อมตั้งใจเลือกเอง จึงเติมบัญชีคู่ค้าเฉพาะบรรทัดว่างเท่านั้น
    update(i, {
      partnerId,
      ...(!lines[i].accountId && linkedAccountId ? { accountId: linkedAccountId } : {}),
    });
  }

  function updateDocumentPartner(partnerId: string) {
    // คู่ค้าหัวเอกสารเป็นค่าเดียวกับทุกบรรทัด เพื่อไม่ให้ PV/PY และรายงานภาษีอ้างอิงคนละรายโดยไม่ตั้งใจ
    setLines((current) => current.map((line) => ({ ...line, partnerId })));
    setWhtPartnerId(partnerId);
  }

  function moveNegativeToOppositeSide(i: number, side: "debit" | "credit") {
    const amount = satang(lines[i][side]);
    if (amount >= 0) return;
    const opposite = side === "debit" ? "credit" : "debit";
    update(i, { [side]: "", [opposite]: inputMoney(amount) });
  }

  async function submit(postNow: boolean) {
    setSubmitting(true);
    setError(null);
    const url = mode === "edit" ? `/api/accounting/journal/${entryId}` : "/api/accounting/journal";
    const method = mode === "edit" ? "PATCH" : "POST";
    const saveStandalonePayment = mode === "create" && standalonePaymentReady && filledLines.length === 0;
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        date: saveStandalonePayment ? paymentDate : date,
        journalType: saveStandalonePayment ? (isSalesWorkflow ? "RECEIPT" : "PAYMENT") : journalType,
        description: saveStandalonePayment ? standalonePaymentDescription : description,
        postNow,
        lines: saveStandalonePayment ? filledPaymentDraftLines : filledLines,
        includeTaxReport: saveStandalonePayment ? false : includeTaxReport,
        taxInvoiceDate: saveStandalonePayment || !vatLines.some(({ account }) => account?.vatRole === "INPUT") ? null : taxInvoiceDate,
        taxClaimPeriod: claimPeriod,
        settlesEntryId: saveStandalonePayment ? null : settlesEntryId || null,
        createPaymentFromCurrent: saveStandalonePayment ? false : Boolean(paymentStarted && currentSettlementTarget && effectiveSettlementPaymentAccountId && purchasePairReady),
        paymentAccountId: saveStandalonePayment ? null : effectiveSettlementPaymentAccountId || null,
        paymentDate,
        paymentLines: saveStandalonePayment ? [] : filledPaymentDraftLines,
        autokeyDocumentId, autokeyDraftId, autokeyTaxReview,
        receiptCertificateId: sourceReceiptCertificateId || null,
        // บันทึกร่างต้องส่งบรรทัดแท็บ 4 แม้ยังกรอกไม่ครบหรือแท็บ 3 ยังไม่พร้อม
        // เซิร์ฟเวอร์จะเก็บเป็น pending และย้ายไป PY/RV เมื่อเอกสารชำระสมบูรณ์
        whtTaxReview: currentWhtItems.length ? (isSalesWorkflow ? primaryWhtItem : currentWhtItems) : null,
      }),
    });
    const data = await res.json();
    setSubmitting(false);
    if (!res.ok) {
      setError(data.error ?? "บันทึกไม่สำเร็จ");
      return;
    }
    if (mode === "create" && onSaved) {
      // หลายหน้าต้องอยู่หน้าเดิมเพื่อให้ผู้ใช้ตรวจและบันทึกหน้าถัดไปได้ทันที
      onSaved(data.entry);
      refresh();
      return;
    }
    if (mode === "edit" && !postNow) {
      // แก้ร่างแล้วไม่ผ่านรายการ — กลับไปหน้ารายการ ให้กดผ่านรายการจากตรงนั้นได้เหมือนร่างทั่วไป
      startTransition(() => {
        router.push("/accounting/journal");
        router.refresh();
      });
      return;
    }
    if (mode === "edit" && postNow) {
      // แก้ร่างแล้วกดผ่านรายการทันที — ต้องยิงผ่านรายการอีกครั้งเพราะ PATCH เก็บเป็นร่างเสมอ
      const postRes = await fetch(`/api/accounting/journal/${entryId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "post" }),
      });
      const postData = await postRes.json();
      if (!postRes.ok) {
        setError(postData.error ?? "บันทึกร่างสำเร็จ แต่ผ่านรายการไม่สำเร็จ — ไปกดผ่านรายการที่หน้าสมุดรายวันแทนได้");
        return;
      }
    }
    if (postNow) {
      const savedEntryId = mode === "edit" ? entryId : data.entry?.id;
      if (savedEntryId) {
        startTransition(() => {
          router.replace(`/accounting/journal/${savedEntryId}/edit?posted=1`);
          router.refresh();
        });
        return;
      }
    }
    startTransition(() => {
      router.push("/accounting/journal");
      router.refresh();
    });
  }

  async function submitPostedPayment(postNow: boolean) {
    if (!entryId) return;
    if (!paymentDate) {
      setActiveSheet("PAYMENT");
      setError(isSalesWorkflow ? "กรุณาระบุวันที่รับชำระ" : "กรุณาระบุวันที่จ่ายชำระ");
      return;
    }
    if (!purchasePairReady) {
      setActiveSheet("PAYMENT");
      setError(isSalesWorkflow ? "กรุณาตรวจรายการรับชำระให้เดบิตเท่ากับเครดิต" : "กรุณาตรวจรายการจ่ายชำระให้เดบิตเท่ากับเครดิต");
      return;
    }
    if (!whtReviewReady) {
      setActiveSheet("WHT");
      setError(`กรุณากรอกรายละเอียด${isSalesWorkflow ? "ภาษีถูกหัก ณ ที่จ่าย" : "ภาษีหัก ณ ที่จ่าย"}ให้ครบ`);
      return;
    }
    setSubmitting(true);
    setError(null);
    const response = await fetch(`/api/accounting/journal/${entryId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "savePayment",
        postNow,
        paymentDate,
        paymentAccountId: effectiveSettlementPaymentAccountId || null,
        paymentLines: filledPaymentDraftLines,
        whtTaxReview: currentWhtItems.length ? (isSalesWorkflow ? primaryWhtItem : currentWhtItems) : null,
      }),
    });
    const data = await response.json();
    setSubmitting(false);
    if (!response.ok) {
      setError(data.error ?? "บันทึกการชำระไม่สำเร็จ");
      return;
    }
    startTransition(() => {
      router.refresh();
    });
  }

  function attemptSubmit(postNow: boolean) {
    const ready = postNow ? canSave : canSaveDraft;
    if (ready) {
      void submit(postNow);
      return;
    }
    if (filledLines.length < 2 || totals.debit <= 0 || totals.diff !== 0 || !description.trim()) {
      setActiveSheet("ACCOUNTING");
      setError(!description.trim()
        ? "กรุณากรอกคำอธิบายรายการในแท็บ 1 ก่อนบันทึก"
        : totals.diff !== 0
          ? `เดบิตและเครดิตในแท็บ 1 ต่างกัน ${fmt(Math.abs(totals.diff))} บาท`
          : "กรุณาลงบัญชีในแท็บ 1 ให้ครบอย่างน้อย 2 บรรทัด");
      return;
    }
    if (missingTaxDocNo || !taxReviewReady) {
      setActiveSheet("TAX");
      setError(missingTaxDocNo ? "กรุณากรอกเลขที่ใบกำกับในแท็บ 2 ข้อมูลภาษี" : "กรุณาตรวจข้อมูลภาษีในแท็บ 2 ให้ครบ");
      return;
    }
    if (paymentStarted && !purchasePairReady) {
      setActiveSheet("PAYMENT");
      setError(isSalesWorkflow ? "กรุณาตรวจรายการตัดลูกหนี้และบัญชีรับเงินในแท็บ 3 ให้เดบิตเท่ากับเครดิตก่อนผ่านรายการ" : "กรุณาตรวจรายการตัดเจ้าหนี้และบัญชีจ่ายในแท็บ 3 ให้เดบิตเท่ากับเครดิตก่อนผ่านรายการ");
      return;
    }
    if (!whtReviewReady) {
      setActiveSheet("WHT");
      setError(`กรุณากรอกรายละเอียด${isSalesWorkflow ? "ภาษีถูกหัก ณ ที่จ่าย" : "ภาษีหัก ณ ที่จ่าย"}ในแท็บ 4 ให้ครบ`);
      return;
    }
    setError("กรุณาตรวจข้อมูลที่จำเป็นให้ครบก่อนบันทึก");
  }

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5">
      <div className="mb-5 flex gap-1 overflow-x-auto border-b border-gray-200" role="tablist" aria-label="ส่วนงานใบสำคัญ">
        {([
          { value: "ACCOUNTING" as const, label: isSalesWorkflow ? "1  บันทึกขาย/ตั้งลูกหนี้" : "1  บันทึกซื้อ/ค่าใช้จ่าย", icon: BookOpen },
          { value: "TAX" as const, label: isSalesWorkflow ? "2  ข้อมูลภาษีขาย" : "2  ข้อมูลภาษีซื้อ", icon: ReceiptText },
          { value: "PAYMENT" as const, label: isSalesWorkflow ? "3  การรับชำระ" : "3  การชำระ", icon: BadgeDollarSign },
          { value: "WHT" as const, label: isSalesWorkflow ? "4  ภาษีถูกหัก ณ ที่จ่าย" : "4  ภาษีหัก ณ ที่จ่าย", icon: ReceiptText },
        ]).map(({ value, label, icon: Icon }) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={activeSheet === value}
            onClick={() => setActiveSheet(value)}
            className={`flex shrink-0 items-center gap-2 border-b-2 px-4 py-3 text-sm font-semibold transition ${activeSheet === value ? "border-brand-600 bg-brand-50/60 text-brand-700" : "border-transparent text-gray-500 hover:bg-gray-50 hover:text-gray-800"}`}
          >
            <Icon size={17} /> {label}
          </button>
        ))}
      </div>

      <fieldset disabled={readOnly && !(postedPaymentMode && (activeSheet === "PAYMENT" || activeSheet === "WHT"))} className="min-w-0 border-0 p-0 disabled:opacity-100">
      {activeSheet === "PAYMENT" ? (
        <div className="mb-4 grid gap-3 sm:grid-cols-3">
          <label className="text-xs text-gray-500">{isSalesWorkflow ? "วันที่รับชำระ (RV)" : "วันที่จ่ายชำระ (PY)"}
            <AccountingDateInput
              value={paymentDate}
              onChange={(nextDate) => {
                setPaymentDate(nextDate);
                setPaymentDateTouched(true);
                setWhtPayDate(nextDate);
              }}
              className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-900"
            />
          </label>
          <label className="text-xs text-gray-500">ประเภทสมุดรายวัน
            <input value={isSalesWorkflow ? "สมุดรายวันรับเงิน" : "สมุดรายวันจ่ายเงิน"} readOnly className="mt-1 w-full rounded-lg border border-gray-200 bg-gray-100 px-3 py-2 text-sm text-gray-700" />
          </label>
          <label className="text-xs text-gray-500">{isSalesWorkflow ? "เลขที่ใบสำคัญรับ" : "เลขที่ใบสำคัญจ่าย"}
            <input value={initial?.linkedPayment?.entryNo ?? `ระบบจะรันเลข ${isSalesWorkflow ? "RV" : "PY"} เมื่อบันทึก`} readOnly className="mt-1 w-full rounded-lg border border-gray-200 bg-gray-100 px-3 py-2 text-sm text-gray-700" />
          </label>
        </div>
      ) : (
        <div className={`mb-4 grid gap-3 ${isSalesWorkflow ? "sm:grid-cols-3" : "sm:grid-cols-2 lg:grid-cols-4"}`}>
          <label className="text-xs text-gray-500">
            {journalType === "PURCHASE" ? "วันที่ตั้งหนี้ (PV)" : journalType === "SALES" ? "วันที่ตั้งลูกหนี้ (SV)" : "วันที่"}
            <AccountingDateInput
              value={date}
              disabled={Boolean(sourceReceiptCertificateId)}
              onChange={(nextDate) => {
                setDate(nextDate);
                if (!paymentDateTouched) {
                  setPaymentDate(nextDate);
                  setWhtPayDate(nextDate);
                }
              }}
              className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-900"
            />
            {sourceReceiptCertificateId && <span className="mt-1 block text-[11px] text-gray-400">ใช้วันที่ “ถึงวันที่” จากใบรับรอง</span>}
          </label>
          {!isSalesWorkflow && <label className="text-xs text-gray-500">
            ซัพพลายเออร์
            <div className="mt-1">
              <PartnerCombobox
                partners={partners.filter((partner) => partner.type === "CREDITOR")}
                value={documentPartnerId}
                onChange={updateDocumentPartner}
                showBranch
                showAddress
              />
            </div>
          </label>}
          <label className="text-xs text-gray-500">
            ประเภทสมุดรายวัน
            <select
              value={journalType}
              onChange={(e) => setJournalType(e.target.value)}
              className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-900"
            >
              {JOURNAL_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs text-gray-500">
            คำอธิบายรายการ
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="เช่น ยอดยกมา ณ 1 ม.ค. 2569"
              list="je-desc-suggestions"
              className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-900"
            />
          </label>
        </div>
      )}

      {activeSheet === "ACCOUNTING" && <div role="tabpanel">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold text-gray-900">{isSalesWorkflow ? "รายการขายและตั้งลูกหนี้" : "รายการลงบัญชี"}</h2>
            <p className="text-xs text-gray-500">บันทึกบัญชีเดบิตและเครดิต ส่วนข้อมูลใบกำกับให้กรอกที่แท็บข้อมูลภาษี · จับไอคอนด้านซ้ายเพื่อลากสลับลำดับบรรทัด</p>
          </div>
          {entryId ? (
            <a href={`/print/journal/${entryId}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
              <Printer size={15} /> พิมพ์ {primaryDocumentLabel}
            </a>
          ) : (
            <button type="button" disabled className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-400 opacity-60">
              <Printer size={15} /> พิมพ์ {primaryDocumentLabel} หลังบันทึก
            </button>
          )}
        </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[76rem] text-sm">
          <thead>
            <tr className="border-b border-gray-200 text-xs uppercase tracking-wide text-gray-400">
              <th className="w-10 py-2 pr-1"><span className="sr-only">จัดลำดับ</span></th>
              <th className="py-2 pr-2 text-left font-medium">บัญชี</th>
              <th className="w-28 py-2 px-2 text-right font-medium">เดบิต</th>
              <th className="w-28 py-2 px-2 text-right font-medium">เครดิต</th>
              <th className="w-36 py-2 px-2 text-left font-medium">สาขา (ถ้ามี)</th>
              <th className="w-40 py-2 px-2 text-left font-medium">ซัพพลายเออร์ (ถ้ามี)</th>
              <th className="py-2 px-2 text-left font-medium">หมายเหตุ</th>
              <th className="w-10" />
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr
                key={i}
                onDragOver={(event) => {
                  if (readOnly || draggedLineIndex === null) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                  setDragOverLineIndex(i);
                }}
                onDrop={(event) => dropLine(event, i)}
                className={`border-b transition-colors ${dragOverLineIndex === i && draggedLineIndex !== i ? "border-brand-300 bg-brand-50" : "border-gray-50"} ${draggedLineIndex === i ? "opacity-50" : ""}`}
              >
                <td className="py-1.5 pr-1 text-center">
                  <button
                    type="button"
                    draggable={!readOnly}
                    disabled={readOnly}
                    onDragStart={(event) => startLineDrag(event, i)}
                    onDragEnd={endLineDrag}
                    className="inline-flex cursor-grab touch-none items-center justify-center rounded p-1.5 text-gray-300 hover:bg-gray-100 hover:text-gray-600 active:cursor-grabbing disabled:cursor-default disabled:opacity-30"
                    aria-label={`ลากเพื่อจัดลำดับบรรทัด ${i + 1}`}
                    title="ลากขึ้นหรือลงเพื่อจัดลำดับ"
                  >
                    <GripVertical size={17} />
                  </button>
                </td>
                <td className="py-1.5 pr-2">
                  <AccountCombobox
                    accounts={sourceReceiptCertificateId
                      ? satang(l.credit) > 0 ? receiptKasikornAccounts : receiptDebitAccounts
                      : accounts}
                    value={l.accountId}
                    onChange={(accountId) => update(i, { accountId })}
                  />
                </td>
                <td className="py-1.5 px-2">
                  <input
                    inputMode="decimal"
                    value={l.debit}
                    onChange={(e) => update(i, { debit: e.target.value, credit: e.target.value ? "" : l.credit })}
                    onBlur={() => moveNegativeToOppositeSide(i, "debit")}
                    className="w-full rounded-lg border border-gray-200 px-2 py-1.5 text-right text-sm tabular-nums text-gray-900"
                  />
                </td>
                <td className="py-1.5 px-2">
                  <input
                    inputMode="decimal"
                    value={l.credit}
                    onChange={(e) => update(i, { credit: e.target.value, debit: e.target.value ? "" : l.debit })}
                    onBlur={() => moveNegativeToOppositeSide(i, "credit")}
                    className="w-full rounded-lg border border-gray-200 px-2 py-1.5 text-right text-sm tabular-nums text-gray-900"
                  />
                </td>
                <td className="py-1.5 px-2">
                  <select
                    value={l.branchId}
                    onChange={(e) => update(i, { branchId: e.target.value })}
                    className="w-full rounded-lg border border-gray-200 px-2 py-1.5 text-sm text-gray-900"
                  >
                    <option value="">— ไม่ระบุ —</option>
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="py-1.5 px-2">
                  <PartnerCombobox partners={partners} value={l.partnerId} onChange={(partnerId) => updatePartner(i, partnerId)} showBranch />
                </td>
                <td className="py-1.5 px-2">
                  <input
                    value={l.memo}
                    onChange={(e) => update(i, { memo: e.target.value })}
                    list="je-memo-suggestions"
                    className="w-full rounded-lg border border-gray-200 px-2 py-1.5 text-sm text-gray-900"
                  />
                </td>
                <td className="py-1.5 text-right">
                  {lines.length > 2 && (
                    <button
                      type="button"
                      onClick={() => setLines((prev) => prev.filter((_, idx) => idx !== i))}
                      className="rounded p-1 text-gray-300 hover:bg-rose-50 hover:text-rose-500"
                      aria-label="ลบบรรทัด"
                    >
                      <Trash2 size={15} />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-gray-800 font-semibold tabular-nums">
              <td />
              <td className="py-2 pr-2 text-right">รวม</td>
              <td className="py-2 px-2 text-right">{fmt(totals.debit)}</td>
              <td className="py-2 px-2 text-right">{fmt(totals.credit)}</td>
              <td colSpan={4} className="py-2 px-2">
                {totals.diff === 0 ? (
                  totals.debit > 0 && <span className="text-sm font-medium text-emerald-600">✓ ลงตัว</span>
                ) : (
                  <span className="text-sm font-medium text-rose-600">
                    ต่างกัน {fmt(Math.abs(totals.diff))} บาท ({totals.diff > 0 ? "เดบิตเกิน" : "เครดิตเกิน"})
                  </span>
                )}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      <p className="mt-2 text-xs text-gray-400">ใส่ยอดติดลบหรือวงเล็บได้ ระบบจะย้ายจำนวนไปฝั่งเดบิต/เครดิตตรงข้ามให้อัตโนมัติ</p>

      <button
        type="button"
        onClick={() => setLines((prev) => [...prev, { ...emptyLine(), partnerId: documentPartnerId }])}
        className="mt-3 flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50"
      >
        <Plus size={15} /> เพิ่มบรรทัด
      </button>
      </div>}

      {activeSheet === "TAX" && (
        <div role="tabpanel" className="space-y-4">
          <div className="flex flex-col gap-3 rounded-xl border border-sky-200 bg-sky-50/60 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-semibold text-gray-900">{isSalesWorkflow ? "ข้อมูลภาษีขายของใบสำคัญ" : "ข้อมูลภาษีซื้อของใบสำคัญ"}</h2>
              <p className="mt-1 text-xs text-gray-500">ระบบดึงบรรทัดบัญชีภาษีจากแท็บลงบัญชี และใช้เลขที่ใบกำกับกับคู่ค้าชุดนี้ในรายงานภาษี</p>
            </div>
            <label className={`flex items-center gap-2 rounded-lg border bg-white px-3 py-2 text-sm ${isAutokey || taxReportLocked ? "cursor-not-allowed text-gray-500" : "cursor-pointer text-gray-700"}`}>
              <input
                type="checkbox"
                checked={includeTaxReport}
                disabled={isAutokey || taxReportLocked}
                onChange={(event) => setIncludeTaxReport(event.target.checked)}
                className="h-4 w-4 rounded border-gray-300 text-brand-600"
              />
              นำข้อมูลเข้ารายงานภาษี
            </label>
          </div>

          {includeTaxReport && vatLines.some(({ account }) => account?.vatRole === "INPUT") && (
            <div className="grid max-w-2xl gap-3 sm:grid-cols-2">
              <label className="block text-xs text-gray-600">วันที่ตามใบกำกับภาษี
                <AccountingDateInput
                  required
                  value={taxInvoiceDate}
                  onChange={(value) => {
                    setTaxInvoiceDate(value);
                    const invoiceMonth = value.slice(0, 7);
                    if (invoiceMonth && claimPeriod < invoiceMonth) setClaimPeriod(invoiceMonth);
                  }}
                  ariaLabel="วันที่ตามใบกำกับภาษี"
                  className="mt-1 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm"
                />
                <span className="mt-1 block text-[11px] text-gray-500">วันที่นี้จะแสดงในรายงานภาษีซื้อ แยกจากวันที่ตั้งหนี้ในแท็บ 1</span>
              </label>
              <label className="block text-xs text-gray-600">เคลมในงวดภาษี
                <PurchaseTaxClaimPeriodSelect
                  invoiceDate={taxInvoiceDate}
                  value={claimPeriod}
                  onChange={setClaimPeriod}
                  className="mt-1 w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900"
                />
                <span className="mt-1 block text-[11px] text-gray-500">ยอดภาษีซื้อจะถูกนับในงวดที่เลือก</span>
              </label>
            </div>
          )}

          {vatLines.length === 0 ? (
            <div className="rounded-xl border border-dashed border-gray-300 px-6 py-10 text-center">
              <ReceiptText className="mx-auto text-gray-300" size={32} />
              <p className="mt-2 text-sm font-medium text-gray-700">ยังไม่มีบรรทัดบัญชีภาษี</p>
              <p className="mt-1 text-xs text-gray-500">กลับไปแท็บลงบัญชี แล้วเลือกบัญชีภาษีซื้อหรือภาษีขาย ส่วนภาษีหัก ณ ที่จ่ายอยู่แท็บ 4</p>
              <button type="button" onClick={() => setActiveSheet("ACCOUNTING")} className="mt-3 text-sm font-medium text-brand-700 underline">ไปแท็บลงบัญชี</button>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-gray-500">{isSalesWorkflow ? "แต่ละบรรทัดจะแสดงแยกในรายงานภาษีขาย" : "ใบสำคัญเดียวเพิ่มใบกำกับภาษีซื้อได้หลายรายการ แต่ละบรรทัดจะแสดงแยกในรายงานภาษีซื้อ"}</p>
                {includeTaxReport && !isSalesWorkflow && !taxReportLocked && vatLines.some(({ account }) => account?.vatRole === "INPUT") && (
                  <button
                    type="button"
                    onClick={addPurchaseTaxLine}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-sky-300 bg-white px-3 py-2 text-sm font-medium text-sky-700 hover:bg-sky-50"
                  >
                    <Plus size={15} /> เพิ่มรายการใบกำกับภาษี
                  </button>
                )}
              </div>
              <div className="overflow-x-auto">
              <table className="w-full min-w-[68rem] text-sm">
                <thead>
                  <tr className="border-b border-gray-200 text-xs text-gray-400">
                    <th className="w-10 py-2 pr-1"><span className="sr-only">จัดลำดับ</span></th>
                    <th className="py-2 pr-2 text-left font-medium">ประเภทภาษี</th>
                    <th className="py-2 px-2 text-left font-medium">บัญชีภาษี</th>
                    <th className="py-2 px-2 text-left font-medium">คู่ค้า</th>
                    <th className="py-2 px-2 text-left font-medium">เลขที่ใบกำกับ/เอกสาร</th>
                    <th className="py-2 px-2 text-left font-medium">วันที่ใบกำกับภาษี</th>
                    <th className="py-2 px-2 text-right font-medium">จำนวนภาษี</th>
                    <th className="w-10 py-2 pl-2"><span className="sr-only">จัดการ</span></th>
                  </tr>
                </thead>
                <tbody>
                  {vatLines.map(({ line, index, account }) => {
                    const roleLabel = account?.vatRole === "INPUT" ? "ภาษีซื้อ" : account?.vatRole === "OUTPUT" ? "ภาษีขาย" : "ภาษีหัก ณ ที่จ่าย";
                    const role = account?.vatRole === "OUTPUT" ? "OUTPUT" : "INPUT";
                    const amountValue = role === "INPUT"
                      ? line.credit.trim() ? `-${line.credit}` : line.debit
                      : line.debit.trim() ? `-${line.debit}` : line.credit;
                    const sameRoleCount = vatLines.filter(({ account: itemAccount }) => itemAccount?.vatRole === account?.vatRole).length;
                    return (
                      <tr
                        key={index}
                        onDragOver={(event) => {
                          if (readOnly || taxReportLocked || draggedLineIndex === null) return;
                          event.preventDefault();
                          event.dataTransfer.dropEffect = "move";
                          setDragOverLineIndex(index);
                        }}
                        onDrop={(event) => dropLine(event, index)}
                        className={`border-b transition-colors ${dragOverLineIndex === index && draggedLineIndex !== index ? "border-sky-300 bg-sky-50" : "border-gray-100"} ${draggedLineIndex === index ? "opacity-50" : ""}`}
                      >
                        <td className="py-2 pr-1 text-center">
                          <button
                            type="button"
                            draggable={!readOnly && !taxReportLocked}
                            disabled={readOnly || taxReportLocked}
                            onDragStart={(event) => startLineDrag(event, index)}
                            onDragEnd={endLineDrag}
                            className="inline-flex cursor-grab touch-none items-center justify-center rounded p-1.5 text-gray-300 hover:bg-gray-100 hover:text-gray-600 active:cursor-grabbing disabled:cursor-default disabled:opacity-30"
                            aria-label={`ลากเพื่อจัดลำดับบรรทัดภาษี ${index + 1}`}
                            title="ลากขึ้นหรือลงเพื่อจัดลำดับ"
                          >
                            <GripVertical size={17} />
                          </button>
                        </td>
                        <td className="py-3 pr-2"><span className="rounded-full bg-sky-100 px-2.5 py-1 text-xs font-semibold text-sky-700">{roleLabel}</span></td>
                        <td className="py-3 px-2 font-medium text-gray-800">{account?.code} {account?.nameTh}</td>
                        <td className="py-2 px-2"><PartnerCombobox partners={partners} value={line.partnerId} onChange={(partnerId) => updatePartner(index, partnerId)} showBranch /></td>
                        <td className="py-2 px-2">
                          <input
                            value={line.docNo}
                            onChange={(event) => update(index, { docNo: event.target.value })}
                            placeholder="เลขที่ตามใบกำกับ"
                            className={`w-full rounded-lg border px-2 py-1.5 font-mono text-sm text-gray-900 placeholder:font-sans ${includeTaxReport && account?.vatRole !== "WHT" && !line.docNo.trim() ? "border-amber-400 bg-amber-50" : "border-gray-200"}`}
                          />
                        </td>
                        <td className="py-2 px-2">
                          <AccountingDateInput
                            required={includeTaxReport && account?.vatRole === "INPUT"}
                            value={line.taxInvoiceDate || taxInvoiceDate}
                            onChange={(value) => update(index, { taxInvoiceDate: value })}
                            ariaLabel={`วันที่ใบกำกับภาษี ${line.docNo || index + 1}`}
                            className="w-full rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm text-gray-900"
                          />
                        </td>
                        <td className="py-2 px-2">
                          <input
                            inputMode="decimal"
                            value={amountValue}
                            onChange={(event) => updateVatAmount(index, role, event.target.value)}
                            placeholder="0.00"
                            className="w-full rounded-lg border border-gray-200 px-2 py-1.5 text-right font-mono text-sm text-gray-900"
                          />
                        </td>
                        <td className="py-2 pl-2 text-right">
                          {!taxReportLocked && sameRoleCount > 1 && (
                            <button
                              type="button"
                              onClick={() => setLines((prev) => prev.filter((_, lineIndex) => lineIndex !== index))}
                              className="rounded p-1 text-gray-300 hover:bg-rose-50 hover:text-rose-500"
                              aria-label="ลบรายการใบกำกับภาษี"
                            >
                              <Trash2 size={15} />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            </div>
          )}
          {false && hasWhtPayable && (
            <div className="rounded-xl border border-violet-200 bg-violet-50/50 p-4">
              <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="font-semibold text-gray-900">รายละเอียดภาษีหัก ณ ที่จ่าย</h3>
                  <p className="mt-1 text-xs text-gray-500">ข้อมูลชุดนี้จะสร้างหนังสือรับรอง 50 ทวิ และเข้ารายงาน ภ.ง.ด. เมื่อใบสำคัญผ่านรายการ</p>
                </div>
                <div className="text-right text-xs text-gray-500">
                  <div>ฐานภาษี <strong className="text-gray-900">{fmt(whtBaseAmount)}</strong></div>
                  <div>ยอดหักในบัญชี <strong className="text-gray-900">{fmt(whtPayableAmount)}</strong></div>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className="text-xs text-gray-600">แบบที่ยื่น
                  <select value={whtFormType} onChange={(event) => setWhtFormType(event.target.value as "PND3" | "PND53" | "")} className="mt-1 w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900">
                    <option value="">— เลือกแบบ —</option>
                    <option value="PND3">{isSalesWorkflow ? "หนังสือรับรอง ภ.ง.ด.3" : WHT_FORM_LABELS.PND3}</option>
                    <option value="PND53">{isSalesWorkflow ? "หนังสือรับรอง ภ.ง.ด.53" : WHT_FORM_LABELS.PND53}</option>
                  </select>
                </label>
                <label className="text-xs text-gray-600">วันที่จ่าย
                  <AccountingDateInput value={whtPayDate} onChange={setWhtPayDate} className="mt-1 w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900" />
                </label>
                <label className="text-xs text-gray-600">ประเภทเงินได้
                  <select value={whtIncomeType} onChange={(event) => {
                    const incomeType = event.target.value;
                    const selected = WHT_INCOME_TYPES.find((item) => item.label === incomeType);
                    setWhtIncomeType(incomeType);
                    if (selected) setWhtRatePercent(String(selected.rate * 100));
                  }} className="mt-1 w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900">
                    <option value="">— เลือกประเภทเงินได้ —</option>
                    {WHT_INCOME_TYPES.map((item) => <option key={item.label} value={item.label}>{item.label}</option>)}
                  </select>
                </label>
                <label className="text-xs text-gray-600">อัตราหัก (%)
                  <input inputMode="decimal" value={whtRatePercent} onChange={(event) => setWhtRatePercent(event.target.value)} className="mt-1 w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-right text-sm text-gray-900" />
                </label>
              </div>
              {!whtReviewReady && (
                <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
                  {!whtFormType || !whtIncomeType || !whtRatePercent
                    ? "กรอกรายละเอียดหัก ณ ที่จ่ายให้ครบ"
                    : !whtAccountMatches
                      ? `${whtFormType === "PND53" ? "ภ.ง.ด.53" : "ภ.ง.ด.3"} ต้องลงบัญชีภาษีหัก ณ ที่จ่ายรหัส ${requiredWhtAccountCode}`
                      : `ยอดหักตามฐานและอัตราควรเป็น ${fmt(expectedWhtAmount)} บาท แต่บรรทัดบัญชีเป็น ${fmt(whtPayableAmount)} บาท`}
                </p>
              )}
            </div>
          )}
          {missingTaxDocNo && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">กรุณากรอกเลขที่ใบกำกับของบรรทัดภาษีซื้อ/ภาษีขายก่อนบันทึก เพื่อให้ข้อมูลในรายงานภาษีครบถ้วน</p>}
        </div>
      )}

      {activeSheet === "PAYMENT" && (
        <div role="tabpanel" className="space-y-4">
          <div className="flex justify-end">
            {initial?.linkedPayment?.id ? (
              <a href={`/print/journal/${initial.linkedPayment.id}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
                <Printer size={15} /> พิมพ์ {isSalesWorkflow ? "RV" : "PY"}
              </a>
            ) : (
              <button type="button" disabled className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-400 opacity-60">
                <Printer size={15} /> พิมพ์ {isSalesWorkflow ? "RV" : "PY"} หลังบันทึก
              </button>
            )}
          </div>
          {paymentDraftLines.length >= 0 ? (
            <div className="overflow-x-auto rounded-xl border border-gray-200">
              <table className="w-full min-w-[72rem] text-sm">
                <thead className="bg-gray-50 text-xs text-gray-500"><tr><th className="w-10 px-2 py-2"><span className="sr-only">จัดลำดับ</span></th><th className="px-3 py-2 text-left">บัญชี</th><th className="px-3 py-2 text-right">เดบิต</th><th className="px-3 py-2 text-right">เครดิต</th><th className="px-3 py-2 text-left">คู่ค้า</th><th className="px-3 py-2 text-left">คำอธิบายรายการ</th><th className="w-10" /></tr></thead>
                <tbody>
                  {paymentDraftLines.map((line, index) => <tr
                    key={index}
                    onDragOver={(event) => {
                      if ((readOnly && !postedPaymentMode) || draggedPaymentLineIndex === null) return;
                      event.preventDefault();
                      event.dataTransfer.dropEffect = "move";
                      setDragOverPaymentLineIndex(index);
                    }}
                    onDrop={(event) => dropPaymentLine(event, index)}
                    className={`border-t transition-colors ${dragOverPaymentLineIndex === index && draggedPaymentLineIndex !== index ? "border-brand-300 bg-brand-50" : "border-gray-100"} ${draggedPaymentLineIndex === index ? "opacity-50" : ""}`}
                  >
                    <td className="px-2 py-2 text-center"><button type="button" draggable={!readOnly || postedPaymentMode} disabled={readOnly && !postedPaymentMode} onDragStart={(event) => startPaymentLineDrag(event, index)} onDragEnd={endPaymentLineDrag} className="inline-flex cursor-grab touch-none items-center justify-center rounded p-1.5 text-gray-300 hover:bg-gray-100 hover:text-gray-600 active:cursor-grabbing disabled:cursor-default disabled:opacity-30" aria-label={`ลากเพื่อจัดลำดับบรรทัดการชำระ ${index + 1}`} title="ลากขึ้นหรือลงเพื่อจัดลำดับ"><GripVertical size={17} /></button></td>
                    <td className="px-3 py-2"><AccountCombobox accounts={accounts} value={line.accountId} onChange={(accountId) => updatePaymentLine(index, { accountId })} /></td>
                    <td className="px-3 py-2"><input inputMode="decimal" value={line.debit} onChange={(event) => updatePaymentLine(index, { debit: event.target.value, credit: event.target.value ? "" : line.credit })} className="w-full rounded-lg border border-gray-200 px-2 py-1.5 text-right tabular-nums" /></td>
                    <td className="px-3 py-2"><input inputMode="decimal" value={line.credit} onChange={(event) => updatePaymentLine(index, { credit: event.target.value, debit: event.target.value ? "" : line.debit })} className="w-full rounded-lg border border-gray-200 px-2 py-1.5 text-right tabular-nums" /></td>
                    <td className="px-3 py-2"><PartnerCombobox partners={partners} value={line.partnerId} onChange={(partnerId) => updatePaymentLine(index, { partnerId })} showBranch /></td>
                    <td className="px-3 py-2"><input value={line.memo} onChange={(event) => updatePaymentLine(index, { memo: event.target.value })} className="w-full rounded-lg border border-gray-200 px-2 py-1.5" /></td>
                    <td className="px-2 py-2">{paymentDraftLines.length > 2 && <button type="button" onClick={() => { paymentLinesEditedRef.current = true; setPaymentDraftLines((prev) => prev.filter((_, itemIndex) => itemIndex !== index)); }} className="rounded p-1 text-gray-300 hover:bg-rose-50 hover:text-rose-500"><Trash2 size={15} /></button>}</td>
                  </tr>)}
                </tbody>
                <tfoot className="border-t-2 border-gray-800 font-semibold"><tr><td /><td className="px-3 py-3 text-right">รวม</td><td className="px-3 py-3 text-right tabular-nums">{fmt(paymentTotals.debit)}</td><td className="px-3 py-3 text-right tabular-nums">{fmt(paymentTotals.credit)}</td><td colSpan={3} className="px-3 py-3">{paymentTotals.debit > 0 && paymentTotals.debit === paymentTotals.credit ? <span className="text-emerald-700">✓ เดบิตเท่ากับเครดิต</span> : paymentTotals.debit !== paymentTotals.credit ? <span className="text-rose-600">ต่างกัน {fmt(Math.abs(paymentTotals.debit - paymentTotals.credit))} บาท</span> : null}</td></tr></tfoot>
              </table>
            </div>
          ) : paymentLines.length === 0 ? (
            <div className="rounded-xl border border-dashed border-gray-300 px-6 py-10 text-center">
              <BadgeDollarSign className="mx-auto text-gray-300" size={32} />
              <p className="mt-2 text-sm font-medium text-gray-700">ยังไม่ได้เลือก PV ที่ต้องการจ่าย</p>
              <p className="mt-1 text-xs text-gray-500">เลือก PV ด้านบน แล้วระบบจะสร้างรายการกลับเจ้าหนี้และยอดจ่ายให้อัตโนมัติ</p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-gray-200">
              <table className="w-full min-w-[50rem] text-sm">
                <thead className="bg-gray-50 text-xs text-gray-500">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">บัญชี</th>
                    <th className="px-3 py-2 text-left font-medium">คู่ค้า</th>
                    <th className="px-3 py-2 text-right font-medium">รับชำระ</th>
                    <th className="px-3 py-2 text-right font-medium">จ่ายชำระ</th>
                    <th className="px-3 py-2 text-left font-medium">คำอธิบาย</th>
                  </tr>
                </thead>
                <tbody>
                  {paymentLines.map(({ line, index, account }) => {
                    const isCashBank = Boolean(account?.code.startsWith("111") || account?.code.startsWith("112"));
                    const isDebtor = Boolean(account?.code.startsWith("11310"));
                    const isCreditor = Boolean(account?.code.startsWith("2110"));
                    // เงิน/ธนาคาร: เดบิต=รับ เครดิต=จ่าย, ลูกหนี้: เครดิต=รับชำระ, เจ้าหนี้: เดบิต=จ่ายชำระ
                    const receipt = isCashBank ? satang(line.debit) : isDebtor ? satang(line.credit) : 0;
                    const payment = isCashBank ? satang(line.credit) : isCreditor ? satang(line.debit) : 0;
                    return (
                      <tr key={index} className="border-t border-gray-100">
                        <td className="px-3 py-3 font-medium text-gray-800">{account?.code} {account?.nameTh}</td>
                        <td className="px-3 py-2"><PartnerCombobox partners={partners} value={line.partnerId} onChange={(partnerId) => updatePartner(index, partnerId)} showBranch /></td>
                        <td className="px-3 py-3 text-right font-semibold tabular-nums text-emerald-700">{receipt ? fmt(Math.abs(receipt)) : "—"}</td>
                        <td className="px-3 py-3 text-right font-semibold tabular-nums text-rose-700">{payment ? fmt(Math.abs(payment)) : "—"}</td>
                        <td className="px-3 py-2"><input value={line.memo} onChange={(event) => update(index, { memo: event.target.value })} list="je-memo-suggestions" className="w-full rounded-lg border border-gray-200 px-2 py-1.5 text-sm text-gray-900" /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <button type="button" onClick={() => { paymentLinesEditedRef.current = true; setPaymentDraftLines((prev) => [...prev, emptyLine()]); }} className="flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50"><Plus size={15} /> เพิ่มบรรทัด</button>
          {currentSettlementTarget && !showWhtTab && !whtFormType && <button type="button" onClick={() => { setShowWhtTab(true); setActiveSheet("WHT"); }} className="flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50"><Plus size={15} /> {isSalesWorkflow ? "เพิ่มภาษีถูกหัก ณ ที่จ่าย" : "เพิ่มภาษีหัก ณ ที่จ่าย"}</button>}
          {(showWhtTab || whtFormType) && <button type="button" onClick={() => setActiveSheet("WHT")} className="text-sm font-medium text-brand-700 underline">กรอกรายละเอียด{isSalesWorkflow ? "ภาษีถูกหัก ณ ที่จ่าย" : "ภาษีหัก ณ ที่จ่าย"}ที่แท็บ 4</button>}
        </div>
      )}

      {activeSheet === "WHT" && (
        <div role="tabpanel" className="space-y-4">
          <div>
            <h2 className="font-semibold text-gray-900">{isSalesWorkflow ? "ภาษีถูกหัก ณ ที่จ่ายของการรับชำระ" : "ภาษีหัก ณ ที่จ่ายของการชำระ"}</h2>
            <p className="mt-1 text-xs text-gray-500">{isSalesWorkflow ? "ข้อมูลชุดนี้เชื่อมกับรายการรับชำระในแท็บ 3 และลงบัญชีภาษีถูกหัก ณ ที่จ่าย 1160" : "ข้อมูลชุดนี้เชื่อมกับรายการชำระในแท็บ 3 และใช้ชุดเดียวกับรายงาน ภ.ง.ด. เมื่อผ่านรายการ"}</p>
            {issuedWhtCertificates.length ? (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1.5 text-xs font-semibold text-emerald-800">
                  <CheckCircle2 size={14} /> ออกหนังสือรับรองแล้ว
                </span>
                {issuedWhtCertificates.map((certificate) => (
                  <a
                    key={certificate.id}
                    href={`/print/wht/${certificate.id}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-600 bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm hover:bg-emerald-700"
                  >
                    <Printer size={14} /> เปิด/พิมพ์ {certificate.docNo}
                  </a>
                ))}
              </div>
            ) : readOnly && initial?.canSyncWhtCertificate ? (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1.5 text-xs font-semibold text-amber-800">
                  <Clock3 size={14} /> ยังไม่ได้ออกหนังสือรับรอง
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void issueWhtCertificate()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500 bg-amber-500 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-amber-600 disabled:opacity-50"
                >
                  <Printer size={15} /> {issuingWhtCertificate ? "กำลังออกเอกสาร..." : "ออกหนังสือรับรองหัก ณ ที่จ่าย"}
                </button>
              </div>
            ) : null}
          </div>
          {!currentSettlementTarget && !selectedPurchase && !hasWhtPayable ? (
            <div className="rounded-xl border border-dashed border-gray-300 px-6 py-10 text-center">
              <ReceiptText className="mx-auto text-gray-300" size={32} />
              <p className="mt-2 text-sm font-medium text-gray-700">{isSalesWorkflow ? "กรุณาตั้งลูกหนี้ในแท็บ 1 ก่อน" : "กรุณาเลือก PV ก่อน"}</p>
              <button type="button" onClick={() => setActiveSheet("PAYMENT")} className="mt-3 text-sm font-medium text-brand-700 underline">ไปแท็บ 3 {isSalesWorkflow ? "รับชำระ" : "จ่ายชำระ"}</button>
            </div>
          ) : (
            <div className="rounded-xl border border-violet-200 bg-violet-50/50 p-4">
              <div
                onDragOver={(event) => {
                  if ((readOnly && !postedPaymentMode) || draggedWhtIndex === null || currentWhtItems.length < 2) return;
                  event.preventDefault();
                  event.stopPropagation();
                  event.dataTransfer.dropEffect = "move";
                  setDragOverWhtIndex(0);
                }}
                onDrop={(event) => dropWht(event, 0)}
                className={`rounded-xl border bg-white p-4 transition-colors ${dragOverWhtIndex === 0 && draggedWhtIndex !== 0 ? "border-violet-400 bg-violet-50" : "border-violet-100"} ${draggedWhtIndex === 0 ? "opacity-50" : ""}`}
              >
              {whtFormType && (
                <div className="mb-3 flex items-center gap-2">
                  <button type="button" draggable={currentWhtItems.length > 1 && (!readOnly || postedPaymentMode)} disabled={currentWhtItems.length < 2 || (readOnly && !postedPaymentMode)} onDragStart={(event) => startWhtDrag(event, 0)} onDragEnd={endWhtDrag} className="inline-flex cursor-grab touch-none items-center justify-center rounded p-1.5 text-gray-300 hover:bg-gray-100 hover:text-gray-600 active:cursor-grabbing disabled:cursor-default disabled:opacity-30" aria-label="ลากเพื่อจัดลำดับภาษีหัก ณ ที่จ่าย 1" title="ลากขึ้นหรือลงเพื่อจัดลำดับ"><GripVertical size={17} /></button>
                  <h3 className="font-semibold text-gray-900">รายการหัก ณ ที่จ่ายลำดับ 1</h3>
                </div>
              )}
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
                {!isSalesWorkflow && (
                  <>
                    <label className="text-xs text-gray-600 lg:col-span-2">ซัพพลายเออร์
                      <div className="mt-1"><PartnerCombobox partners={partners.filter((partner) => partner.type === "CREDITOR")} value={whtPartnerId} onChange={setWhtPartnerId} showBranch showAddress /></div>
                    </label>
                    <div className="rounded-lg border border-violet-100 bg-white px-3 py-2 text-xs text-gray-600 lg:col-span-4">
                      <span className="font-medium text-gray-700">ที่อยู่ในหนังสือรับรอง</span>
                      <p className="mt-1 text-sm text-gray-900">{partners.find((partner) => partner.id === whtPartnerId)?.address?.trim() || "— ยังไม่มีที่อยู่ กรุณาแก้ไขข้อมูลคู่ค้า —"}</p>
                    </div>
                  </>
                )}
                <label className="text-xs text-gray-600">{isSalesWorkflow ? "หนังสือรับรองที่ได้รับ" : "การหักภาษี"}
                  <select value={whtFormType} onChange={(event) => selectWhtForm(event.target.value as "PND3" | "PND53" | "")} className="mt-1 w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900">
                    <option value="">{isSalesWorkflow ? "ไม่มีภาษีถูกหัก ณ ที่จ่าย" : "ไม่หักภาษี ณ ที่จ่าย"}</option>
                    <option value="PND3">{isSalesWorkflow ? "หนังสือรับรอง ภ.ง.ด.3" : WHT_FORM_LABELS.PND3}</option>
                    <option value="PND53">{isSalesWorkflow ? "หนังสือรับรอง ภ.ง.ด.53" : WHT_FORM_LABELS.PND53}</option>
                  </select>
                </label>
                <label className="text-xs text-gray-600">วันที่จ่าย
                  <AccountingDateInput value={whtPayDate} onChange={setWhtPayDate} className="mt-1 w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900" />
                </label>
                <label className="text-xs text-gray-600">ประเภทเงินได้
                  <select disabled={!whtFormType} value={whtIncomeType} onChange={(event) => {
                    const incomeType = event.target.value;
                    const selected = WHT_INCOME_TYPES.find((item) => item.label === incomeType);
                    setWhtIncomeType(incomeType);
                    if (selected) setWhtRatePercent(String(selected.rate * 100));
                  }} className="mt-1 w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900 disabled:bg-gray-100">
                    <option value="">— เลือกประเภทเงินได้ —</option>
                    {whtIncomeType && !WHT_INCOME_TYPES.some((item) => item.label === whtIncomeType) && <option value={whtIncomeType}>{whtIncomeType}</option>}
                    {WHT_INCOME_TYPES.map((item) => <option key={item.label} value={item.label}>{item.label}</option>)}
                  </select>
                </label>
                <label className="text-xs text-gray-600">ฐานภาษี (บาท)
                  <input disabled={!whtFormType} inputMode="decimal" value={whtBaseText} onChange={(event) => setWhtBaseText(event.target.value)} className="mt-1 w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-right text-sm text-gray-900 disabled:bg-gray-100" />
                </label>
                <label className="text-xs text-gray-600">อัตราหัก (%)
                  <input disabled={!whtFormType} inputMode="decimal" value={whtRatePercent} onChange={(event) => setWhtRatePercent(event.target.value)} className="mt-1 w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-right text-sm text-gray-900 disabled:bg-gray-100" />
                </label>
              </div>
              {whtFormType ? (
                <div className={`mt-4 grid gap-3 rounded-lg bg-violet-50 p-3 text-sm ${isSalesWorkflow ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
                  <div>ฐานภาษี <strong className="block text-gray-900">{fmt(whtBaseAmount)} บาท</strong></div>
                  <div>{isSalesWorkflow ? "ภาษีถูกหัก ณ ที่จ่าย" : "ภาษีหัก ณ ที่จ่าย"} <strong className="block text-violet-700">{fmt(expectedWhtAmount)} บาท</strong></div>
                  {isSalesWorkflow && <div>รับสุทธิ <strong className="block text-emerald-700">{fmt(Math.max(0, (selectedPurchase?.amountSatang ?? currentSettlementTarget?.amountSatang ?? totals.debit) - expectedWhtAmount))} บาท</strong></div>}
                </div>
              ) : <p className="mt-3 text-sm text-gray-600">รายการนี้จะ{isSalesWorkflow ? "รับ" : "จ่าย"}เต็มจำนวนโดยไม่มีภาษี{isSalesWorkflow ? "ถูก" : ""}หัก ณ ที่จ่าย</p>}
              </div>
              {!isSalesWorkflow && extraWhtItems.map((item, index) => {
                const itemPartner = partners.find((partner) => partner.id === item.partnerId);
                const itemAmount = withholdingFromPercent(item.baseAmountSatang ?? 0, item.ratePercent).amount;
                return (
                  <div
                    key={index}
                    onDragOver={(event) => {
                      if ((readOnly && !postedPaymentMode) || draggedWhtIndex === null) return;
                      event.preventDefault();
                      event.stopPropagation();
                      event.dataTransfer.dropEffect = "move";
                      setDragOverWhtIndex(index + 1);
                    }}
                    onDrop={(event) => dropWht(event, index + 1)}
                    className={`mt-4 rounded-xl border bg-white p-4 transition-colors ${dragOverWhtIndex === index + 1 && draggedWhtIndex !== index + 1 ? "border-violet-400 bg-violet-50" : "border-violet-200"} ${draggedWhtIndex === index + 1 ? "opacity-50" : ""}`}
                  >
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <button type="button" draggable={currentWhtItems.length > 1 && (!readOnly || postedPaymentMode)} disabled={currentWhtItems.length < 2 || (readOnly && !postedPaymentMode)} onDragStart={(event) => startWhtDrag(event, index + 1)} onDragEnd={endWhtDrag} className="inline-flex cursor-grab touch-none items-center justify-center rounded p-1.5 text-gray-300 hover:bg-gray-100 hover:text-gray-600 active:cursor-grabbing disabled:cursor-default disabled:opacity-30" aria-label={`ลากเพื่อจัดลำดับภาษีหัก ณ ที่จ่าย ${index + 2}`} title="ลากขึ้นหรือลงเพื่อจัดลำดับ"><GripVertical size={17} /></button>
                        <h3 className="font-semibold text-gray-900">รายการหัก ณ ที่จ่ายลำดับ {index + 2}</h3>
                      </div>
                      <button type="button" onClick={() => setExtraWhtItems((items) => items.filter((_, itemIndex) => itemIndex !== index))} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-rose-600 hover:bg-rose-50"><Trash2 size={14} /> ลบรายการ</button>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
                      <label className="text-xs text-gray-600 lg:col-span-2">ซัพพลายเออร์
                        <div className="mt-1"><PartnerCombobox partners={partners.filter((partner) => partner.type === "CREDITOR")} value={item.partnerId ?? ""} onChange={(partnerId) => updateExtraWhtItem(index, { partnerId })} showBranch showAddress /></div>
                      </label>
                      <div className="rounded-lg border border-gray-100 bg-gray-50 px-3 py-2 text-xs text-gray-600 lg:col-span-4"><span className="font-medium text-gray-700">ที่อยู่ในหนังสือรับรอง</span><p className="mt-1 text-sm text-gray-900">{itemPartner?.address?.trim() || "— ยังไม่มีที่อยู่ กรุณาแก้ไขข้อมูลคู่ค้า —"}</p></div>
                      <label className="text-xs text-gray-600">การหักภาษี<select value={item.formType} onChange={(event) => updateExtraWhtItem(index, { formType: event.target.value as "PND3" | "PND53" })} className="mt-1 w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm"><option value="PND3">{WHT_FORM_LABELS.PND3}</option><option value="PND53">{WHT_FORM_LABELS.PND53}</option></select></label>
                      <label className="text-xs text-gray-600">วันที่จ่าย<AccountingDateInput value={item.payDate} onChange={(payDate) => updateExtraWhtItem(index, { payDate })} className="mt-1 w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm" /></label>
                      <label className="text-xs text-gray-600 lg:col-span-2">ประเภทเงินได้<select value={item.incomeType} onChange={(event) => { const incomeType = event.target.value; const selected = WHT_INCOME_TYPES.find((option) => option.label === incomeType); updateExtraWhtItem(index, { incomeType, ...(selected ? { ratePercent: selected.rate * 100 } : {}) }); }} className="mt-1 w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm"><option value="">— เลือกประเภทเงินได้ —</option>{WHT_INCOME_TYPES.map((option) => <option key={option.label} value={option.label}>{option.label}</option>)}</select></label>
                      <label className="text-xs text-gray-600">ฐานภาษี (บาท)<input key={`${index}-${item.partnerId ?? ""}`} inputMode="decimal" defaultValue={item.baseAmountSatang ? inputMoney(item.baseAmountSatang) : ""} onChange={(event) => updateExtraWhtItem(index, { baseAmountSatang: Math.abs(satang(event.target.value)) })} className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-right text-sm" /></label>
                      <label className="text-xs text-gray-600">อัตราหัก (%)<input inputMode="decimal" value={item.ratePercent || ""} onChange={(event) => updateExtraWhtItem(index, { ratePercent: Number(event.target.value) })} className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-right text-sm" /></label>
                    </div>
                    <div className="mt-3 rounded-lg bg-violet-50 px-3 py-2 text-sm">ภาษีหัก ณ ที่จ่าย <strong className="text-violet-700">{fmt(itemAmount)} บาท</strong></div>
                  </div>
                );
              })}
              {!isSalesWorkflow && whtFormType && (
                <button type="button" onClick={addWhtItem} className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-violet-300 bg-white px-3 py-2 text-sm font-medium text-violet-700 hover:bg-violet-50"><Plus size={15} /> เพิ่มบรรทัดภาษีหัก ณ ที่จ่าย</button>
              )}
              {!whtReviewReady && (
                <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
                  {!whtFormType || !whtIncomeType || !whtRatePercent
                    ? "กรอกรายละเอียดหัก ณ ที่จ่ายให้ครบ"
                    : !whtAccountMatches
                      ? `${isSalesWorkflow ? "ภาษีถูกหัก ณ ที่จ่าย" : whtFormType === "PND53" ? "ภ.ง.ด.53" : "ภ.ง.ด.3"} ต้องลงบัญชีรหัส ${requiredWhtAccountCode}`
                      : `ยอดหักตามฐานและอัตราควรเป็น ${fmt(expectedWhtAmount)} บาท แต่บรรทัดบัญชีเป็น ${fmt(whtPayableAmount)} บาท`}
                </p>
              )}
            </div>
          )}
        </div>
      )}
      </fieldset>

      {error && <p className="mt-4 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}

      {!readOnly && entryId && (
        <p className="mt-4 rounded-lg bg-blue-50 px-3 py-2 text-xs text-blue-700">
          หากเปลี่ยนวันที่หรือประเภทสมุดรายวัน ระบบจะรันเลขที่ใบสำคัญใหม่ตามสมุดและงวดที่แก้ไขเมื่อบันทึก
        </p>
      )}
      {(!readOnly || postedPaymentMode) && <div className="mt-5 flex flex-wrap gap-2">
        {postedPaymentMode ? <>
          <button type="button" disabled={busy} onClick={() => void submitPostedPayment(true)} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-40">
            {busy ? "กำลังบันทึก..." : isSalesWorkflow ? "บันทึกและผ่านรายการรับชำระ" : "บันทึกและผ่านรายการชำระ"}
          </button>
          <button type="button" disabled={busy} onClick={() => void submitPostedPayment(false)} className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-40">
            {busy ? "กำลังบันทึก..." : isSalesWorkflow ? "บันทึกร่างการรับชำระ" : "บันทึกร่างการชำระ"}
          </button>
        </> : <>
        {!isAutokey && <button
          type="button"
          disabled={busy}
          onClick={() => attemptSubmit(true)}
          className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-40"
        >
          {busy ? "กำลังบันทึก..." : "บันทึกและผ่านรายการ"}
        </button>
        }
        <button
          type="button"
          disabled={busy}
          onClick={() => attemptSubmit(false)}
          className={`rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-40 ${isAutokey ? "bg-violet-600 text-white hover:bg-violet-700" : "border border-gray-200 text-gray-700 hover:bg-gray-50"}`}
        >
          {busy ? "กำลังบันทึก..." : mode === "edit" ? "บันทึกการแก้ไข (ยังเป็นร่าง)" : paymentStarted && currentSalesReceivable ? "บันทึก SV และ RV เป็นร่าง" : paymentStarted && currentPurchasePayable ? "บันทึก PV และ PY เป็นร่าง" : isAutokey ? "ยืนยันและบันทึกเป็นร่าง" : "บันทึกเป็นร่าง"}
        </button>
        {mode === "edit" && (
          <button
            type="button"
            disabled={busy}
            onClick={() => startTransition(() => router.push("/accounting/journal"))}
            className="rounded-lg px-4 py-2 text-sm text-gray-500 hover:bg-gray-50"
          >
            ยกเลิกการแก้ไข
          </button>
        )}
        </>}
      </div>}
      {readOnly
        ? <p className="mt-5 text-xs text-gray-500">{postedPaymentMode ? `เอกสารตั้ง${isSalesWorkflow ? "ลูกหนี้" : "หนี้"}ผ่านรายการแล้ว — แท็บ 1–2 แก้ไขไม่ได้ แต่สามารถบันทึก${isSalesWorkflow ? "การรับชำระ" : "การชำระ"}ในแท็บ 3 ภายหลังได้` : "โหมดดูรายละเอียด — เอกสารนี้ผ่านรายการแล้ว จึงดูข้อมูลและสลับแท็บได้โดยไม่แก้ไขรายการ"}</p>
        : <p className="mt-2 text-xs text-gray-400">ร่างจะยังไม่เข้างบการเงิน จนกว่าจะกดผ่านรายการ</p>}

      {/* ตัวเลือกจากที่เคยพิมพ์ไว้ในใบสำคัญก่อนๆ — กดลูกศร/คลิกช่องว่างจะเห็นรายการ พิมพ์แล้วจะกรองให้ */}
      <datalist id="je-desc-suggestions">
        {descSuggestions.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
      <datalist id="je-memo-suggestions">
        {memoSuggestions.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
    </div>
  );
}
