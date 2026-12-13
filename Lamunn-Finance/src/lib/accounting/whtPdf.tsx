import path from "path";
import React from "react";
import { Document, Font, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import type { AccWhtFormType } from "@lamunn/db-finance";
import type { WhtReport, WhtRow } from "./taxReports";
import { formatAccountingDate } from "./dateFormat";
import { fmtSatang } from "./money";
import { formatWhtPayeeDisplayName, WHT_FORM_SHORT } from "./whtTypes";

const ROWS_PER_PAGE = 12;

let fontsRegistered = false;
function ensureFontsRegistered() {
  if (fontsRegistered) return;
  Font.register({
    family: "NotoSansThai",
    fonts: [
      { src: path.join(process.cwd(), "src/fonts/NotoSansThai-Regular.ttf"), fontWeight: "normal" },
      { src: path.join(process.cwd(), "src/fonts/NotoSansThai-Bold.ttf"), fontWeight: "bold" },
    ],
  });
  Font.registerHyphenationCallback((word) => [word]);
  fontsRegistered = true;
}

const styles = StyleSheet.create({
  page: {
    fontFamily: "NotoSansThai",
    fontSize: 7.5,
    paddingTop: 24,
    paddingBottom: 24,
    paddingHorizontal: 22,
    color: "#111827",
  },
  companyName: { fontSize: 13, fontWeight: "bold", textAlign: "center" },
  companyMeta: { marginTop: 2, fontSize: 7, textAlign: "center", color: "#374151" },
  title: { marginTop: 7, fontSize: 11, fontWeight: "bold", textAlign: "center" },
  subtitle: { marginTop: 2, marginBottom: 10, fontSize: 8, textAlign: "center" },
  table: { borderLeftWidth: 0.7, borderTopWidth: 0.7, borderColor: "#111827" },
  headerRow: { flexDirection: "row", backgroundColor: "#f3f4f6", fontWeight: "bold" },
  row: { flexDirection: "row", minHeight: 31 },
  cell: {
    borderRightWidth: 0.7,
    borderBottomWidth: 0.7,
    borderColor: "#111827",
    paddingHorizontal: 3,
    paddingVertical: 3,
    justifyContent: "center",
  },
  center: { textAlign: "center" },
  right: { textAlign: "right" },
  totalRow: { flexDirection: "row", fontWeight: "bold", backgroundColor: "#f9fafb" },
  footer: { position: "absolute", bottom: 8, left: 22, right: 22, flexDirection: "row", justifyContent: "space-between", fontSize: 6.5, color: "#6b7280" },
});

const widths = ["4%", "8%", "12%", "15%", "18%", "11%", "14%", "8%", "5%", "5%"] as const;
const headers = ["ลำดับ", "วันที่จ่าย", "เลขที่หนังสือรับรอง", "ผู้รับเงิน", "ที่อยู่", "เลขผู้เสียภาษี", "ประเภทเงินได้", "จำนวนเงินที่จ่าย", "อัตรา", "ภาษีที่หัก"];

function Cell({ width, children, align }: { width: string; children?: React.ReactNode; align?: "center" | "right" }) {
  return (
    <View style={{ ...styles.cell, width }}>
      <Text style={align === "center" ? styles.center : align === "right" ? styles.right : undefined}>{children}</Text>
    </View>
  );
}

function ReportRow({ row, index, formType }: { row: WhtRow; index: number; formType: AccWhtFormType }) {
  return (
    <View style={styles.row} wrap={false}>
      <Cell width={widths[0]} align="center">{index + 1}</Cell>
      <Cell width={widths[1]} align="center">{formatAccountingDate(row.payDate)}</Cell>
      <Cell width={widths[2]}>{row.docNo}</Cell>
      <Cell width={widths[3]}>{formatWhtPayeeDisplayName(formType, row.payeeName, row.payeeBranchTag)}</Cell>
      <Cell width={widths[4]}>{row.payeeAddress || "-"}</Cell>
      <Cell width={widths[5]}>{row.payeeTaxId || "-"}</Cell>
      <Cell width={widths[6]}>{row.incomeType}</Cell>
      <Cell width={widths[7]} align="right">{fmtSatang(row.base, { zeroDash: false })}</Cell>
      <Cell width={widths[8]} align="right">{(row.rate * 100).toFixed(2)}%</Cell>
      <Cell width={widths[9]} align="right">{fmtSatang(row.wht, { zeroDash: false })}</Cell>
    </View>
  );
}

export interface WhtPdfOptions {
  companyName: string | null;
  companyTaxId: string | null;
  companyAddress: string | null;
  formType: AccWhtFormType;
  periodLabel: string;
}

function WhtPdfDocument({ report, options }: { report: WhtReport; options: WhtPdfOptions }) {
  // แบ่งหน้าเองเพื่อให้หัวตารางและเลขหน้าคงที่ และทุกครั้งที่ดาวน์โหลดได้ไฟล์เดียวที่อ่านง่ายเหมือนกัน
  const pages = report.rows.length === 0
    ? [[]]
    : Array.from({ length: Math.ceil(report.rows.length / ROWS_PER_PAGE) }, (_, pageIndex) =>
        report.rows.slice(pageIndex * ROWS_PER_PAGE, (pageIndex + 1) * ROWS_PER_PAGE)
      );

  return (
    <Document title={`${WHT_FORM_SHORT[options.formType]} ${options.periodLabel}`}>
      {pages.map((rows, pageIndex) => {
        const isLastPage = pageIndex === pages.length - 1;
        return (
          <Page key={pageIndex} size="A4" orientation="landscape" style={styles.page}>
            <Text style={styles.companyName}>{options.companyName || "ชื่อบริษัท"}</Text>
            {options.companyAddress ? <Text style={styles.companyMeta}>{options.companyAddress}</Text> : null}
            {options.companyTaxId ? <Text style={styles.companyMeta}>เลขประจำตัวผู้เสียภาษี {options.companyTaxId}</Text> : null}
            <Text style={styles.title}>{WHT_FORM_SHORT[options.formType]} — ภาษีเงินได้หัก ณ ที่จ่าย</Text>
            <Text style={styles.subtitle}>{options.periodLabel} · ผู้รับเงิน {report.payeeCount} ราย · รวม {report.rows.length} รายการ</Text>

            <View style={styles.table}>
              <View style={styles.headerRow}>
                {headers.map((header, index) => <Cell key={header} width={widths[index]} align="center">{header}</Cell>)}
              </View>
              {rows.length === 0 ? (
                <View style={{ ...styles.cell, minHeight: 60, width: "100%" }}><Text style={styles.center}>ไม่มีรายการในงวดที่เลือก</Text></View>
              ) : rows.map((row, rowIndex) => (
                <ReportRow key={row.id} row={row} index={pageIndex * ROWS_PER_PAGE + rowIndex} formType={options.formType} />
              ))}
              {isLastPage && report.rows.length > 0 ? (
                <View style={styles.totalRow} wrap={false}>
                  <Cell width="82%" align="right">รวม {report.rows.length} รายการ · ผู้รับเงิน {report.payeeCount} ราย</Cell>
                  <Cell width="8%" align="right">{fmtSatang(report.totalBase, { zeroDash: false })}</Cell>
                  <Cell width="5%" />
                  <Cell width="5%" align="right">{fmtSatang(report.totalWht, { zeroDash: false })}</Cell>
                </View>
              ) : null}
            </View>

            <View style={styles.footer} fixed>
              <Text>ดาวน์โหลดจากระบบ Lamunn Finance</Text>
              <Text>หน้า {pageIndex + 1} / {pages.length}</Text>
            </View>
          </Page>
        );
      })}
    </Document>
  );
}

export async function renderWhtReportPdf(report: WhtReport, options: WhtPdfOptions): Promise<Buffer> {
  ensureFontsRegistered();
  return renderToBuffer(<WhtPdfDocument report={report} options={options} />);
}

export function whtPdfFilename(formType: AccWhtFormType, periodKey: string) {
  return `${formType.toLowerCase()}-all-${periodKey}.pdf`;
}
