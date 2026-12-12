import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { journalTaxInvoiceDate, JournalTaxInvoiceDateError, parseJournalTaxInvoiceDate } from "../src/lib/accounting/journalTaxInvoiceDate";

function main() {
  const debtDate = new Date(Date.UTC(2091, 1, 2));
  const invoiceDate = parseJournalTaxInvoiceDate("2091-01-31", debtDate);
  assert.equal(invoiceDate.toISOString().slice(0, 10), "2091-01-31");

  assert.equal(journalTaxInvoiceDate("2091-01-31", debtDate).toISOString().slice(0, 10), "2091-01-31");

  assert.throws(
    () => parseJournalTaxInvoiceDate("2091-02-31", debtDate),
    (error) => error instanceof JournalTaxInvoiceDateError,
  );
  assert.equal(journalTaxInvoiceDate("วันที่เดิมไม่ถูกต้อง", debtDate), debtDate);

  const formSource = readFileSync("src/components/accounting/JournalEntryForm.tsx", "utf8");
  const reportSource = readFileSync("src/lib/accounting/journalTaxLines.ts", "utf8");
  assert.match(formSource, /วันที่ตามใบกำกับภาษี/);
  assert.match(formSource, /taxInvoiceDate:[^\n]+taxInvoiceDate/);
  assert.match(reportSource, /date: invoiceDate/);

  console.log("PASS: วันที่ใบกำกับภาษีแยกจากวันที่ตั้งหนี้ ตรวจวันจริง และรองรับข้อมูลเดิม");
}

try {
  main();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
