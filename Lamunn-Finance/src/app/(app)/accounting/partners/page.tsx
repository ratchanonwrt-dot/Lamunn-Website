import { prisma } from "@lamunn/db-finance";
import { requireSectionPage } from "@/lib/permissions";
import { CategoryProvider } from "@/components/accounting/payables/CategoryFields";
import { loadCategories } from "@/lib/accounting/payables/service";
import { getDuties } from "@/lib/accounting/payables/duties";
import { linkMallStores, loadPartners } from "@/lib/accounting/payables/partners";
import AddPartnerForm from "@/components/accounting/AddPartnerForm";
import ImportPartnersButton from "@/components/accounting/ImportPartnersButton";
import PartnerList from "@/components/accounting/PartnerList";

export const dynamic = "force-dynamic";

export default async function PartnersPage() {
  const staff = await requireSectionPage("ACCOUNTING");
  const { permissions } = staff;
  const canEdit = permissions.ACCOUNTING.canEdit;

  const [partners, usage, stores, active, duties, categories] = await Promise.all([
    prisma.accPartner.findMany({
      orderBy: { name: "asc" },
      include: { branches: { orderBy: [{ isDefault: "desc" }, { branchTag: "asc" }] } },
    }),
    prisma.accJournalLine.groupBy({ by: ["partnerId"], _count: { _all: true } }),
    prisma.branch.findMany({ orderBy: { sortOrder: "asc" }, select: { id: true, name: true, type: true, creditTermConfig: { select: { mallLegalName: true } } } }),
    loadPartners(),
    getDuties(staff),
    loadCategories(),
  ]);
  const mallStores = linkMallStores(active, stores);
  const usedCount = new Map(usage.filter((u) => u.partnerId).map((u) => [u.partnerId as string, u._count._all]));

  return (
    <div>
      <h1 className="mb-1 text-xl font-bold text-gray-900">คู่ค้า (ลูกหนี้/เจ้าหนี้)</h1>
      <p className="mb-4 text-sm text-gray-500">
        ฐานข้อมูลคนที่เราจ่ายเงินให้หรือค้างรับจาก — เลือกได้จากช่อง &ldquo;ซัพพลายเออร์&rdquo; ตอนคีย์ใบสำคัญ
        และใช้ตอนตรวจบิลในหน้า &ldquo;รายการต้องชำระ&rdquo; (กด &ldquo;ตรวจบิล&rdquo; เพื่อใส่เลขบัญชี หมวด และสาขาที่เช่า)
        คู่ค้าที่เคยใช้ในใบสำคัญแล้วลบไม่ได้ ปิดใช้งานแทนได้
      </p>

      {canEdit && (
        <div className="mb-5 flex flex-wrap items-center gap-3">
          <AddPartnerForm />
          <ImportPartnersButton />
        </div>
      )}

      <CategoryProvider categories={categories}>
      <PartnerList
        canEdit={canEdit}
        canEditBilling={canEdit && duties.APPROVER.mine}
        stores={stores.map((s) => ({ id: s.id, name: s.name, creditTerm: s.type === "CREDIT_TERM" }))}
        partners={partners.map((p) => ({
          id: p.id,
          name: p.name,
          type: p.type,
          phone: p.phone,
          taxId: p.taxId,
          branchTag: p.branchTag,
          address: p.address,
          note: p.note,
          billing: { nickname: p.nickname, bankName: p.bankName, bankAccountNo: p.bankAccountNo, payCategory: p.payCategory, payPurpose: p.payPurpose, storeIds: p.storeIds },
          mallStoreIds: mallStores.get(p.id) ?? [],
          isActive: p.isActive,
          usedCount: usedCount.get(p.id) ?? 0,
          branches: p.branches.map((branch) => ({
            id: branch.id,
            branchTag: branch.branchTag,
            address: branch.address,
            isDefault: branch.isDefault,
            isActive: branch.isActive,
          })),
        }))}
      />
      </CategoryProvider>
    </div>
  );
}
