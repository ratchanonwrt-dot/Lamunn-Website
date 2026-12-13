import { NextRequest, NextResponse } from "next/server";
import { requireSectionApi } from "@/lib/permissions";
import { getAllSettings } from "@/lib/settings";
import { buildWhtReport } from "@/lib/accounting/taxReports";
import { resolveReportPeriod } from "@/lib/accounting/reportPeriod";
import { renderWhtReportPdf, whtPdfFilename } from "@/lib/accounting/whtPdf";
import { thaiMonthLabel } from "@/lib/format";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const staff = await requireSectionApi("ACCOUNTING", "view");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const period = resolveReportPeriod(Object.fromEntries(req.nextUrl.searchParams.entries()));
  const { year, month, start, end } = period;

  // ปุ่มนี้สร้างเฉพาะ ภ.ง.ด.53 ตามงานที่ขอ เพื่อไม่เพิ่มช่องทางดาวน์โหลดที่ยังไม่ได้ตรวจรับในแบบอื่น
  const formType = req.nextUrl.searchParams.get("formType");
  if (formType !== "PND53") return NextResponse.json({ error: "รองรับการดาวน์โหลดทั้งหมดเฉพาะ ภ.ง.ด.53" }, { status: 400 });

  const [settings, report] = await Promise.all([getAllSettings(), buildWhtReport(start, end, formType)]);
  const periodLabel = period.mode === "month" ? `สำหรับเดือน ${thaiMonthLabel(year, month - 1)}` : period.label;
  const periodKey = period.mode === "month"
    ? `${year}-${String(month).padStart(2, "0")}`
    : period.mode === "all"
      ? "all"
      : `${period.fromText}-to-${period.toText}`;
  const buffer = await renderWhtReportPdf(report, {
    companyName: settings.companyName,
    companyTaxId: settings.companyTaxId,
    companyAddress: settings.companyAddress,
    formType,
    periodLabel,
  });

  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${whtPdfFilename(formType, periodKey)}"`,
      "Cache-Control": "no-store",
    },
  });
}
