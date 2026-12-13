import path from "path";
import React from "react";
import { Document, Font, Image, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import type { AccWhtFormType } from "@lamunn/db-finance";
import { bahtTextFromSatang } from "./bahtText";
import { formatAccountingDate } from "./dateFormat";
import { fmtSatang } from "./money";
import { formatWhtOtherIncomeType } from "./whtCertificatePrint";
import { formatWhtPayeeDisplayName, WHT_FORM_SHORT } from "./whtTypes";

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

const PAYER_ADDRESS = "457/2 ถนนประชาราษฎร์ 2 แขวงบางซื่อ เขตบางซื่อ กรุงเทพมหานคร 10800";
const PAYER_TAX_ID = "0105568147638";

export interface WhtCertificatePdfItem {
  id: string;
  docNo: string;
  formType: AccWhtFormType;
  payDate: Date;
  payeeName: string;
  payeeTaxId: string | null;
  payeeAddress: string | null;
  payeeBranchTag: string | null;
  incomeType: string;
  base: number;
  wht: number;
  signerName?: string | null;
  signatureImage?: string | null;
}

export interface WhtCertificatesPdfOptions {
  companyName: string | null;
  formType: AccWhtFormType;
  periodLabel: string;
}

const styles = StyleSheet.create({
  page: {
    fontFamily: "NotoSansThai",
    fontSize: 7.1,
    lineHeight: 1.3,
    padding: 20,
    color: "#000",
  },
  copies: { marginBottom: 4, fontWeight: "bold" },
  form: { borderWidth: 1.3, borderColor: "#000", flexGrow: 1 },
  header: { minHeight: 56, borderBottomWidth: 0.7, borderColor: "#000", flexDirection: "row", alignItems: "center" },
  headerSide: { width: "25%", paddingHorizontal: 6 },
  headerCenter: { width: "50%", textAlign: "center", justifyContent: "center" },
  title: { fontSize: 14, lineHeight: 1.15, fontWeight: "bold" },
  subtitle: { marginTop: 3, fontSize: 9, lineHeight: 1.15, fontWeight: "bold" },
  party: { minHeight: 60, borderBottomWidth: 0.7, borderColor: "#000", paddingHorizontal: 5, paddingVertical: 4 },
  partyTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  partyTitle: { fontSize: 8.5, fontWeight: "bold" },
  hint: { fontSize: 5.5, marginLeft: 27 },
  taxId: { fontFamily: "NotoSansThai", fontSize: 7.3 },
  options: { minHeight: 45, borderBottomWidth: 0.7, borderColor: "#000", padding: 5, flexDirection: "row" },
  optionLeft: { width: "25%" },
  optionRight: { width: "75%", flexDirection: "row", flexWrap: "wrap", alignContent: "center" },
  option: { width: "25%", flexDirection: "row", alignItems: "center", marginVertical: 2 },
  checkbox: { width: 11, height: 11, borderWidth: 0.7, borderColor: "#000", textAlign: "center", fontSize: 8, marginRight: 3 },
  table: { flexGrow: 1 },
  tableRow: { flexDirection: "row", borderBottomWidth: 0.45, borderColor: "#777", minHeight: 21 },
  tableHeader: { flexDirection: "row", borderBottomWidth: 0.7, borderColor: "#000", minHeight: 32, fontWeight: "bold" },
  income: { width: "52%", borderRightWidth: 0.7, borderColor: "#000", padding: 4, justifyContent: "center" },
  date: { width: "15%", borderRightWidth: 0.7, borderColor: "#000", padding: 3, justifyContent: "center", textAlign: "center" },
  amount: { width: "17%", borderRightWidth: 0.7, borderColor: "#000", padding: 3, justifyContent: "center", textAlign: "right" },
  tax: { width: "16%", padding: 3, justifyContent: "center", textAlign: "right" },
  dividend: { minHeight: 98 },
  total: { flexDirection: "row", minHeight: 25, borderBottomWidth: 0.7, borderColor: "#000", fontWeight: "bold" },
  totalLabel: { width: "67%", borderRightWidth: 0.7, borderColor: "#000", padding: 5, textAlign: "right" },
  textLine: { minHeight: 24, borderBottomWidth: 0.7, borderColor: "#000", padding: 5 },
  payerLine: { minHeight: 27, borderBottomWidth: 0.7, borderColor: "#000", padding: 5, flexDirection: "row", alignItems: "center" },
  signatureRow: { minHeight: 92, flexDirection: "row" },
  warning: { width: "29%", borderRightWidth: 0.7, borderColor: "#000", padding: 7, textAlign: "center" },
  signature: { width: "71%", padding: 6, textAlign: "center", alignItems: "center" },
  signatureImage: { width: 120, height: 34, objectFit: "contain", marginTop: 2 },
  signatureSpace: { width: 120, height: 34, marginTop: 2 },
  note: { marginTop: 4, fontSize: 5.5, flexDirection: "row" },
});

const FORM_OPTIONS = [
  ["1", "ภ.ง.ด.1ก"], ["2", "ภ.ง.ด.1ก พิเศษ"], ["3", "ภ.ง.ด.2"], ["4", "ภ.ง.ด.3"],
  ["5", "ภ.ง.ด.2ก"], ["6", "ภ.ง.ด.3ก"], ["7", "ภ.ง.ด.53"],
] as const;

const DIVIDEND_ROWS = [
  "(1.1) อัตราร้อยละ 30 ของกำไรสุทธิ",
  "(1.2) อัตราร้อยละ 25 ของกำไรสุทธิ",
  "(1.3) อัตราร้อยละ 20 ของกำไรสุทธิ",
  "(1.4) อัตราอื่น ๆ (ระบุ) ............ ของกำไรสุทธิ",
  "(2.1) กำไรสุทธิของกิจการที่ได้รับยกเว้นภาษีเงินได้นิติบุคคล",
  "(2.2) เงินปันผลหรือส่วนแบ่งกำไรที่ได้รับยกเว้นไม่ต้องนำมารวมคำนวณ",
  "(2.3) กำไรสุทธิที่ได้หักผลขาดทุนสุทธิยกมาไม่เกิน 5 ปี",
  "(2.4) กำไรที่รับรู้ทางบัญชีโดยวิธีส่วนได้เสีย (equity method)",
  "(2.5) อื่น ๆ (ระบุ) ........................................................",
];

function incomeRow(incomeType: string): "2" | "4a" | "4b" | "6" {
  if (incomeType.includes("40(2)")) return "2";
  if (incomeType.includes("40(4)(ก)")) return "4a";
  if (incomeType.includes("40(4)(ข)")) return "4b";
  return "6";
}

function TaxId({ value }: { value: string }) {
  const digits = value.replace(/\D/g, "").padEnd(13, " ").slice(0, 13).split("").join(" ");
  return <Text style={styles.taxId}>เลขประจำตัวผู้เสียภาษีอากร (13 หลัก)*  | {digits} |</Text>;
}

function Party({ title, name, address, taxId }: { title: string; name: string; address: string; taxId: string }) {
  return (
    <View style={styles.party}>
      <View style={styles.partyTop}><Text style={styles.partyTitle}>{title} :-</Text><TaxId value={taxId} /></View>
      <Text><Text style={{ fontWeight: "bold" }}>ชื่อ</Text>  {name}</Text>
      <Text style={styles.hint}>(ให้ระบุว่าเป็น บุคคล นิติบุคคล บริษัท สมาคม หรือคณะบุคคล)</Text>
      <Text><Text style={{ fontWeight: "bold" }}>ที่อยู่</Text>  {address || "-"}</Text>
      <Text style={styles.hint}>(ให้ระบุ ชื่ออาคาร/หมู่บ้าน ห้องเลขที่ ชั้นที่ เลขที่ ตรอก/ซอย หมู่ที่ ถนน ตำบล/แขวง อำเภอ/เขต จังหวัด)</Text>
    </View>
  );
}

function IncomeLine({ label, value, tall = false }: { label: string; value?: { date: string; base: string; wht: string }; tall?: boolean }) {
  return (
    <View style={{ ...styles.tableRow, minHeight: tall ? 34 : 21 }}>
      <View style={styles.income}><Text>{label}</Text></View>
      <View style={styles.date}><Text>{value?.date || ""}</Text></View>
      <View style={styles.amount}><Text>{value?.base || ""}</Text></View>
      <View style={styles.tax}><Text>{value?.wht || ""}</Text></View>
    </View>
  );
}

function CertificatePage({ item, companyName }: { item: WhtCertificatePdfItem; companyName: string | null }) {
  const selectedIncomeRow = incomeRow(item.incomeType);
  const values = {
    date: formatAccountingDate(item.payDate),
    base: fmtSatang(item.base, { zeroDash: false }),
    wht: fmtSatang(item.wht, { zeroDash: false }),
  };
  return (
    <Page size="A4" style={styles.page}>
      <View style={styles.copies}>
        <Text>ฉบับที่ 1  (สำหรับผู้ถูกหักภาษี ณ ที่จ่าย ใช้แนบพร้อมกับแบบแสดงรายการภาษี)</Text>
        <Text>ฉบับที่ 2  (สำหรับผู้ถูกหักภาษี ณ ที่จ่าย เก็บไว้เป็นหลักฐาน)</Text>
      </View>
      <View style={styles.form}>
        <View style={styles.header}>
          <View style={styles.headerSide} />
          <View style={styles.headerCenter}>
            <Text style={styles.title}>หนังสือรับรองการหักภาษี ณ ที่จ่าย</Text>
            <Text style={styles.subtitle}>ตามมาตรา 50 ทวิ แห่งประมวลรัษฎากร</Text>
          </View>
          <View style={styles.headerSide}><Text>เล่มที่ ................................</Text><Text>เลขที่ {item.docNo}</Text></View>
        </View>

        <Party title="ผู้มีหน้าที่หักภาษี ณ ที่จ่าย" name={companyName || "(ยังไม่ได้ตั้งชื่อบริษัท)"} address={PAYER_ADDRESS} taxId={PAYER_TAX_ID} />
        <Party title="ผู้ถูกหักภาษี ณ ที่จ่าย" name={formatWhtPayeeDisplayName(item.formType, item.payeeName, item.payeeBranchTag)} address={item.payeeAddress || "-"} taxId={item.payeeTaxId || ""} />

        <View style={styles.options}>
          <View style={styles.optionLeft}><Text><Text style={{ fontWeight: "bold" }}>ลำดับที่</Text> ........................</Text><Text style={{ fontSize: 5.5 }}>(ให้อ้างอิงหรือสอบยันกันได้ระหว่างหนังสือรับรองฯ กับแบบยื่นรายการ)</Text></View>
          <View style={styles.optionRight}>
            {FORM_OPTIONS.map(([no, label]) => {
              const checked = (item.formType === "PND3" && no === "4") || (item.formType === "PND53" && no === "7");
              return <View key={no} style={styles.option}><Text style={styles.checkbox}>{checked ? "X" : ""}</Text><Text>({no}) {label}</Text></View>;
            })}
          </View>
        </View>

        <View style={styles.table}>
          <View style={styles.tableHeader}>
            <View style={styles.income}><Text style={{ textAlign: "center" }}>ประเภทเงินได้พึงประเมินที่จ่าย</Text></View>
            <View style={styles.date}><Text>วัน เดือน{`\n`}หรือปีภาษี ที่จ่าย</Text></View>
            <View style={styles.amount}><Text style={{ textAlign: "center" }}>จำนวนเงินที่จ่าย</Text></View>
            <View style={styles.tax}><Text style={{ textAlign: "center" }}>ภาษีที่หัก{`\n`}และนำส่งไว้</Text></View>
          </View>
          <IncomeLine label="1. เงินเดือน ค่าจ้าง เบี้ยเลี้ยง โบนัส ฯลฯ ตามมาตรา 40 (1)" />
          <IncomeLine label="2. ค่าธรรมเนียม ค่านายหน้า ฯลฯ ตามมาตรา 40 (2)" value={selectedIncomeRow === "2" ? values : undefined} />
          <IncomeLine label="3. ค่าแห่งลิขสิทธิ์ ฯลฯ ตามมาตรา 40 (3)" />
          <IncomeLine label="4. (ก) ดอกเบี้ย ฯลฯ ตามมาตรา 40 (4)(ก)" value={selectedIncomeRow === "4a" ? values : undefined} />
          <IncomeLine label="    (ข) เงินปันผล เงินส่วนแบ่งกำไร ฯลฯ ตามมาตรา 40 (4)(ข)" value={selectedIncomeRow === "4b" ? values : undefined} />
          <View style={{ ...styles.tableRow, ...styles.dividend }}>
            <View style={styles.income}><Text>(1) กรณีผู้ได้รับเงินปันผลได้รับเครดิตภาษี โดยจ่ายจากกำไรสุทธิของกิจการ ดังนี้{`\n`}{DIVIDEND_ROWS.join("\n")}</Text></View>
            <View style={styles.date} /><View style={styles.amount} /><View style={styles.tax} />
          </View>
          <IncomeLine tall label="5. การจ่ายเงินได้ที่ต้องหักภาษี ณ ที่จ่ายตามคำสั่งกรมสรรพากรที่ออกตามมาตรา 3 เตรส เช่น รางวัล ส่วนลด ค่าจ้างทำของ ค่าโฆษณา ค่าเช่า ค่าขนส่ง ค่าบริการ ค่าเบี้ยประกันวินาศภัย ฯลฯ" />
          <IncomeLine label={`6. อื่น ๆ (ระบุ) ${selectedIncomeRow === "6" ? formatWhtOtherIncomeType(item.incomeType) : "................................................"}`} value={selectedIncomeRow === "6" ? values : undefined} />
        </View>

        <View style={styles.total}>
          <View style={styles.totalLabel}><Text>รวมเงินที่จ่ายและภาษีที่หักนำส่ง</Text></View>
          <View style={styles.amount}><Text>{values.base}</Text></View><View style={styles.tax}><Text>{values.wht}</Text></View>
        </View>
        <View style={styles.textLine}><Text><Text style={{ fontWeight: "bold" }}>รวมเงินภาษีที่หักนำส่ง (ตัวอักษร)</Text>  ({bahtTextFromSatang(item.wht)})</Text></View>
        <View style={styles.textLine}><Text><Text style={{ fontWeight: "bold" }}>เงินที่จ่ายเข้า</Text> กบข./กสจ./กองทุนสงเคราะห์ครูโรงเรียนเอกชน................บาท  กองทุนประกันสังคม................บาท  กองทุนสำรองเลี้ยงชีพ................บาท</Text></View>
        <View style={styles.payerLine}><Text style={{ fontWeight: "bold", marginRight: 8 }}>ผู้จ่ายเงิน</Text><Text style={styles.checkbox}>X</Text><Text>(1) หัก ณ ที่จ่าย     □ (2) ออกให้ตลอดไป     □ (3) ออกให้ครั้งเดียว     □ (4) อื่น ๆ (ระบุ) ....................</Text></View>
        <View style={styles.signatureRow}>
          <View style={styles.warning}><Text><Text style={{ fontWeight: "bold", fontSize: 8.5 }}>คำเตือน</Text>  ผู้มีหน้าที่ออกหนังสือรับรองการหักภาษี ณ ที่จ่าย ฝ่าฝืนไม่ปฏิบัติตามมาตรา 50 ทวิ แห่งประมวลรัษฎากร ต้องรับโทษทางอาญาตามมาตรา 35 แห่งประมวลรัษฎากร</Text></View>
          <View style={styles.signature}>
            <Text>ขอรับรองว่าข้อความและตัวเลขดังกล่าวข้างต้นถูกต้องตรงกับความจริงทุกประการ</Text>
            {item.signatureImage ? <Image src={item.signatureImage} style={styles.signatureImage} /> : <View style={styles.signatureSpace} />}
            <Text>ลงชื่อ {item.signerName ? `(${item.signerName})` : "........................................................"} ผู้จ่ายเงิน</Text>
            <Text style={{ marginTop: 5 }}>วันที่ออกหนังสือรับรองฯ  {values.date}</Text>
          </View>
        </View>
      </View>
      <View style={styles.note}><Text style={{ fontWeight: "bold" }}>หมายเหตุ  </Text><Text>เลขประจำตัวผู้เสียภาษีอากร (13 หลัก)* หมายถึง 1. กรณีบุคคลธรรมดาไทย ให้ใช้เลขประจำตัวประชาชนของกรมการปกครอง  2. กรณีนิติบุคคล ให้ใช้เลขทะเบียนนิติบุคคลของกรมพัฒนาธุรกิจการค้า  3. กรณีอื่น ๆ ให้ใช้เลขประจำตัวผู้เสียภาษีอากรของกรมสรรพากร</Text></View>
    </Page>
  );
}

function WhtCertificatesDocument({ items, options }: { items: WhtCertificatePdfItem[]; options: WhtCertificatesPdfOptions }) {
  return (
    <Document title={`หนังสือรับรอง 50 ทวิ ${WHT_FORM_SHORT[options.formType]} ${options.periodLabel}`}>
      {items.map((item) => <CertificatePage key={item.id} item={item} companyName={options.companyName} />)}
    </Document>
  );
}

export async function renderWhtCertificatesPdf(items: WhtCertificatePdfItem[], options: WhtCertificatesPdfOptions): Promise<Buffer> {
  if (items.length === 0) throw new Error("ไม่มีหนังสือรับรองในงวดที่เลือก");
  ensureFontsRegistered();
  return renderToBuffer(<WhtCertificatesDocument items={items} options={options} />);
}

export function whtCertificatesPdfFilename(formType: AccWhtFormType, periodKey: string) {
  return `${formType.toLowerCase()}-wht-certificates-all-${periodKey}.pdf`;
}
