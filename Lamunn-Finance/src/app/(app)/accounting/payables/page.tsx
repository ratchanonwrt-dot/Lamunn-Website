import Link from "next/link";
import { prisma, type Prisma } from "@lamunn/db-finance";
import PayableSettings from "@/components/accounting/payables/PayableSettings";
import PayableSteps from "@/components/accounting/payables/PayableSteps";
import PayablesPanel, { type DayCount } from "@/components/accounting/payables/PayablesPanel";
import { Hero } from "@/components/accounting/payables/ui";
import { fmtSatang, toSatang } from "@/lib/accounting/money";
import { getDuties } from "@/lib/accounting/payables/duties";
import { addDays, dayLabel, invoiceKeyOf, isIsoDate, nextPayoutDate, payoutWeek, todayTH } from "@/lib/accounting/payables/logic";
import { CategoryProvider } from "@/components/accounting/payables/CategoryFields";
import { loadPartners } from "@/lib/accounting/payables/partners";
import { checkRents } from "@/lib/accounting/payables/rent";
import { isRentBill } from "@/lib/accounting/payables/rentLogic";
import { ROW_INCLUDE, toPayableRow } from "@/lib/accounting/payables/rows";
import { loadCategories, payableCounts } from "@/lib/accounting/payables/service";
import { getPermissionMap, requireSectionPage } from "@/lib/permissions";
import type { Role } from "@/lib/requireStaff";

export const dynamic = "force-dynamic";

const WORK_TABS = ["pending", "duplicate", "failed"] as const;
const HISTORY = [
  { key: "all", label: "ทั้งหมด" },
  { key: "approved", label: "อนุมัติแล้ว" },
  { key: "paid", label: "จ่ายแล้ว" },
  { key: "rejected", label: "ไม่จ่าย" },
];
const STATUS: Record<string, Prisma.AccPayableWhereInput["status"]> = {
  pending: "PENDING",
  duplicate: "DUPLICATE",
  approved: { in: ["APPROVED", "IN_ROUND", "SENT", "UNMATCHED"] },
  paid: "PAID",
  rejected: "REJECTED",
};
const iso = (date: Date | null | undefined) => date?.toISOString().slice(0, 10) ?? null;
// เวลาที่บิลเข้าเก็บเป็น UTC ต้องแปลงเป็นวันไทยทั้งตอนแสดงและตอนค้น ไม่งั้นบิลช่วงเช้ามืดจะไปอยู่เมื่อวาน
const between = (from: string, to: string) => ({ gte: new Date(`${from}T00:00:00+07:00`), lt: new Date(`${addDays(to, 1)}T00:00:00+07:00`) });
const URGENCY = { late: 0, missed: 1, ok: 2 };

