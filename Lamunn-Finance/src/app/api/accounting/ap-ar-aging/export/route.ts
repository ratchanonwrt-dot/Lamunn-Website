import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { requireSectionApi } from "@/lib/permissions";
import { agingKindFilters, agingReportFilters, loadAgingReport, type AgingKind } from "@/lib/accounting/apArAgingReport";
import { formatAccountingDate } from "@/lib/accounting/dateFormat";
import { toBaht } from "@/lib/accounting/money";
import { summarizeAgingRows } from "@/lib/accounting/apArAging";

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
  const summaries = summarizeAgingRows(rows);
  const isAr = kind === "ar";
  const sheet = workbook.addWorksheet(isAr ? "ลูกหนี้ AR Aging" : "เจ้าหนี้ AP Aging");

  sheet.addRow([isAr ? "รายงานลูกหนี้ (AR Aging)" : "รายงานเจ้าหนี้ (AP Aging)"]);
  sheet.mergeCells("A1:E1");
  sheet.getCell("A1").font = { bold: true, size: 16 };
  sheet.getCell("A1").alignment = { horizontal: "center" };
  sheet.addRow([]);
  sheet.addRow([isAr ? "ชื่อลูกหนี้" : "ชื่อเจ้าหนี้", "จำนวนรายการ", "วันที่รายการแรก", isAr ? "วันที่รับชำระล่าสุด" : "วันที่จ่ายชำระล่าสุด", "ยอดคงเหลือ (บาท)"]);
  const header = sheet.getRow(3);
  header.font = { bold: true, color: { argb: "FFFFFFFF" } };
  header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: isAr ? "FF2459A9" : "FFA86408" } };

  for (const row of summaries) {
    sheet.addRow([
      row.partnerName,
      row.transactionCount,
      formatAccountingDate(row.firstTransactionDate),
      row.latestSettlementDate ? formatAccountingDate(row.latestSettlementDate) : "",
      toBaht(row.balanceSatang),
    ]);
  }
  const totalRow = sheet.addRow(["รวมยอดคงเหลือ", "", "", "", toBaht(rows.reduce((sum, row) => sum + row.balanceSatang, 0))]);
  totalRow.font = { bold: true };
  sheet.mergeCells(totalRow.number, 1, totalRow.number, 4);
  totalRow.getCell(1).alignment = { horizontal: "right" };

  sheet.columns = [{ width: 48 }, { width: 14 }, { width: 18 }, { width: 20 }, { width: 22 }];
  sheet.getColumn(5).numFmt = "#,##0.00";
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
