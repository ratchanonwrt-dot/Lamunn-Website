import { prisma } from "@lamunn/db-finance";
import { AccountingError, type DraftLine } from "./post";
import { validateJournalWhtDraft } from "./journalWht";
import { toBaht, toSatang } from "./money";
import { withholdingFromPercent } from "./withholdingMath";
import type { JournalWhtTaxReview } from "./whtTypes";

/** สร้างบรรทัด PY จากบรรทัดตั้งหนี้ใน PV โดยไม่บันทึกฐานข้อมูล */
export async function buildPurchaseSettlementLines(purchaseLines: DraftLine[], paymentAccountId: string, whtTaxReview: JournalWhtTaxReview | null | undefined, requestedLines?: DraftLine[]) {
  const accountIds = [...new Set([...purchaseLines.map((line) => line.accountId), paymentAccountId, ...(requestedLines ?? []).map((line) => line.accountId)].filter(Boolean))];
  const accounts = await prisma.accAccount.findMany({ where: { id: { in: accountIds } }, select: { id: true, code: true, vatRole: true } });
  const accountById = new Map(accounts.map((account) => [account.id, account]));
  const payableLine = purchaseLines.find((line) => accountById.get(line.accountId)?.code === "2110" && toSatang(line.credit) - toSatang(line.debit) > 0 && line.partnerId);
  if (!payableLine?.partnerId) throw new AccountingError("แท็บ 1 ต้องมีบรรทัดเครดิตเจ้าหนี้ 2110 และระบุคู่ค้าก่อนสร้างรายการจ่าย");

  const paymentAccount = accountById.get(paymentAccountId);
  if (!paymentAccount || (!paymentAccount.code.startsWith("111") && !paymentAccount.code.startsWith("112"))) {
    throw new AccountingError("กรุณาเลือกบัญชีเงินสดหรือธนาคารในแท็บ 3");
  }

  const payableSatang = toSatang(payableLine.credit) - toSatang(payableLine.debit);
  if (requestedLines?.length) {
    const settlement = requestedLines.reduce((sum, line) => line.accountId === payableLine.accountId && line.partnerId === payableLine.partnerId ? sum + toSatang(line.debit) - toSatang(line.credit) : sum, 0);
    if (settlement !== payableSatang) throw new AccountingError(`ยอดเดบิตเจ้าหนี้ 2110 ต้องเท่ากับยอดตั้งหนี้ ${(payableSatang / 100).toLocaleString("th-TH", { minimumFractionDigits: 2 })} บาท`);
    const hasPaymentCredit = requestedLines.some((line) => {
      const account = accountById.get(line.accountId);
      return Boolean(account && (account.code.startsWith("111") || account.code.startsWith("112")) && toSatang(line.credit) > 0);
    });
    if (!hasPaymentCredit) throw new AccountingError("รายการชำระต้องมีเครดิตบัญชีเงินสดหรือธนาคาร");
    const validation = await validateJournalWhtDraft(whtTaxReview, requestedLines);
    return { lines: requestedLines, metadata: validation.metadata, payableSatang };
  }
  const formType = whtTaxReview?.formType === "PND3" || whtTaxReview?.formType === "PND53" ? whtTaxReview.formType : null;
  const baseSatang = Number(whtTaxReview?.baseAmountSatang) || purchaseLines.reduce((sum, line) => {
    const account = accountById.get(line.accountId);
    const debitSide = toSatang(line.debit) - toSatang(line.credit);
    return account?.code !== "2110" && !account?.vatRole && debitSide > 0 ? sum + debitSide : sum;
  }, 0);
  const whtSatang = formType ? withholdingFromPercent(baseSatang, Number(whtTaxReview?.ratePercent)).amount : 0;
  const whtAccount = formType ? await prisma.accAccount.findFirst({
    where: { code: formType === "PND53" ? "27124" : { in: ["27123", "2130"] } },
    orderBy: formType === "PND3" ? { code: "desc" } : undefined,
    select: { id: true },
  }) : null;
  if (formType && !whtAccount) throw new AccountingError("ไม่พบบัญชีภาษีหัก ณ ที่จ่ายที่กำหนด");
  if (payableSatang - whtSatang <= 0) throw new AccountingError("ยอดจ่ายสุทธิต้องมากกว่าศูนย์");

  const lines: DraftLine[] = [
    { accountId: payableLine.accountId, debit: toBaht(payableSatang), credit: 0, branchId: payableLine.branchId, partnerId: payableLine.partnerId, memo: "กลับรายการเจ้าหนี้จาก PV", docNo: payableLine.docNo },
    { accountId: paymentAccount.id, debit: 0, credit: toBaht(payableSatang - whtSatang), branchId: payableLine.branchId, partnerId: payableLine.partnerId, memo: whtSatang ? "จ่ายสุทธิหลังหักภาษี ณ ที่จ่าย" : "จ่ายชำระเจ้าหนี้", docNo: payableLine.docNo },
    ...(whtAccount ? [{ accountId: whtAccount.id, debit: 0, credit: toBaht(whtSatang), branchId: payableLine.branchId, partnerId: payableLine.partnerId, memo: `ภาษีหัก ณ ที่จ่าย ${formType}`, docNo: payableLine.docNo }] : []),
  ];
  const validation = await validateJournalWhtDraft(whtTaxReview, lines);
  return { lines, metadata: validation.metadata, payableSatang };
}
