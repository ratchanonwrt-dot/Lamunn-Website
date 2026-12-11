import type { DraftLine } from "./post";
import { toSatang } from "./money";
import type { AccJournalType } from "@lamunn/db-finance";
import { isJournalType } from "./journalTypes";

type AccountForPairing = {
  id: string;
  code: string;
  type: string | null;
};

export function primaryJournalTypeForPair(journalType: string, createLinkedPayment: boolean): AccJournalType {
  if (createLinkedPayment && journalType === "PAYMENT") return "PURCHASE";
  return isJournalType(journalType) ? journalType : "GENERAL";
}

/**
 * หาบรรทัดตั้งหนี้ที่แท็บ 3 เดบิตกลับบัญชีเดียวกัน
 * รองรับทั้งเจ้าหนี้การค้า 2110 และหนี้สินเฉพาะทาง เช่น เงินเดือนค้างจ่าย 2170
 */
export function findSettlementLiabilityLine(
  primaryLines: DraftLine[],
  requestedLines: DraftLine[] | undefined,
  accounts: AccountForPairing[],
) {
  const accountById = new Map(accounts.map((account) => [account.id, account]));
  const requestedDebitAccountIds = new Set((requestedLines ?? [])
    .filter((line) => toSatang(line.debit) - toSatang(line.credit) > 0)
    .map((line) => line.accountId));

  return primaryLines.find((line) => {
    const account = accountById.get(line.accountId);
    const isSettlementLiability = account?.code === "2110"
      || (account?.type === "LIABILITY" && requestedDebitAccountIds.has(line.accountId));
    return Boolean(isSettlementLiability && toSatang(line.credit) - toSatang(line.debit) > 0 && line.partnerId);
  });
}
