import { prisma, type AccPayable } from "@lamunn/db-finance";
import PayableSteps from "@/components/accounting/payables/PayableSteps";
import RoundsPanel, { type RoundItem } from "@/components/accounting/payables/RoundsPanel";
import { toSatang } from "@/lib/accounting/money";
import { getDuties } from "@/lib/accounting/payables/duties";
import { nextPayoutDate, todayTH } from "@/lib/accounting/payables/logic";
import { payableCounts } from "@/lib/accounting/payables/service";
import { requireSectionPage } from "@/lib/permissions";

export const dynamic = "force-dynamic";

const toItem = (p: AccPayable): RoundItem => ({
  id: p.id,
  payeeName: p.payeeName,
  purpose: p.purpose,
  bank: `${p.bankName ?? ""} ${p.bankAccountNo ?? ""}`.trim(),
  accountNo: p.bankAccountNo,
  netSatang: toSatang(p.amount) - toSatang(p.whtAmount),
  dueDate: p.dueDate?.toISOString().slice(0, 10) ?? null,
  approvedByName: p.approvedByName,
  status: p.status,
  tickedBy: p.tickedAt ? p.tickedBy ?? "" : null,
  note: p.statusNote,
});

export default async function PayoutRoundsPage() {
  const staff = await requireSectionPage("ACCOUNTING");
  const include = { payables: { orderBy: { payeeName: "asc" as const } } };
  const [approved, open, sent, duties, counts] = await Promise.all([
    prisma.accPayable.findMany({ where: { status: "APPROVED" }, orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { approvedAt: "asc" }] }),
    prisma.accPayoutRound.findMany({ where: { status: "OPEN" }, orderBy: { plannedDate: "asc" }, include }),
    prisma.accPayoutRound.findMany({ where: { status: "SUBMITTED" }, orderBy: { submittedAt: "desc" }, take: 20, include }),
    getDuties(staff),
    payableCounts(),
  ]);
  const view = (round: (typeof open)[number]) => ({
    id: round.id,
    plannedDate: round.plannedDate.toISOString().slice(0, 10),
    status: round.status,
    submittedBy: round.submittedBy,
    lineStatus: round.lineStatus,
    lineError: round.lineError,
    items: round.payables.map(toItem),
  });

  const canEdit = staff.permissions.ACCOUNTING.canEdit;

  return (
    <div>
      <PayableSteps current="PAYER" counts={counts} duties={duties} canEdit={canEdit} />
      <RoundsPanel
        approved={approved.map(toItem)}
        open={open.map(view)}
        sent={sent.map(view)}
        defaultDate={nextPayoutDate(todayTH())}
        canPay={canEdit && duties.PAYER.mine}
      />
    </div>
  );
}
