import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@lamunn/db-finance";
import { requireSectionApi } from "@/lib/permissions";
import { toSatang } from "@/lib/accounting/money";
import { formatPartnerDisplayName } from "@/lib/accounting/partnerDisplay";

/** PV ที่ผ่านรายการแล้วและยังไม่มี PY เชื่อมโดยตรง — ใช้ในแท็บจ่ายชำระเพื่อไม่ให้เลือกจ่ายซ้ำ */
export async function GET(req: NextRequest) {
  const staff = await requireSectionApi("ACCOUNTING", "edit");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const includeId = req.nextUrl.searchParams.get("includeId") || null;
  const payableLines = await prisma.accJournalLine.findMany({
    where: {
      account: { code: "2110" },
      credit: { gt: 0 },
      entry: {
        journalType: "PURCHASE",
        OR: [
          { status: "POSTED" },
          ...(includeId ? [{ id: includeId }] : []),
        ],
      },
    },
    orderBy: [{ date: "desc" }, { entry: { entryNo: "desc" } }],
    include: {
      account: { select: { id: true } },
      partner: { select: { id: true, name: true, branchTag: true } },
      entry: {
        include: { lines: { include: { account: { select: { type: true, vatRole: true } } } } },
      },
    },
  });
  const pvIds = payableLines.map((line) => line.entryId);
  const linked = pvIds.length ? await prisma.accJournalEntry.findMany({
    where: {
      sourceType: { in: ["PURCHASE_TAX_PAYMENT", "PV_SETTLEMENT", "PURCHASE_PAYMENT_TAB"] },
      sourceKey: { in: pvIds },
      status: { not: "VOID" },
    },
    select: { sourceKey: true },
  }) : [];
  const linkedIds = new Set(linked.map((entry) => entry.sourceKey).filter(Boolean));

  const rows = payableLines.flatMap((line) => {
    if (!line.partner || (linkedIds.has(line.entryId) && line.entryId !== includeId)) return [];
    const amountSatang = toSatang(line.credit) - toSatang(line.debit);
    const baseAmountSatang = line.entry.lines.reduce((sum, item) => {
      const debitSide = toSatang(item.debit) - toSatang(item.credit);
      return !item.account.vatRole && debitSide > 0 ? sum + debitSide : sum;
    }, 0);
    if (amountSatang <= 0) return [];
    return [{
      id: line.entryId,
      entryNo: line.entry.entryNo,
      date: line.entry.date.toISOString().slice(0, 10),
      description: line.entry.description,
      partnerId: line.partner.id,
      partnerName: formatPartnerDisplayName(line.partner.name, line.partner.branchTag),
      payableAccountId: line.account.id,
      amountSatang,
      baseAmountSatang: baseAmountSatang > 0 ? baseAmountSatang : amountSatang,
    }];
  });
  return NextResponse.json({ rows });
}