export default async function PayablesPage({ searchParams }: { searchParams: { tab?: string; q?: string; view?: string; date?: string } }) {
  const staff = await requireSectionPage("ACCOUNTING");
  const today = todayTH();
  const q = (searchParams.q ?? "").trim().slice(0, 100);
  const tab = [...WORK_TABS, ...HISTORY.map((h) => h.key)].find((t) => t === searchParams.tab) ?? "pending";
  const view = searchParams.view === "day" ? "day" : HISTORY.some((h) => h.key === tab) ? "history" : "status";
  const date = isIsoDate(searchParams.date) ? searchParams.date : today;
  const week = payoutWeek(date).flatMap((g) => g.days);
  const isSuperAdmin = staff.role === "SUPER_ADMIN";
  const showFailed = view === "day" || tab === "failed";

  const [counts, found, failed, vendors, categories, duties, staffUsers, assigned, newToday, failedToday, weekBills, weekFailed] = await Promise.all([
    payableCounts(),
    view !== "day" && tab === "failed"
      ? []
      : prisma.accPayable.findMany({
          where: view === "day" ? { createdAt: between(date, date) } : {
            status: STATUS[tab],
            ...(q && {
              OR: (["payeeName", "purpose", "invoiceNo"] as const).map((field) => ({ [field]: { contains: q, mode: "insensitive" as const } })),
            }),
          },
          include: ROW_INCLUDE,
          orderBy: { createdAt: "desc" },
          take: 200,
        }),
    showFailed
      ? prisma.accPayableInbox.findMany({
          where: { status: "FAILED", ...(view === "day" && { createdAt: between(date, date) }) },
          orderBy: { createdAt: "desc" },
          take: 100,
          select: { id: true, source: true, fileName: true, mimeType: true, sender: true, subject: true, errorMessage: true, createdAt: true },
        })
      : [],
    loadPartners(),
    loadCategories(),
    getDuties(staff),
    isSuperAdmin ? prisma.staffUser.findMany({ where: { isActive: true, role: { notIn: ["MARKETING", "CATERING_STAFF"] } }, orderBy: { name: "asc" }, select: { id: true, name: true, role: true } }) : [],
    isSuperAdmin ? prisma.accPayableDuty.findMany() : [],
    prisma.accPayable.findMany({ where: { createdAt: between(today, today) }, orderBy: { createdAt: "desc" }, select: { id: true, payeeName: true, amount: true, whtAmount: true, status: true } }),
    prisma.accPayableInbox.count({ where: { status: "FAILED", createdAt: between(today, today) } }),
    view === "day" ? prisma.accPayable.findMany({ where: { createdAt: between(week[0], week[6]) }, select: { createdAt: true, status: true } }) : [],
    view === "day" ? prisma.accPayableInbox.findMany({ where: { status: "FAILED", createdAt: between(week[0], week[6]) }, select: { createdAt: true } }) : [],
  ]);

  // ทุกครั้งที่บิลใบเดียวกันถูกส่งเข้ามา (ใบแรก + ใบที่ถูกจับว่าซ้ำกับใบแรก)
  const originalIds = found.flatMap((r) => (r.status === "DUPLICATE" && r.duplicateOfId ? [r.duplicateOfId] : []));
  const family = originalIds.length
    ? await prisma.accPayable.findMany({
        where: { OR: [{ id: { in: originalIds } }, { duplicateOfId: { in: originalIds } }] },
        orderBy: { createdAt: "asc" },
        include: { inbox: { select: { sender: true } } },
      })
    : [];

  // เทียบค่าเช่าเฉพาะตอนที่ยังตัดสินใจได้ และดึงชื่อสาขาเมื่อมีบิลให้เลือกเท่านั้น
  const rentBills = found.filter((r) => r.status === "PENDING" && isRentBill(r));
  const [rents, branches] = await Promise.all([
    checkRents(rentBills),
    rentBills.length ? prisma.branch.findMany({ orderBy: { sortOrder: "asc" }, select: { id: true, name: true } }) : [],
  ]);

  const days: Record<string, DayCount> = {};
  const dayOf = (createdAt: Date) => (days[todayTH(createdAt)] ??= { pending: 0, problem: 0, done: 0 });
  for (const bill of weekBills) dayOf(bill.createdAt)[bill.status === "PENDING" ? "pending" : bill.status === "DUPLICATE" ? "problem" : "done"] += 1;
  for (const file of weekFailed) dayOf(file.createdAt).problem += 1;

  const rows = found.map((r) => {
    const original = r.status === "DUPLICATE" ? family.find((f) => f.id === r.duplicateOfId) : undefined;
    const sameInvoice = Boolean(original && invoiceKeyOf(r.invoiceNo) && invoiceKeyOf(r.invoiceNo) === invoiceKeyOf(original.invoiceNo));
    return {
      ...toPayableRow(r, vendors, today, rents.get(r.id) ?? null),
      duplicate: original
        ? {
            sameInvoice,
            locked: sameInvoice && original.status !== "REJECTED" && !isSuperAdmin,
            original: {
              bankAccountNo: original.bankAccountNo,
              amountSatang: toSatang(original.amount),
              invoiceNo: original.invoiceNo,
              invoiceDate: iso(original.invoiceDate),
              createdAt: todayTH(original.createdAt),
              status: original.status,
              inboxId: original.inboxId,
            },
            arrivals: family.filter((f) => f.id === original.id || f.duplicateOfId === original.id).map((f) => ({ date: todayTH(f.createdAt), source: f.source, sender: f.inbox?.sender ?? null })),
          }
        : null,
    };
  });
  // บิลที่เสี่ยงจ่ายไม่ทันขึ้นก่อน แล้วค่อยเรียงตามใบที่รอนานสุด
  if (view === "status") rows.sort((a, b) => URGENCY[a.timing?.level ?? "ok"] - URGENCY[b.timing?.level ?? "ok"] || a.createdAt.localeCompare(b.createdAt));

  const canEdit = staff.permissions.ACCOUNTING.canEdit;
  const canApprove = canEdit && duties.APPROVER.mine;
  // แสดงให้มอบหมายเฉพาะตำแหน่งที่แก้ไขระบบบัญชีได้จริง ไม่งั้นเลือกไปแล้วคนนั้นก็ยังกดอะไรไม่ได้
  const roles = Array.from(new Set(staffUsers.map((s) => s.role)));
  const maps = await Promise.all(roles.map((role) => getPermissionMap(role as Role)));
  const assignable = staffUsers.filter((s) => s.role === "SUPER_ADMIN" || maps[roles.indexOf(s.role)].ACCOUNTING.canEdit);
  const has = (...names: string[]) => names.every((name) => Boolean(process.env[name]?.trim()));

  const net = (p: { amount: Prisma.Decimal; whtAmount: Prisma.Decimal }) => toSatang(p.amount) - toSatang(p.whtAmount);
  const duplicatesToday = newToday.filter((p) => p.status === "DUPLICATE").length;
  const older = counts.pending - newToday.filter((p) => p.status === "PENDING").length;
  const payout = nextPayoutDate(today);

  return (
    <div>
      <PayableSteps current="APPROVER" counts={counts} duties={duties} canEdit={canEdit} />
      <Hero
        eyebrow={`วัน${dayLabel(today)}`}
        title={newToday.length ? `วันนี้มีบิลใหม่ ${newToday.length} ใบ` : "วันนี้ยังไม่มีบิลใหม่"}
        notes={[
          newToday.length > 0 && `รวม ${fmtSatang(newToday.filter((p) => p.status !== "DUPLICATE").reduce((sum, p) => sum + net(p), 0))} บาท${duplicatesToday ? " ไม่รวมใบที่สงสัยซ้ำ" : ""}`,
          older > 0 && `ค้างตรวจจากวันก่อน ${older} ใบ`,
          failedToday > 0 && `อ่านไม่สำเร็จ ${failedToday} ไฟล์`,
          payout === today ? "อนุมัติวันนี้ ทันรอบโอนวันนี้" : `อนุมัติวันนี้ จะโอนวัน${dayLabel(payout)}`,
        ]}
      >
        {newToday.length > 0 && (
          <ul className="divide-y divide-white/15">
            {newToday.slice(0, 4).map((p) => (
              <li key={p.id} className="flex items-baseline justify-between gap-4 py-1.5 text-sm">
                <span className="min-w-0 truncate">{p.payeeName}{p.status === "DUPLICATE" && <span className="ml-2 rounded-full bg-red-600 px-2 py-0.5 text-xs font-semibold">สงสัยซ้ำ</span>}</span>
                <span className="shrink-0 font-semibold tabular-nums">{fmtSatang(net(p))}</span>
              </li>
            ))}
            <li className="pt-2"><Link href="/accounting/payables?view=day" className="text-sm font-semibold underline underline-offset-4">ดูบิลของวันนี้ทั้งหมด</Link></li>
          </ul>
        )}
      </Hero>
      <CategoryProvider categories={categories}>
      <PayablesPanel
        key={`${view}-${tab}-${date}`}
        view={view}
        tab={tab}
        date={date}
        today={today}
        q={q}
        canEdit={canEdit}
        canApprove={canApprove}
        counts={{ pending: counts.pending, duplicate: counts.duplicate, failed: counts.failed }}
        history={HISTORY}
        days={days}
        failed={failed.map((f) => ({ ...f, createdAt: todayTH(f.createdAt) }))}
        rows={rows}
        branches={branches}
        vendorNames={Array.from(new Set(vendors.flatMap((v) => (v.nickname ? [v.nickname, v.name] : [v.name]))))}
      />
      </CategoryProvider>
      {isSuperAdmin && <PayableSettings
        setup={[
          { label: "Claude อ่านบิลและ statement", ready: has("ANTHROPIC_API_KEY") },
          { label: "LINE กลุ่มบัญชี: รับบิล แจ้งตั้งโอน แจ้งโอนไม่ครบ สรุปงานเช้า", ready: has("PAYABLE_LINE_CHANNEL_SECRET", "PAYABLE_LINE_ACCESS_TOKEN", "PAYABLE_LINE_TEAM_ID", "CRON_SECRET") },
          { label: "LINE กลุ่มจัดซื้อ: รับบิล แจ้งโอนไม่ครบ", ready: has("PAYABLE_LINE_CHANNEL_SECRET", "PAYABLE_LINE_ACCESS_TOKEN", "PAYABLE_LINE_PURCHASING_ID") },
          { label: "LINE ข้อความของเจ้าของ: พิมพ์รายการตั้งโอนในกลุ่มบัญชีได้", ready: has("PAYABLE_LINE_CHANNEL_SECRET", "PAYABLE_LINE_ACCESS_TOKEN", "PAYABLE_LINE_TEAM_ID", "PAYABLE_LINE_OWNER_ID") },
          { label: "รับบิลจากอีเมล", ready: has("PAYABLE_GMAIL_ACCOUNT", "PAYABLE_GMAIL_CLIENT_ID") },
        ]}
        staff={assignable.map((s) => ({ id: s.id, name: s.name, duties: assigned.filter((d) => d.staffId === s.id).map((d) => d.duty) }))}
      />}
    </div>
  );
}
