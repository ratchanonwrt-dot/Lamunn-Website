import { prisma } from "@lamunn/db-finance";
import { AccountingError, type DraftLine } from "./post";
import { JournalWhtError, normalizePendingJournalWhtItems, validateJournalWhtDraft } from "./journalWht";
import { toBaht, toSatang } from "./money";
import { withholdingFromPercent } from "./withholdingMath";
import type { JournalWhtTaxReview } from "./whtTypes";
import { findSettlementLiabilityLine } from "./journalPairing";

/** สร้างบรรทัด PY จากบรรทัดตั้งหนี้ใน PV โดยไม่บันทึกฐานข้อมูล */
export async function buildPurchaseSettlementLines(
  purchaseLines: DraftLine[],
  paymentAccountId: string,
  whtTaxReview: JournalWhtTaxReview | JournalWhtTaxReview[] | null | undefined,
  requestedLines?: DraftLine[],
  options: { allowIncompleteWhtDraft?: boolean } = {},
) {
  const accountIds = [...new Set([...purchaseLines.map((line) => line.accountId), paymentAccountId, ...(requestedLines ?? []).map((line) => line.accountId)].filter(Boolean))];
  const accounts = await prisma.accAccount.findMany({ where: { id: { in: accountIds } }, select: { id: true, code: true, type: true, vatRole: true } });
  const accountById = new Map(accounts.map((account) => [account.id, account]));
  const payableLine = findSettlementLiabilityLine(purchaseLines, requestedLines, accounts);
  if (!payableLine?.partnerId) throw new AccountingError("แท็บ 1 ต้องมีบรรทัดเครดิตเจ้าหนี้หรือหนี้สิน และแท็บ 3 ต้องเดบิตบัญชีเดียวกันพร้อมระบุคู่ค้า");

  const paymentAccount = accountById.get(paymentAccountId);
  if (!paymentAccount || (!paymentAccount.code.startsWith("111") && !paymentAccount.code.startsWith("112"))) {
    throw new AccountingError("กรุณาเลือกบัญชีเงินสดหรือธนาคารในแท็บ 3");
  }

  const payableSatang = toSatang(payableLine.credit) - toSatang(payableLine.debit);
  if (requestedLines?.length) {
    const payableAccount = accountById.get(payableLine.accountId);
    const settlement = requestedLines.reduce((sum, line) => {
      const sameLiability = line.accountId === payableLine.accountId;
      const sameTradePartner = payableAccount?.code !== "2110" || line.partnerId === payableLine.partnerId;
      return sameLiability && sameTradePartner ? sum + toSatang(line.debit) - toSatang(line.credit) : sum;
    }, 0);
    if (settlement !== payableSatang) throw new AccountingError(`ยอดเดบิตบัญชีหนี้สินในแท็บ 3 ต้องเท่ากับยอดตั้งหนี้ ${(payableSatang / 100).toLocaleString("th-TH", { minimumFractionDigits: 2 })} บาท`);
    const hasPaymentCredit = requestedLines.some((line) => {
      const account = accountById.get(line.accountId);
      return Boolean(account && (account.code.startsWith("111") || account.code.startsWith("112")) && toSatang(line.credit) > 0);
    });
    if (!hasPaymentCredit) throw new AccountingError("รายการชำระต้องมีเครดิตบัญชีเงินสดหรือธนาคาร");
    try {
      const validation = await validateJournalWhtDraft(whtTaxReview, requestedLines);
      const pendingWhtItems = normalizePendingJournalWhtItems(whtTaxReview);
      const validatedItemCount = validation.metadata.whtItems?.length ?? (validation.metadata.wht ? 1 : 0);
      const metadata = options.allowIncompleteWhtDraft && pendingWhtItems.length > validatedItemCount
        ? { pendingWhtItems }
        : validation.metadata;
      return { lines: requestedLines, metadata, payableSatang };
    } catch (error) {
      const pendingWhtItems = normalizePendingJournalWhtItems(whtTaxReview);
      if (!options.allowIncompleteWhtDraft || !(error instanceof JournalWhtError) || !pendingWhtItems.length) throw error;
      return { lines: requestedLines, metadata: { pendingWhtItems }, payableSatang };
    }
  }
  const whtItems = (Array.isArray(whtTaxReview) ? whtTaxReview : whtTaxReview ? [whtTaxReview] : []).filter((item) => item.formType === "PND3" || item.formType === "PND53");
  const fallbackBaseSatang = purchaseLines.reduce((sum, line) => {
    const account = accountById.get(line.accountId);
    const debitSide = toSatang(line.debit) - toSatang(line.credit);
    return account?.code !== "2110" && !account?.vatRole && debitSide > 0 ? sum + debitSide : sum;
  }, 0);
  const generatedWht = await Promise.all(whtItems.map(async (item, index) => {
    const baseSatang = Number(item.baseAmountSatang) || (whtItems.length === 1 ? fallbackBaseSatang : 0);
    if (baseSatang <= 0) throw new AccountingError(`กรอกฐานภาษีของรายการหัก ณ ที่จ่ายลำดับ ${index + 1}`);
    const amountSatang = withholdingFromPercent(baseSatang, Number(item.ratePercent)).amount;
    const account = await prisma.accAccount.findFirst({
      where: { code: item.formType === "PND53" ? "27124" : { in: ["27123", "2130"] } },
      orderBy: item.formType === "PND3" ? { code: "desc" } : undefined,
      select: { id: true },
    });
    if (!account) throw new AccountingError("ไม่พบบัญชีภาษีหัก ณ ที่จ่ายที่กำหนด");
    return { item, account, amountSatang };
  }));
  const whtSatang = generatedWht.reduce((sum, item) => sum + item.amountSatang, 0);
  if (payableSatang - whtSatang <= 0) throw new AccountingError("ยอดจ่ายสุทธิต้องมากกว่าศูนย์");

  const lines: DraftLine[] = [
    { accountId: payableLine.accountId, debit: toBaht(payableSatang), credit: 0, branchId: payableLine.branchId, partnerId: payableLine.partnerId, memo: "กลับรายการเจ้าหนี้จาก PV", docNo: payableLine.docNo },
    { accountId: paymentAccount.id, debit: 0, credit: toBaht(payableSatang - whtSatang), branchId: payableLine.branchId, partnerId: payableLine.partnerId, memo: whtSatang ? "จ่ายสุทธิหลังหักภาษี ณ ที่จ่าย" : "จ่ายชำระเจ้าหนี้", docNo: payableLine.docNo },
    ...generatedWht.map(({ item, account, amountSatang }) => ({ accountId: account.id, debit: 0, credit: toBaht(amountSatang), branchId: payableLine.branchId, partnerId: item.partnerId || payableLine.partnerId, memo: `ภาษีหัก ณ ที่จ่าย ${item.formType}`, docNo: payableLine.docNo })),
  ];
  const validation = await validateJournalWhtDraft(whtTaxReview, lines);
  return { lines, metadata: validation.metadata, payableSatang };
}
