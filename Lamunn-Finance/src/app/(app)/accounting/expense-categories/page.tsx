import CategoriesPanel from "@/components/accounting/payables/CategoriesPanel";
import PayableSteps from "@/components/accounting/payables/PayableSteps";
import { getDuties } from "@/lib/accounting/payables/duties";
import { loadCategories, payableCounts } from "@/lib/accounting/payables/service";
import { requireSectionPage } from "@/lib/permissions";

export const dynamic = "force-dynamic";

export default async function ExpenseCategoriesPage() {
  const staff = await requireSectionPage("ACCOUNTING");
  const [categories, counts, duties] = await Promise.all([loadCategories(), payableCounts(), getDuties(staff)]);
  const canEdit = staff.permissions.ACCOUNTING.canEdit;
  return (
    <div>
      <PayableSteps page="categories" counts={counts} duties={duties} canEdit={canEdit} />
      <CategoriesPanel categories={categories} canAct={canEdit && duties.APPROVER.mine} />
    </div>
  );
}
