import type { Prisma } from "@lamunn/db-finance";
import type { PayableRow } from "@/components/accounting/payables/PayablesPanel";
import { toSatang } from "../money";
import { isRentKind, type RentCheck } from "./rentLogic";
import { billTiming, todayTH } from "./logic";
import type { Partner } from "./partners";

export const ROW_INCLUDE = {
  inbox: { select: { mimeType: true, sender: true } },
  round: { select: { plannedDate: true } },
  items: { orderBy: { seq: "asc" } },
} satisfies Prisma.AccPayableInclude;
type Payable = Prisma.AccPayableGetPayload<{ include: typeof ROW_INCLUDE }>;
export type KnownVendor = Pick<Partner, "nameKey" | "companyKey" | "taxId" | "payCategory">;

const iso = (date: Date | null | undefined) => date?.toISOString().slice(0, 10) ?? null;

export function toPayableRow(r: Payable, vendors: KnownVendor[], today: string, rent: RentCheck | null): PayableRow {
  const arrivedOn = todayTH(r.createdAt);
  const waiting = ["PENDING", "DUPLICATE", "APPROVED"].includes(r.status);
  const timing = waiting ? billTiming({ arrivedOn, dueDate: iso(r.dueDate), today }) : null;
  return {
    id: r.id,
    source: r.source,
    sender: r.inbox?.sender ?? null,
    inboxId: r.inboxId,
    isImage: r.inbox?.mimeType.startsWith("image/") ?? false,
    payeeName: r.payeeName,
    amountSatang: toSatang(r.amount),
    whtSatang: toSatang(r.whtAmount),
    invoiceNo: r.invoiceNo,
    invoiceDate: iso(r.invoiceDate),
    dueDate: iso(r.dueDate),
    payeeAddress: r.payeeAddress,
    bankName: r.bankName,
    bankAccountNo: r.bankAccountNo,
    purpose: r.purpose,
    category: r.category,
    isAdvance: r.isAdvance,
    items: r.items.map((i) => ({ id: i.id, description: i.description, category: i.category, satang: toSatang(i.amount), rentExtra: i.rentExtra })),
    // รู้จักแล้วและมีหมวดให้ ไม่ต้องถามว่าจะจำไหมอีก
    vendorKnown: vendors.some((v) => (v.companyKey === r.payeeKey || v.nameKey === r.payeeKey || (v.taxId && v.taxId === r.payeeTaxId)) && (v.payCategory || r.items.length > 0)),
    warnings: r.warnings,
    status: r.status,
    statusNote: r.statusNote,
    rentNote: r.rentNote,
    approvedByName: r.approvedByName,
    createdAt: arrivedOn,
    payoutDate: iso(r.round?.plannedDate) ?? timing?.payout ?? null,
    timing,
    duplicate: null,
    rent,
    rentKind: isRentKind(r.rentKind) ? r.rentKind : "FULL",
    rentExpectedSatang: r.rentExpected === null ? null : toSatang(r.rentExpected),
    // ปิดด้วยปุ่ม "จ่ายแล้ว" ไม่ได้ผ่านรอบโอน จึงยังย้อนกลับได้ถ้ากดผิด
    canUndoPaid: r.status === "PAID" && !r.roundId && !r.statementLineId,
  };
}
