import { requireSectionPage } from "@/lib/permissions";
import WhtReportView from "@/components/accounting/WhtReportView";
import type { ReportPeriodParams } from "@/lib/accounting/reportPeriod";

export const dynamic = "force-dynamic";

export default async function PND53Page({ searchParams }: { searchParams: ReportPeriodParams }) {
  const { permissions } = await requireSectionPage("ACCOUNTING");
  return (
    <WhtReportView
      formType="PND53"
      basePath="/accounting/tax-reports/pnd53"
      canEdit={permissions.ACCOUNTING.canEdit}
      searchParams={searchParams}
    />
  );
}
