import ExcelJS from "exceljs";
import type { AccWhtFormType } from "@lamunn/db-finance";
import type { WhtReport } from "./taxReports";
import { formatAccountingDate } from "./dateFormat";
import { formatWhtPayeeDisplayName, WHT_FORM_SHORT } from "./whtTypes";

export interface WhtExcelOptions {
  companyName: string;
  companyTaxId: string;
  companyAddress: string;
  formType: AccWhtFormType;
  year: number;
  month: number;
  periodLabel?: string;
}

const THAI_MONTHS = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
const HEADERS = ["ลำดับ", "วันที่จ่าย", "เลขที่หนังสือรับรอง", "ผู้รับเงิน", "ที่อยู่", "เลขผู้เสียภาษี", "ประเภทเงินได้", "จำนวนเงินที่จ่าย", "อัตรา", "ภาษีที่หัก", "สถานะ"];
const WIDTHS = [8, 14, 22, 36, 48, 18, 32, 18, 12, 18, 14];

/** Excel ใช้ข้อมูลชุดเดียวกับหน้ารายงาน เพื่อไม่ให้ยอดที่ดาวน์โหลดต่างจากยอดที่ผู้ทำบัญชีตรวจบนจอ */
export function buildWhtWorkbook(report: WhtReport, opts: WhtExcelOptions): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(opts.formType);
  WIDTHS.forEach((width, index) => (ws.getColumn(index + 1).width = width));

  const heading = [
    opts.companyName,
    `${WHT_FORM_SHORT[opts.formType]} — ภาษีเงินได้หัก ณ ที่จ่าย`,
    opts.periodLabel ?? `สำหรับเดือน ${THAI_MONTHS[opts.month - 1]} ${opts.year + 543}`,
    `เลขประจำตัวผู้เสียภาษี ${opts.companyTaxId || "-"}`,
    opts.companyAddress,
  ];
  heading.forEach((value, index) => {
    ws.mergeCells(index + 1, 1, index + 1, HEADERS.length);
    const cell = ws.getCell(index + 1, 1);
    cell.value = value;
    cell.font = { bold: index < 3, size: index === 0 ? 14 : 11 };
    cell.alignment = { horizontal: "center", vertical: "middle" };
  });

  const headerRow = ws.getRow(7);
  HEADERS.forEach((header, index) => {
    const cell = headerRow.getCell(index + 1);
    cell.value = header;
    cell.font = { bold: true };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE5E7EB" } };
    cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
    cell.border = { top: { style: "thin" }, bottom: { style: "thin" }, left: { style: "thin" }, right: { style: "thin" } };
  });

  const firstDataRow = 8;
  report.rows.forEach((row, index) => {
    const excelRow = ws.getRow(firstDataRow + index);
    excelRow.values = [
      index + 1,
      formatAccountingDate(row.payDate),
      row.docNo,
      formatWhtPayeeDisplayName(opts.formType, row.payeeName, row.payeeBranchTag),
      row.payeeAddress ?? "",
      row.payeeTaxId ?? "",
      row.incomeType,
      row.voided ? null : row.base / 100,
      row.voided ? null : row.rate,
      row.voided ? null : row.wht / 100,
      row.voided ? "ยกเลิก" : "ใช้งาน",
    ];
    if (row.voided) {
      excelRow.font = { color: { argb: "FFB91C1C" } };
      excelRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFEF2F2" } };
    }
    excelRow.getCell(8).numFmt = "#,##0.00";
    excelRow.getCell(9).numFmt = "0.00%";
    excelRow.getCell(10).numFmt = "#,##0.00";
    excelRow.getCell(1).alignment = { horizontal: "center" };
    excelRow.getCell(2).alignment = { horizontal: "center" };
    excelRow.getCell(5).alignment = { vertical: "top", wrapText: true };
  });

  const lastDataRow = firstDataRow + Math.max(report.rows.length, 1) - 1;
  const totalRow = ws.getRow(lastDataRow + 1);
  totalRow.getCell(7).value = `รวมใช้งาน ${report.activeCount} รายการ · ผู้รับเงิน ${report.payeeCount} ราย${report.voidedCount ? ` · ยกเลิก ${report.voidedCount} รายการ` : ""}`;
  totalRow.getCell(7).font = { bold: true };
  totalRow.getCell(8).value = { formula: `SUM(H${firstDataRow}:H${lastDataRow})`, result: report.totalBase / 100 };
  totalRow.getCell(10).value = { formula: `SUM(J${firstDataRow}:J${lastDataRow})`, result: report.totalWht / 100 };
  [8, 10].forEach((column) => {
    totalRow.getCell(column).numFmt = "#,##0.00";
    totalRow.getCell(column).font = { bold: true };
    totalRow.getCell(column).border = { top: { style: "thin" }, bottom: { style: "double" } };
  });

  ws.views = [{ state: "frozen", ySplit: 7 }];
  ws.pageSetup = { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  return wb;
}

export function whtExcelFilename(formType: AccWhtFormType, year: number, month: number) {
  return `${formType.toLowerCase()}-report-${year}-${String(month).padStart(2, "0")}.xlsx`;
}
