import { toBaht } from "./money";

export type ReceiptCertificatePostingAccount = {
  id: string;
  code: string;
  nameTh: string;
  type?: "ASSET" | "LIABILITY" | "EQUITY" | "REVENUE" | "EXPENSE" | null;
};

export type ReceiptCertificatePostingSource = {
  id: string;
  docNo: string;
  periodEnd: Date | null;
  lines: Array<{ detail: string; amountSatang: number; note: string | null }>;
};

export function findKasikornAccount(accounts: ReceiptCertificatePostingAccount[]) {
  return accounts.find((account) => account.code === "11122.01")
    ?? accounts.find((account) => account.type === "ASSET" && /กสิกร|kasikorn/i.test(`${account.code} ${account.nameTh}`))
    ?? null;
}

export function buildReceiptCertificatePostingInitial(
  certificate: ReceiptCertificatePostingSource,
  accounts: ReceiptCertificatePostingAccount[],
) {
  if (!certificate.periodEnd) return null;
  const expenseLines = certificate.lines.filter((line) => line.amountSatang > 0);
  const totalSatang = expenseLines.reduce((sum, line) => sum + line.amountSatang, 0);
  if (totalSatang <= 0) return null;
  const bankAccount = findKasikornAccount(accounts);

  return {
    date: certificate.periodEnd.toISOString().slice(0, 10),
    journalType: "PAYMENT",
    sourceType: "RECEIPT_CERTIFICATE",
    description: `บันทึกค่าใช้จ่ายตามใบรับรองแทนใบเสร็จรับเงิน ${certificate.docNo}`,
    lines: [
      ...expenseLines.map((line) => ({
        accountId: "",
        debit: toBaht(line.amountSatang).toFixed(2),
        credit: "",
        branchId: "",
        partnerId: "",
        memo: [line.detail, line.note].filter(Boolean).join(" · "),
        docNo: certificate.docNo,
        taxInvoiceDate: "",
      })),
      {
        accountId: bankAccount?.id ?? "",
        debit: "",
        credit: toBaht(totalSatang).toFixed(2),
        branchId: "",
        partnerId: "",
        memo: `จ่ายตามใบรับรอง ${certificate.docNo}`,
        docNo: certificate.docNo,
        taxInvoiceDate: "",
      },
    ],
  };
}
