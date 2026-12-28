import { prisma } from "@lamunn/db-finance";
import PayableSteps from "@/components/accounting/payables/PayableSteps";
import VendorsPanel from "@/components/accounting/payables/VendorsPanel";
import { getDuties } from "@/lib/accounting/payables/duties";
import { payableCounts } from "@/lib/accounting/payables/service";
import { requireSectionPage } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function PayableVendorsPage() {
  const staff = await requireSectionPage("ACCOUNTING");
  const [vendors, counts, duties] = await Promise.all([
    prisma.accPayableVendor.findMany({
      orderBy: [{ name: "asc" }, { address: "asc" }],
      select: { id: true, name: true, companyName: true, address: true, bankName: true, bankAccountNo: true, category: true, purpose: true },
    }),
    payableCounts(),
    getDuties(staff),
  ]);
  const canEdit = staff.permissions.ACCOUNTING.canEdit;
  return (
    <div>
      <PayableSteps page="vendors" counts={counts} duties={duties} canEdit={canEdit} />
      <VendorsPanel vendors={vendors} canAct={canEdit && duties.APPROVER.mine} />
    </div>
  );
}
