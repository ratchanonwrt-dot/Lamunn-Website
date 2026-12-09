import { prisma } from "@lamunn/db-finance";
import { buildAgingRows, type AgingRow, type AgingTransaction } from "./apArAging";
import { formatPartnerDisplayName } from "./partnerDisplay";
import { signedInputToSatang, toSatang } from "./money";

export type AgingKind = "ar" | "ap";
export type AgingTab = AgingKind | "all";
export type AgingSearchParams = { tab?: string; from?: string; to?: string; name?: string; amount?: string };

export type AgingReportFilters = {
  kind: AgingTab;
  from: Date | null;
  to: Date | null;
  fromText: string;
  toText: string;
  name: string;
  amount: string;
  amountSatang: number | null;
};

function parseDate(value: string | undefined, endOfDay = false): Date | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function agingReportFilters(params: AgingSearchParams): AgingReportFilters {
  const amount = params.amount?.trim() ?? "";
  return {
    kind: params.tab === "ap" ? "ap" : params.tab === "all" ? "all" : "ar",
    from: parseDate(params.from),
    to: parseDate(params.to, true),
    fromText: params.from ?? "",
    toText: params.to ?? "",
    name: params.name?.trim() ?? "",
    amount,
    amountSatang: amount ? signedInputToSatang(amount) : null,
  };
}

export function agingReportQuery(filters: AgingReportFilters): string {
  const query = new URLSearchParams({ tab: filters.kind });
  if (filters.fromText) query.set("from", filters.fromText);
  if (filters.toText) query.set("to", filters.toText);
  if (filters.name) query.set("name", filters.name);
  if (filters.amount) query.set("amount", filters.amount);
  return query.toString();
}

export async function loadAgingReport(filters: AgingReportFilters & { kind: AgingKind }): Promise<AgingRow[]> {
  const code = filters.kind === "ar" ? "11310" : "2110";
  const account = await prisma.accAccount.findUnique({ where: { code }, select: { id: true } });
  if (!account) return [];

  const lines = await prisma.accJournalLine.findMany({
    where: {
      accountId: account.id,
      status: "POSTED",
      partnerId: { not: null },
      ...(filters.to ? { date: { lte: filters.to } } : {}),
    },
    orderBy: [{ date: "asc" }, { entryId: "asc" }, { sortOrder: "asc" }],
    select: {
      entryId: true,
      date: true,
      debit: true,
      credit: true,
      partnerId: true,
      partner: { select: { name: true, branchTag: true } },
    },
  });

  const grouped = new Map<string, AgingTransaction>();
  for (const line of lines) {
    if (!line.partnerId || !line.partner) continue;
    const key = `${line.entryId}:${line.partnerId}`;
    const debit = toSatang(line.debit);
    const credit = toSatang(line.credit);
    const amountSatang = filters.kind === "ar" ? debit - credit : credit - debit;
    const current = grouped.get(key);
    if (current) {
      current.amountSatang += amountSatang;
    } else {
      grouped.set(key, {
        id: key,
        partnerId: line.partnerId,
        partnerName: formatPartnerDisplayName(line.partner.name, line.partner.branchTag),
        date: line.date,
        amountSatang,
      });
    }
  }

  const name = filters.name.toLocaleLowerCase("th");
  return buildAgingRows([...grouped.values()]).filter((row) => {
    if (filters.from && row.transactionDate < filters.from) return false;
    if (filters.to && row.transactionDate > filters.to) return false;
    if (name && !row.partnerName.toLocaleLowerCase("th").includes(name)) return false;
    if (filters.amountSatang !== null && row.balanceSatang !== filters.amountSatang) return false;
    return true;
  });
}

export function agingKindFilters(filters: AgingReportFilters, kind: AgingKind) {
  return { ...filters, kind };
}
