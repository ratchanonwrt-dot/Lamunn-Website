import { prisma } from "@lamunn/db-finance";
import PayableSteps from "@/components/accounting/payables/PayableSteps";
import RentPanel from "@/components/accounting/payables/RentPanel";
import { Hero } from "@/components/accounting/payables/ui";
import { fmtSatang, toSatang } from "@/lib/accounting/money";
import { getDuties } from "@/lib/accounting/payables/duties";
import { todayTH } from "@/lib/accounting/payables/logic";
import { checkRents, RENT_WHERE, rentPart } from "@/lib/accounting/payables/rent";
import { ROW_INCLUDE, toPayableRow } from "@/lib/accounting/payables/rows";
import { payableCounts } from "@/lib/accounting/payables/service";
import { requireSectionPage } from "@/lib/permissions";

export const dynamic = "force-dynamic";

/** แยกจากหน้าตรวจบิลเพราะค่าเช่าต้องเทียบกับยอดขาย บิลอื่นไม่ต้อง รวมหน้าเดียวกันแล้วพนักงานงง */
export default async function RentCheckPage() {
  const staff = await requireSectionPage("ACCOUNTING");
  const [found, done, branches, vendors, counts, duties] = await Promise.all([
    prisma.accPayable.findMany({ where: { status: "PENDING", ...RENT_WHERE }, include: ROW_INCLUDE, orderBy: { createdAt: "asc" } }),
    prisma.accPayable.findMany({
      where: { status: { in: ["APPROVED", "IN_ROUND", "SENT", "UNMATCHED", "PAID"] }, rentMonth: { not: null }, ...RENT_WHERE },
      include: { items: true },
      orderBy: { approvedAt: "desc" },
      take: 30,
    }),
    prisma.branch.findMany({ orderBy: { sortOrder: "asc" }, select: { id: true, name: true } }),
    prisma.accPayableVendor.findMany({ select: { nameKey: true, companyKey: true, category: true } }),
    payableCounts(),
    getDuties(staff),
  ]);
  const checks = await checkRents(found);
  const today = todayTH();
  const rows = found.map((r) => ({ ...toPayableRow(r, vendors, today), rent: checks.get(r.id)! }));
  const canEdit = staff.permissions.ACCOUNTING.canEdit;
  const count = (...states: string[]) => rows.filter((r) => states.includes(r.rent.state));
  const wrong = count("over", "under");
  const over = count("over").reduce((sum, r) => sum + r.rent.diffSatang!, 0);

  return (
    <div>
      <PayableSteps page="rent" counts={counts} duties={duties} canEdit={canEdit} />
      <Hero
        eyebrow="บิลค่าเช่าเทียบกับยอดที่คำนวณจาก POS"
        title={rows.length === 0 ? "ตรวจค่าเช่าครบแล้ว" : wrong.length ? `ไม่ตรง ${wrong.length} จาก ${rows.length} ใบ` : `รอตรวจ ${rows.length} ใบ`}
        notes={[
          over > 0 && `ห้างเก็บเกินยอดที่คำนวณ รวม ${fmtSatang(over)} บาท`,
          count("unknown").length > 0 && `ยังเทียบไม่ได้ ${count("unknown").length} ใบ`,
          count("match").length > 0 && `ตรงกับ POS ${count("match").length} ใบ`,
        ]}
      />
      <RentPanel
        rows={rows}
        checked={done.map((d) => ({
          id: d.id,
          branchName: branches.find((b) => b.id === d.rentBranchId)?.name ?? "ไม่ระบุสาขา",
          month: d.rentMonth!,
          billSatang: rentPart(d),
          expectedSatang: d.rentExpected === null ? null : toSatang(d.rentExpected),
          note: d.rentNote,
          status: d.status,
        }))}
        branches={branches}
        canAct={canEdit && duties.APPROVER.mine}
      />
    </div>
  );
}
