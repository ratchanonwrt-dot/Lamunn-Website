import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { requireSectionApi } from "@/lib/permissions";
import { agingKindFilters, agingReportFilters, loadAgingReport, type AgingKind } from "@/lib/accounting/apArAgingReport";
import { formatAccountingDate } from "@/lib/accounting/dateFormat";
import { toBaht } from "@/lib/accounting/money";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const staff = await requireSectionApi("ACCOUNTING", "view");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const filters = agingReportFilters(Object.fromEntries(req.nextUrl.searchParams.entries()));
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Lamunn Finance";
  const kinds: AgingKind[] = filters.kind === "all" ? ["ar", "ap"] : [filters.kind];

  for (const kind of kinds) {
  const rows = await loadAgingReport(agingKindFilters(filters, kind));
  const isAr = kind === "ar";
  const sheet = workbook.addWorksheet(isAr ? "ลูกหนี้ AR Aging" : "เจ้าหนี้ AP Aging");

  sheet.addRow([isAr ? "รายงานลูกหนี้ (AR Aging)" : "รายงานเจ้าหนี้ (AP Aging)"]);
  sheet.mergeCells("A1:D1");
  sheet.getCell("A1").font = { bold: true, size: 16 };
  sheet.getCell("A1").alignment = { horizontal: "center" };
  sheet.addRow([]);
  sheet.addRow([isAr ? "ชื่อลูกหนี้" : "ชื่อเจ้าหนี้", "วันที่เกิดรายการ", isAr ? "วันที่รับชำระ" : "วันที่จ่ายชำระ", "ยอดคงเหลือ (บาท)"]);
  const header = sheet.getRow(3);
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: isAr ? "FF2459A9" : "FFA86408" } };

  for (const row of rows) {
    sheet.addRow([
      row.partnerName,
      formatAccountingDate(row.transactionDate),
      row.settlementDate ? formatAccountingDate(row.settlementDate) : "",
      toBaht(row.balanceSatang),
    ]);
  }
  const totalRow = sheet.addRow(["รวมยอดคงเหลือ", "", "", toBaht(rows.reduce((sum, row) => sum + row.balanceSatang, 0))]);
  totalRow.font = { bold: true };
  sheet.mergeCells(totalRow.number, 1, totalRow.number, 3);
  totalRow.getCell(1).alignment = { horizontal: "right" };

  sheet.columns = [{ width: 48 }, { width: 18 }, { width: 18 }, { width: 22 }];
  sheet.getColumn(4).numFmt = "#,##0.00";
  sheet.views = [{ state: "frozen", ySplit: 3 }];
  sheet.eachRow((row, rowNumber) => {
    if (rowNumber < 3) return;
    row.eachCell((cell) => {
      cell.border = {
        top: { style: "thin", color: { argb: "FFD9D9D9" } },
        left: { style: "thin", color: { argb: "FFD9D9D9" } },
        bottom: { style: "thin", color: { argb: "FFD9D9D9" } },
        right: { style: "thin", color: { argb: "FFD9D9D9" } },
      };
    });
  });
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const filename = `ap-ar-aging-${filters.kind}.xlsx`;
  return new NextResponse(buffer as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
