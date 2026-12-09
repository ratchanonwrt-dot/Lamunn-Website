import { requireSectionPage } from "@/lib/permissions";
import WhtReportView from "@/components/accounting/WhtReportView";
import type { ReportPeriodParams } from "@/lib/accounting/reportPeriod";

export const dynamic = "force-dynamic";

export default async function PND3Page({ searchParams }: { searchParams: ReportPeriodParams }) {
  const { permissions } = await requireSectionPage("ACCOUNTING");
  return (
    <WhtReportView
      formType="PND3"
      basePath="/accounting/tax-reports/pnd3"
      canEdit={permissions.ACCOUNTING.canEdit}
      searchParams={searchParams}
    />
  );
}
