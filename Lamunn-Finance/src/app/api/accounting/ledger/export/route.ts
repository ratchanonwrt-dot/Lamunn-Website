import { NextRequest, NextResponse } from "next/server";
import { requireSectionApi } from "@/lib/permissions";
import { getAllSettings } from "@/lib/settings";
import { buildLedgerWorkbook, ledgerExcelFilename, loadLedgerExportData } from "@/lib/accounting/ledgerExcel";
import { resolveReportPeriod } from "@/lib/accounting/reportPeriod";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const staff = await requireSectionApi("ACCOUNTING", "view");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const period = resolveReportPeriod(Object.fromEntries(req.nextUrl.searchParams.entries()));
  const { year, month, start, end } = period;
  const accountId = req.nextUrl.searchParams.get("accountId") || undefined;
  if (!Number.isInteger(year) || year < 2000 || year > 2200 || !Number.isInteger(month) || month < 1 || month > 12) {
    return NextResponse.json({ error: "งวดบัญชีไม่ถูกต้อง" }, { status: 400 });
  }

  const [settings, accounts] = await Promise.all([
    getAllSettings(),
    loadLedgerExportData({ start, end, accountId }),
  ]);
  if (accountId && accounts.length === 0) {
    return NextResponse.json({ error: "ไม่พบบัญชีที่เลือก" }, { status: 404 });
  }

  const workbook = buildLedgerWorkbook(accounts, { companyName: settings.companyName, year, month, periodLabel: period.label });
  const buffer = await workbook.xlsx.writeBuffer();
  const filename = ledgerExcelFilename(year, month, accountId ? accounts[0]?.code : undefined, period.mode);

  return new NextResponse(buffer as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
