import { prisma } from "@lamunn/db-finance";
import { AccountingError, type DraftLine } from "./post";
import { toBaht, toSatang } from "./money";
import { withholdingFromPercent } from "./withholdingMath";
import type { JournalTaxMetadata, JournalWhtTaxReview } from "./whtTypes";

/** สร้างบรรทัด RV จากรายการตั้งลูกหนี้ใน SV โดยเก็บทั้งเงินรับสุทธิและภาษีที่ลูกค้าหักจากเรา */
export async function buildSalesReceiptLines(salesLines: DraftLine[], receiptAccountId: string, receivedWht: JournalWhtTaxReview | null | undefined, requestedLines?: DraftLine[]) {
  const accountIds = [...new Set([...salesLines.map((line) => line.accountId), receiptAccountId, ...(requestedLines ?? []).map((line) => line.accountId)].filter(Boolean))];
  const accounts = await prisma.accAccount.findMany({ where: { id: { in: accountIds } }, select: { id: true, code: true, type: true, vatRole: true } });
  const accountById = new Map(accounts.map((account) => [account.id, account]));
  const receivableLine = salesLines.find((line) => accountById.get(line.accountId)?.code === "11310" && toSatang(line.debit) - toSatang(line.credit) > 0 && line.partnerId);
  if (!receivableLine?.partnerId) throw new AccountingError("แท็บ 1 ต้องมีบรรทัดเดบิตลูกหนี้ 11310 และระบุลูกค้าก่อนสร้างรายการรับชำระ");

  const receiptAccount = accountById.get(receiptAccountId);
  if (!receiptAccount || (!receiptAccount.code.startsWith("111") && !receiptAccount.code.startsWith("112"))) {
    throw new AccountingError("กรุณาเลือกบัญชีเงินสดหรือธนาคารในแท็บ 3");
  }

  const receivableSatang = toSatang(receivableLine.debit) - toSatang(receivableLine.credit);
  if (requestedLines?.length) {
    const settled = requestedLines.reduce((sum, line) => line.accountId === receivableLine.accountId && line.partnerId === receivableLine.partnerId ? sum + toSatang(line.credit) - toSatang(line.debit) : sum, 0);
    if (settled !== receivableSatang) throw new AccountingError(`ยอดเครดิตลูกหนี้ 11310 ต้องเท่ากับยอดตั้งลูกหนี้ ${(receivableSatang / 100).toLocaleString("th-TH", { minimumFractionDigits: 2 })} บาท`);
    const bankReceipt = requestedLines.reduce((sum, line) => {
      const account = accountById.get(line.accountId);
      return account && (account.code.startsWith("111") || account.code.startsWith("112")) ? sum + toSatang(line.debit) - toSatang(line.credit) : sum;
    }, 0);
    const receivedTax = requestedLines.reduce((sum, line) => accountById.get(line.accountId)?.code === "1160" ? sum + toSatang(line.debit) - toSatang(line.credit) : sum, 0);
    if (bankReceipt <= 0) throw new AccountingError("รายการรับชำระต้องมีเดบิตบัญชีเงินสดหรือธนาคาร");
    if (bankReceipt + receivedTax !== receivableSatang) throw new AccountingError("ยอดเงินรับสุทธิรวมภาษีถูกหัก ณ ที่จ่ายต้องเท่ากับยอดลูกหนี้");
    if (receivedTax > 0) {
      if (!receivedWht?.formType || !receivedWht.incomeType?.trim() || !(Number(receivedWht.ratePercent) > 0)) throw new AccountingError("กรอกรายละเอียดหนังสือรับรองภาษีถูกหัก ณ ที่จ่ายให้ครบ");
      const base = Number(receivedWht.baseAmountSatang) || receivableSatang;
      const expected = withholdingFromPercent(base, Number(receivedWht.ratePercent)).amount;
      if (expected !== receivedTax) throw new AccountingError(`ยอดภาษีถูกหัก ณ ที่จ่ายควรเป็น ${(expected / 100).toLocaleString("th-TH", { minimumFractionDigits: 2 })} บาท`);
    }
    const metadata: JournalTaxMetadata = receivedTax > 0 && receivedWht ? { receivedWht } : {};
    return { lines: requestedLines, metadata, receivableSatang };
  }

  const baseSatang = Number(receivedWht?.baseAmountSatang) || salesLines.reduce((sum, line) => {
    const account = accountById.get(line.accountId);
    const creditSide = toSatang(line.credit) - toSatang(line.debit);
    return account && !account.vatRole && account.code !== "11310" && creditSide > 0 ? sum + creditSide : sum;
  }, 0);
  const whtSatang = receivedWht ? withholdingFromPercent(baseSatang, Number(receivedWht.ratePercent)).amount : 0;
  const whtAccount = whtSatang ? await prisma.accAccount.findFirst({ where: { code: "1160" }, select: { id: true } }) : null;
  if (whtSatang && !whtAccount) throw new AccountingError("ไม่พบบัญชีภาษีถูกหัก ณ ที่จ่ายรหัส 1160");
  if (receivableSatang - whtSatang <= 0) throw new AccountingError("ยอดรับสุทธิต้องมากกว่าศูนย์");

  const lines: DraftLine[] = [
    { accountId: receiptAccount.id, debit: toBaht(receivableSatang - whtSatang), credit: 0, branchId: receivableLine.branchId, partnerId: receivableLine.partnerId, memo: whtSatang ? "รับเงินสุทธิหลังถูกหักภาษี ณ ที่จ่าย" : "รับชำระลูกหนี้", docNo: receivableLine.docNo },
    ...(whtAccount ? [{ accountId: whtAccount.id, debit: toBaht(whtSatang), credit: 0, branchId: receivableLine.branchId, partnerId: receivableLine.partnerId, memo: "ภาษีถูกหัก ณ ที่จ่าย", docNo: receivableLine.docNo }] : []),
    { accountId: receivableLine.accountId, debit: 0, credit: toBaht(receivableSatang), branchId: receivableLine.branchId, partnerId: receivableLine.partnerId, memo: "ตัดลูกหนี้จาก SV", docNo: receivableLine.docNo },
  ];
  return { lines, metadata: receivedWht ? { receivedWht } satisfies JournalTaxMetadata : {}, receivableSatang };
}
