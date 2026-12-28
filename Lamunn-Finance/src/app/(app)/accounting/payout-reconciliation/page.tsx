import { prisma } from "@lamunn/db-finance";
import PayableSteps from "@/components/accounting/payables/PayableSteps";
import ReconciliationPanel from "@/components/accounting/payables/ReconciliationPanel";
import { Hero } from "@/components/accounting/payables/ui";
import { fmtSatang, toSatang } from "@/lib/accounting/money";
import { getDuties } from "@/lib/accounting/payables/duties";
import { dayLabel, todayTH } from "@/lib/accounting/payables/logic";
import { payableCounts } from "@/lib/accounting/payables/service";
import { requireSectionPage } from "@/lib/permissions";

export const dynamic = "force-dynamic";

const iso = (date: Date | null | undefined) => date?.toISOString().slice(0, 10) ?? null;

export default async function PayoutReconciliationPage() {
  const staff = await requireSectionPage("ACCOUNTING");
  const include = { round: { select: { plannedDate: true } } };
  const recent = new Date(Date.now() - 60 * 86400e3);
  const [open, check, lines, statements, duties, counts] = await Promise.all([
    prisma.accPayable.findMany({ where: { status: { in: ["UNMATCHED", "SENT"] } }, include, orderBy: { updatedAt: "desc" } }),
    prisma.accPayable.findMany({ where: { status: "PAID", statusNote: { not: null }, updatedAt: { gte: recent } }, include, orderBy: { updatedAt: "desc" }, take: 50 }),
    prisma.accPayoutStatementLine.findMany({ where: { isRepeat: false, payables: { none: {} } }, orderBy: [{ txnDate: "desc" }, { seq: "asc" }], take: 300 }),
    prisma.accPayoutStatement.findMany({
      orderBy: { createdAt: "desc" },
      take: 20,
      // ไม่ดึงคอลัมน์ data (ไฟล์ทั้งไฟล์) มาหน้ารายการ
      select: {
        id: true, fileName: true, status: true, periodFrom: true, periodTo: true, createdAt: true, createdBy: true, errorMessage: true, warnings: true, lineStatus: true, lineError: true,
        lines: { select: { _count: { select: { payables: true } } } },
      },
    }),
    getDuties(staff),
    payableCounts(),
  ]);
  const toItem = (p: (typeof open)[number]) => ({
    id: p.id,
    payeeName: p.payeeName,
    purpose: p.purpose,
    netSatang: toSatang(p.amount) - toSatang(p.whtAmount),
    plannedDate: iso(p.round?.plannedDate),
    note: p.statusNote,
  });

  const canEdit = staff.permissions.ACCOUNTING.canEdit;
  const today = todayTH();
  const uploaded = statements.find((s) => s.status === "DONE" && todayTH(s.createdAt) === today);
  const latest = statements.find((s) => s.status === "DONE" && s.periodTo);
  const stuck = open.filter((p) => p.status === "UNMATCHED").reduce((sum, p) => sum + toSatang(p.amount) - toSatang(p.whtAmount), 0);

  return (
    <div>
      <PayableSteps current="RECONCILER" counts={counts} duties={duties} canEdit={canEdit} />
      <Hero
        eyebrow={`วัน${dayLabel(today)}`}
        title={uploaded ? "วันนี้อัปโหลด statement แล้ว" : "วันนี้ยังไม่ได้อัปโหลด statement"}
        notes={[
          uploaded ? uploaded.createdBy && `โดย ${uploaded.createdBy}` : "ใครเข้ามาก่อนอัปได้เลย ทำทุกเช้า",
          latest?.periodTo ? `เช็คยอดถึงวัน${dayLabel(iso(latest.periodTo)!)} แล้ว` : null,
        ]}
      >
        <dl className="grid grid-cols-3 gap-3 py-1">
          {[["ไม่พบยอดโอน", String(counts.unmatched)], ["ยอดที่ค้าง (บาท)", fmtSatang(stuck)], ["รอ statement", String(counts.sent)]].map(([label, value]) => (
            <div key={label}><dt className="text-xs text-brand-100">{label}</dt><dd className="text-lg font-bold tabular-nums">{value}</dd></div>
          ))}
        </dl>
      </Hero>
      <ReconciliationPanel
        unmatched={open.filter((p) => p.status === "UNMATCHED").map(toItem)}
        waiting={open.filter((p) => p.status === "SENT").map(toItem)}
        check={check.map(toItem)}
        lines={lines.map((l) => ({ id: l.id, date: iso(l.txnDate)!, satang: toSatang(l.amount), text: [l.counterparty, l.description, l.accountHint].filter(Boolean).join(" · ") }))}
        statements={statements.map(({ lines: own, createdAt, createdBy, ...s }) => ({
          ...s,
          periodFrom: iso(s.periodFrom),
          periodTo: iso(s.periodTo),
          lineCount: own.length,
          matched: own.reduce((sum, l) => sum + l._count.payables, 0),
        }))}
        canResolve={canEdit && duties.RECONCILER.mine}
      />
    </div>
  );
}
