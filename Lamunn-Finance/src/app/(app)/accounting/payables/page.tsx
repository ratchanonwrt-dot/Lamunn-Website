import { prisma, type Prisma } from "@lamunn/db-finance";
import PayableSettings from "@/components/accounting/payables/PayableSettings";
import PayableSteps from "@/components/accounting/payables/PayableSteps";
import PayablesPanel from "@/components/accounting/payables/PayablesPanel";
import { toSatang } from "@/lib/accounting/money";
import { getDuties } from "@/lib/accounting/payables/duties";
import { todayTH } from "@/lib/accounting/payables/logic";
import { payableCounts } from "@/lib/accounting/payables/service";
import { getPermissionMap, requireSectionPage } from "@/lib/permissions";
import type { Role } from "@/lib/requireStaff";

export const dynamic = "force-dynamic";

const TABS = ["pending", "duplicate", "approved", "paid", "rejected", "failed", "all"] as const;
type Tab = (typeof TABS)[number];
const STATUS: Partial<Record<Tab, Prisma.AccPayableWhereInput["status"]>> = {
  pending: "PENDING",
  duplicate: "DUPLICATE",
  approved: { in: ["APPROVED", "IN_ROUND", "SENT", "UNMATCHED"] },
  paid: "PAID",
  rejected: "REJECTED",
};
const iso = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;
// เวลาที่บิลเข้าเก็บเป็น UTC ต้องแปลงเป็นวันไทยก่อนแสดง ไม่งั้นบิลช่วงเช้ามืดจะโชว์เป็นเมื่อวาน
const dayTH = (date: Date) => new Date(date.getTime() + 7 * 3600e3).toISOString().slice(0, 10);

export default async function PayablesPage({ searchParams }: { searchParams: { tab?: string; q?: string } }) {
  const staff = await requireSectionPage("ACCOUNTING");
  const tab: Tab = TABS.find((t) => t === searchParams.tab) ?? "pending";
  const q = (searchParams.q ?? "").trim().slice(0, 100);
  const isSuperAdmin = staff.role === "SUPER_ADMIN";

  const [counts, rows, failed, purposes, duties, staffUsers, assigned] = await Promise.all([
    payableCounts(),
    tab === "failed"
      ? []
      : prisma.accPayable.findMany({
          where: {
            status: STATUS[tab],
            ...(q && {
              OR: (["payeeName", "purpose", "invoiceNo"] as const).map((field) => ({ [field]: { contains: q, mode: "insensitive" as const } })),
            }),
          },
          orderBy: { createdAt: "desc" },
          take: 200,
        }),
    tab === "failed"
      ? prisma.accPayableInbox.findMany({
          where: { status: "FAILED" },
          orderBy: { createdAt: "desc" },
          take: 100,
          select: { id: true, source: true, fileName: true, sender: true, subject: true, errorMessage: true, createdAt: true },
        })
      : [],
    prisma.accPayeePurpose.findMany({ orderBy: { payeeName: "asc" }, select: { id: true, payeeName: true, address: true, purpose: true } }),
    getDuties(staff),
    isSuperAdmin ? prisma.staffUser.findMany({ where: { isActive: true, role: { notIn: ["MARKETING", "CATERING_STAFF"] } }, orderBy: { name: "asc" }, select: { id: true, name: true, role: true } }) : [],
    isSuperAdmin ? prisma.accPayableDuty.findMany() : [],
  ]);
  const originals = await prisma.accPayable.findMany({
    where: { id: { in: rows.flatMap((r) => (r.duplicateOfId ? [r.duplicateOfId] : [])) } },
    select: { id: true, invoiceNo: true, createdAt: true, status: true, inboxId: true },
  });

  const canEdit = staff.permissions.ACCOUNTING.canEdit;
  const canApprove = canEdit && duties.APPROVER.mine;
  // แสดงให้มอบหมายเฉพาะตำแหน่งที่แก้ไขระบบบัญชีได้จริง ไม่งั้นเลือกไปแล้วคนนั้นก็ยังกดอะไรไม่ได้
  const roles = Array.from(new Set(staffUsers.map((s) => s.role)));
  const maps = await Promise.all(roles.map((role) => getPermissionMap(role as Role)));
  const assignable = staffUsers.filter((s) => s.role === "SUPER_ADMIN" || maps[roles.indexOf(s.role)].ACCOUNTING.canEdit);
  const has = (...names: string[]) => names.every((name) => Boolean(process.env[name]?.trim()));

  return (
    <div>
      <PayableSteps current="APPROVER" counts={counts} duties={duties} canEdit={canEdit} />
      <PayablesPanel
        key={tab}
        tab={tab}
        today={todayTH()}
        q={q}
        canEdit={canEdit}
        canApprove={canApprove}
        tabs={[
          { key: "pending", label: "รอตรวจ", count: counts.pending },
          { key: "duplicate", label: "สงสัยซ้ำ", count: counts.duplicate },
          { key: "failed", label: "อ่านไม่สำเร็จ", count: counts.failed },
          { key: "approved", label: "อนุมัติแล้ว", count: null },
          { key: "paid", label: "โอนสำเร็จ", count: null },
          { key: "rejected", label: "ไม่จ่าย", count: null },
          { key: "all", label: "ทั้งหมด", count: null },
        ]}
        failed={failed.map((f) => ({ ...f, createdAt: dayTH(f.createdAt) }))}
        rows={rows.map((r) => {
          const original = originals.find((o) => o.id === r.duplicateOfId);
          return {
            id: r.id,
            source: r.source,
            inboxId: r.inboxId,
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
            warnings: r.warnings,
            status: r.status,
            statusNote: r.statusNote,
            approvedByName: r.approvedByName,
            createdAt: dayTH(r.createdAt),
            duplicateOf: original ? { invoiceNo: original.invoiceNo, status: original.status, inboxId: original.inboxId, createdAt: dayTH(original.createdAt) } : null,
          };
        })}
      />
      <PayableSettings
        purposes={purposes}
        isSuperAdmin={isSuperAdmin}
        canApprove={canApprove}
        setup={[
          { label: "Claude อ่านบิลและ statement", ready: has("ANTHROPIC_API_KEY") },
          { label: "รับบิลจากกลุ่ม LINE", ready: has("PAYABLE_LINE_CHANNEL_SECRET", "PAYABLE_LINE_ACCESS_TOKEN", "PAYABLE_LINE_GROUP_IDS") },
          { label: "แจ้งเจ้าของทาง LINE", ready: has("PAYABLE_LINE_ACCESS_TOKEN", "PAYABLE_LINE_OWNER_ID") },
          { label: "รับบิลจากอีเมล", ready: has("PAYABLE_INBOX_SECRET") },
        ]}
        staff={assignable.map((s) => ({ id: s.id, name: s.name, duties: assigned.filter((d) => d.staffId === s.id).map((d) => d.duty) }))}
      />
    </div>
  );
}
