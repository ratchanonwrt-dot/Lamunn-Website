import { prisma, type Prisma } from "@lamunn/db-finance";
import PayableSteps from "@/components/accounting/payables/PayableSteps";
import RoundsPanel, { type RoundItem } from "@/components/accounting/payables/RoundsPanel";
import { Hero } from "@/components/accounting/payables/ui";
import { fmtSatang, toSatang } from "@/lib/accounting/money";
import { getDuties } from "@/lib/accounting/payables/duties";
import { billTiming, dayLabel, dayName, nextPayoutDate, todayTH } from "@/lib/accounting/payables/logic";
import { payableCounts } from "@/lib/accounting/payables/service";
import { requireSectionPage } from "@/lib/permissions";

export const dynamic = "force-dynamic";

const iso = (date: Date) => date.toISOString().slice(0, 10);

const withItems = { items: { orderBy: { seq: "asc" as const } } };
type Payable = Prisma.AccPayableGetPayload<{ include: typeof withItems }>;

const toItem = (p: Payable, today: string): RoundItem => ({
  id: p.id,
  payeeName: p.payeeName,
  purpose: p.purpose,
  bank: `${p.bankName ?? ""} ${p.bankAccountNo ?? ""}`.trim(),
  accountNo: p.bankAccountNo,
  netSatang: toSatang(p.amount) - toSatang(p.whtAmount),
  dueDate: p.dueDate ? iso(p.dueDate) : null,
  approvedByName: p.approvedByName,
  status: p.status,
  tickedBy: p.tickedAt ? p.tickedBy ?? "" : null,
  note: p.statusNote,
  isAdvance: p.isAdvance,
  details: p.items.map((i) => ({ id: i.id, text: i.description, satang: toSatang(i.amount) })),
  timing: p.status === "APPROVED" || p.status === "IN_ROUND" ? billTiming({ arrivedOn: todayTH(p.createdAt), dueDate: p.dueDate ? iso(p.dueDate) : null, today }) : null,
});

export default async function PayoutRoundsPage() {
  const staff = await requireSectionPage("ACCOUNTING");
  const today = todayTH();
  const include = { payables: { orderBy: { payeeName: "asc" as const }, include: withItems } };
  const [approved, open, sent, duties, counts] = await Promise.all([
    prisma.accPayable.findMany({ where: { status: "APPROVED" }, include: withItems, orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { approvedAt: "asc" }] }),
    prisma.accPayoutRound.findMany({ where: { status: "OPEN" }, orderBy: { plannedDate: "asc" }, include }),
    prisma.accPayoutRound.findMany({ where: { status: "SUBMITTED" }, orderBy: { submittedAt: "desc" }, take: 20, include }),
    getDuties(staff),
    payableCounts(),
  ]);
  const view = (round: (typeof open)[number]) => ({
    id: round.id,
    plannedDate: iso(round.plannedDate),
    status: round.status,
    submittedBy: round.submittedBy,
    lineStatus: round.lineStatus,
    lineError: round.lineError,
    items: round.payables.map((p) => toItem(p, today)),
  });

  const canEdit = staff.permissions.ACCOUNTING.canEdit;
  const payout = nextPayoutDate(today);
  const isToday = payout === today;
  const toPay = [...approved, ...open.flatMap((r) => r.payables)];
  const sum = toPay.reduce((total, p) => total + toSatang(p.amount) - toSatang(p.whtAmount), 0);
  const ticked = toPay.filter((p) => p.tickedAt).length;
  const approver = duties.APPROVER.names.join(", ") || "คนตรวจบิล";

  return (
    <div>
      <PayableSteps current="PAYER" counts={counts} duties={duties} canEdit={canEdit} />
      <Hero
        eyebrow={`วัน${dayLabel(today)}`}
        title={isToday ? (toPay.length ? `วันนี้วันโอน มี ${toPay.length} รายการ` : "วันนี้วันโอน แต่ยังไม่มีรายการ") : `รอบโอนถัดไป วัน${dayLabel(payout)}`}
        notes={[
          dayName(payout) === "จันทร์" ? "รอบนี้รวมบิลวันศุกร์ เสาร์ อาทิตย์ จันทร์" : "รอบนี้รวมบิลวันอังคาร พุธ พฤหัส",
          counts.pending > 0 && `${approver} ยังตรวจไม่เสร็จอีก ${counts.pending} ใบ`,
        ]}
      >
        {toPay.length > 0 && (
          <dl className="grid grid-cols-3 gap-3 py-1">
            {[["อนุมัติแล้ว", String(toPay.length)], ["ตั้งโอนแล้ว", String(ticked)], ["ยอดรวม (บาท)", fmtSatang(sum)]].map(([label, value]) => (
              <div key={label}><dt className="text-xs text-brand-100">{label}</dt><dd className="text-lg font-bold tabular-nums">{value}</dd></div>
            ))}
          </dl>
        )}
      </Hero>
      <RoundsPanel
        approved={approved.map((p) => toItem(p, today))}
        open={open.map(view)}
        sent={sent.map(view)}
        defaultDate={payout}
        canPay={canEdit && duties.PAYER.mine}
      />
    </div>
  );
}
