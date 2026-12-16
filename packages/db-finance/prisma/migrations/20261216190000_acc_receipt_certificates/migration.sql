CREATE TABLE "acc_receipt_certificates" (
    "id" TEXT NOT NULL,
    "docNo" TEXT NOT NULL,
    "companyName" TEXT NOT NULL,
    "claimantName" TEXT NOT NULL,
    "claimantPosition" TEXT,
    "periodStart" DATE,
    "periodEnd" DATE,
    "approverName" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "acc_receipt_certificates_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "acc_receipt_certificate_lines" (
    "id" TEXT NOT NULL,
    "certificateId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL,
    "expenseDate" DATE,
    "detail" TEXT NOT NULL,
    "amountSatang" INTEGER NOT NULL,
    "note" TEXT,
    CONSTRAINT "acc_receipt_certificate_lines_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "acc_receipt_certificates_docNo_key" ON "acc_receipt_certificates"("docNo");
CREATE INDEX "acc_receipt_certificates_createdAt_idx" ON "acc_receipt_certificates"("createdAt");
CREATE INDEX "acc_receipt_certificate_lines_certificateId_sortOrder_idx" ON "acc_receipt_certificate_lines"("certificateId", "sortOrder");
ALTER TABLE "acc_receipt_certificate_lines" ADD CONSTRAINT "acc_receipt_certificate_lines_certificateId_fkey" FOREIGN KEY ("certificateId") REFERENCES "acc_receipt_certificates"("id") ON DELETE CASCADE ON UPDATE CASCADE;
