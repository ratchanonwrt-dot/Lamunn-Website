export type AgingTransaction = {
  id: string;
  partnerId: string;
  partnerName: string;
  date: Date;
  /** ยอดเพิ่มหนี้เป็นบวก ยอดรับ/จ่ายชำระเป็นลบ (หน่วยสตางค์) */
  amountSatang: number;
};

export type AgingRow = {
  id: string;
  partnerId: string;
  partnerName: string;
  transactionDate: Date;
  settlementDate: Date | null;
  originalSatang: number;
  balanceSatang: number;
};

export type AgingSummaryRow = {
  partnerId: string;
  partnerName: string;
  transactionCount: number;
  firstTransactionDate: Date;
  latestTransactionDate: Date;
  latestSettlementDate: Date | null;
  balanceSatang: number;
};

/** รวมรายการอายุหนี้ให้เหลือหนึ่งบรรทัดต่อคู่ค้า ส่วนรายละเอียดรายเอกสารยังเปิดดูได้จาก partnerId */
export function summarizeAgingRows(rows: AgingRow[]): AgingSummaryRow[] {
  const grouped = new Map<string, AgingSummaryRow>();
  for (const row of rows) {
    const current = grouped.get(row.partnerId);
    if (!current) {
      grouped.set(row.partnerId, {
        partnerId: row.partnerId,
        partnerName: row.partnerName,
        transactionCount: 1,
        firstTransactionDate: row.transactionDate,
        latestTransactionDate: row.transactionDate,
        latestSettlementDate: row.settlementDate,
        balanceSatang: row.balanceSatang,
      });
      continue;
    }
    current.transactionCount += 1;
    current.balanceSatang += row.balanceSatang;
    if (row.transactionDate < current.firstTransactionDate) current.firstTransactionDate = row.transactionDate;
    if (row.transactionDate > current.latestTransactionDate) current.latestTransactionDate = row.transactionDate;
    if (row.settlementDate && (!current.latestSettlementDate || row.settlementDate > current.latestSettlementDate)) current.latestSettlementDate = row.settlementDate;
  }
  return [...grouped.values()].sort((a, b) => a.partnerName.localeCompare(b.partnerName, "th"));
}

type PendingSettlement = { date: Date; amountSatang: number };

/**
 * ตัดรับ/จ่ายชำระเข้ารายการเก่าสุดก่อน (FIFO) แยกคู่ค้า
 *
 * ใช้ยอดสตางค์จำนวนเต็มตลอด เพื่อไม่ให้รายงานเหลือเศษจาก floating point
 * และรองรับกรณีรับ/จ่ายล่วงหน้า โดยพักยอดไว้ตัดรายการที่เกิดภายหลัง
 */
export function buildAgingRows(transactions: AgingTransaction[]): AgingRow[] {
  const sorted = [...transactions].sort((a, b) => {
    const byDate = a.date.getTime() - b.date.getTime();
    return byDate || a.id.localeCompare(b.id);
  });
  const rows: AgingRow[] = [];
  const openByPartner = new Map<string, AgingRow[]>();
  const pendingByPartner = new Map<string, PendingSettlement[]>();

  for (const transaction of sorted) {
    if (transaction.amountSatang === 0) continue;
    const open = openByPartner.get(transaction.partnerId) ?? [];
    const pending = pendingByPartner.get(transaction.partnerId) ?? [];

    if (transaction.amountSatang > 0) {
      const row: AgingRow = {
        id: transaction.id,
        partnerId: transaction.partnerId,
        partnerName: transaction.partnerName,
        transactionDate: transaction.date,
        settlementDate: null,
        originalSatang: transaction.amountSatang,
        balanceSatang: transaction.amountSatang,
      };

      while (row.balanceSatang > 0 && pending.length > 0) {
        const settlement = pending[0];
        const applied = Math.min(row.balanceSatang, settlement.amountSatang);
        row.balanceSatang -= applied;
        settlement.amountSatang -= applied;
        row.settlementDate = settlement.date;
        if (settlement.amountSatang === 0) pending.shift();
      }

      rows.push(row);
      if (row.balanceSatang > 0) open.push(row);
    } else {
      let settlementLeft = Math.abs(transaction.amountSatang);
      while (settlementLeft > 0 && open.length > 0) {
        const row = open[0];
        const applied = Math.min(row.balanceSatang, settlementLeft);
        row.balanceSatang -= applied;
        settlementLeft -= applied;
        row.settlementDate = transaction.date;
        if (row.balanceSatang === 0) open.shift();
      }
      if (settlementLeft > 0) pending.push({ date: transaction.date, amountSatang: settlementLeft });
    }

    openByPartner.set(transaction.partnerId, open);
    pendingByPartner.set(transaction.partnerId, pending);
  }

  return rows.sort((a, b) => {
    const byDate = a.transactionDate.getTime() - b.transactionDate.getTime();
    return byDate || a.partnerName.localeCompare(b.partnerName, "th");
  });
}
