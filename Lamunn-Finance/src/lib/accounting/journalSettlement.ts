import { prisma } from "@lamunn/db-finance";
import { toSatang } from "./money";
import { AccountingError, type DraftLine } from "./post";

/** ยืนยันว่า PY กลับรายการเจ้าหนี้ของ PV ที่เลือกครบจำนวน และ PV ยังไม่ถูกผูกกับใบจ่ายอื่น */
export async function validatePvSettlement(pvEntryId: string, lines: DraftLine[], currentEntryId?: string | null) {
  const [purchaseEntry, duplicate] = await Promise.all([
    prisma.accJournalEntry.findFirst({
      where: { id: pvEntryId, journalType: "PURCHASE", status: "POSTED" },
      include: { lines: { include: { account: { select: { code: true } } } } },
    }),
    prisma.accJournalEntry.findFirst({
      where: {
        id: currentEntryId ? { not: currentEntryId } : undefined,
        sourceType: { in: ["PURCHASE_TAX_PAYMENT", "PV_SETTLEMENT", "PURCHASE_PAYMENT_TAB"] },
        sourceKey: pvEntryId,
        status: { not: "VOID" },
      },
      select: { entryNo: true },
    }),
  ]);
  if (!purchaseEntry) throw new AccountingError("ไม่พบ PV ที่ผ่านรายการแล้ว หรือ PV ถูกยกเลิกไปแล้ว");
  if (duplicate) throw new AccountingError(`PV นี้ถูกผูกกับใบจ่าย ${duplicate.entryNo} แล้ว จ่ายซ้ำไม่ได้`);

  const payableLine = purchaseEntry.lines.find((line) => line.account.code === "2110" && toSatang(line.credit) - toSatang(line.debit) > 0);
  if (!payableLine?.partnerId) throw new AccountingError("PV ที่เลือกไม่มีคู่ค้าหรือบรรทัดเจ้าหนี้ 2110");
  const payable = toSatang(payableLine.credit) - toSatang(payableLine.debit);
  const settlement = lines.reduce((sum, line) => {
    if (line.accountId !== payableLine.accountId || line.partnerId !== payableLine.partnerId) return sum;
    return sum + toSatang(line.debit) - toSatang(line.credit);
  }, 0);
  if (settlement !== payable) {
    throw new AccountingError(`ยอดเดบิตเจ้าหนี้ 2110 ต้องเท่ากับยอดค้างของ ${purchaseEntry.entryNo} จำนวน ${(payable / 100).toLocaleString("th-TH", { minimumFractionDigits: 2 })} บาท`);
  }
  return purchaseEntry;
}
