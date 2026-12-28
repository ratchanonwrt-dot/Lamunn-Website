-- CreateEnum
CREATE TYPE "acc_payable_source" AS ENUM ('LINE', 'EMAIL', 'UPLOAD', 'MANUAL');

-- CreateEnum
CREATE TYPE "acc_payable_inbox_status" AS ENUM ('QUEUED', 'PROCESSING', 'DONE', 'IGNORED', 'FAILED');

-- CreateEnum
CREATE TYPE "acc_payable_status" AS ENUM ('PENDING', 'DUPLICATE', 'APPROVED', 'IN_ROUND', 'SENT', 'PAID', 'UNMATCHED', 'REJECTED');

-- CreateEnum
CREATE TYPE "acc_payout_round_status" AS ENUM ('OPEN', 'SUBMITTED');

-- CreateEnum
CREATE TYPE "acc_payable_duty_type" AS ENUM ('APPROVER', 'PAYER', 'RECONCILER');

-- CreateEnum
CREATE TYPE "acc_line_notice_status" AS ENUM ('NONE', 'SENT', 'FAILED');

-- CreateTable
CREATE TABLE "acc_payable_inbox" (
    "id" TEXT NOT NULL,
    "source" "acc_payable_source" NOT NULL,
    "sourceRef" TEXT NOT NULL,
    "sender" TEXT,
    "subject" TEXT,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "status" "acc_payable_inbox_status" NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lockedAt" TIMESTAMP(3),
    "errorMessage" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "acc_payable_inbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "acc_payables" (
    "id" TEXT NOT NULL,
    "source" "acc_payable_source" NOT NULL,
    "inboxId" TEXT,
    "payeeName" TEXT NOT NULL,
    "payeeKey" TEXT NOT NULL,
    "dedupeKey" TEXT,
    "duplicateOfId" TEXT,
    "amount" DECIMAL(15,2) NOT NULL,
    "whtAmount" DECIMAL(15,2) NOT NULL DEFAULT 0,
    "invoiceNo" TEXT,
    "invoiceDate" DATE,
    "dueDate" DATE,
    "payeeTaxId" TEXT,
    "payeeAddress" TEXT,
    "bankName" TEXT,
    "bankAccountNo" TEXT,
    "purpose" TEXT NOT NULL,
    "category" TEXT,
    "isAdvance" BOOLEAN NOT NULL DEFAULT false,
    "warnings" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "acc_payable_status" NOT NULL DEFAULT 'PENDING',
    "statusNote" TEXT,
    "rentBranchId" TEXT,
    "rentMonth" TEXT,
    "rentExpected" DECIMAL(15,2),
    "rentNote" TEXT,
    "approvedById" TEXT,
    "approvedByName" TEXT,
    "approvedAt" TIMESTAMP(3),
    "roundId" TEXT,
    "tickedAt" TIMESTAMP(3),
    "tickedBy" TEXT,
    "statementLineId" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "acc_payables_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "acc_payout_rounds" (
    "id" TEXT NOT NULL,
    "plannedDate" DATE NOT NULL,
    "status" "acc_payout_round_status" NOT NULL DEFAULT 'OPEN',
    "createdBy" TEXT,
    "submittedById" TEXT,
    "submittedBy" TEXT,
    "submittedAt" TIMESTAMP(3),
    "lineStatus" "acc_line_notice_status" NOT NULL DEFAULT 'NONE',
    "lineError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "acc_payout_rounds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "acc_payout_statements" (
    "id" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "fileHash" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "status" "acc_payable_inbox_status" NOT NULL DEFAULT 'QUEUED',
    "lockedAt" TIMESTAMP(3),
    "errorMessage" TEXT,
    "periodFrom" DATE,
    "periodTo" DATE,
    "warnings" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "lineStatus" "acc_line_notice_status" NOT NULL DEFAULT 'NONE',
    "lineError" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "acc_payout_statements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "acc_payout_statement_lines" (
    "id" TEXT NOT NULL,
    "statementId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "txnDate" DATE NOT NULL,
    "amount" DECIMAL(15,2) NOT NULL,
    "balanceAfter" DECIMAL(15,2),
    "description" TEXT NOT NULL,
    "counterparty" TEXT,
    "accountHint" TEXT,
    "isRepeat" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "acc_payout_statement_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "acc_payable_items" (
    "id" TEXT NOT NULL,
    "payableId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "amount" DECIMAL(15,2) NOT NULL,

    CONSTRAINT "acc_payable_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "acc_payable_vendors" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "companyName" TEXT NOT NULL,
    "companyKey" TEXT NOT NULL,
    "address" TEXT NOT NULL DEFAULT '',
    "addressKey" TEXT NOT NULL DEFAULT '',
    "bankName" TEXT,
    "bankAccountNo" TEXT,
    "category" TEXT,
    "purpose" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "acc_payable_vendors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "acc_payable_duties" (
    "id" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "duty" "acc_payable_duty_type" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "acc_payable_duties_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "acc_payable_inbox_sourceRef_key" ON "acc_payable_inbox"("sourceRef");

-- CreateIndex
CREATE INDEX "acc_payable_inbox_status_createdAt_idx" ON "acc_payable_inbox"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "acc_payables_dedupeKey_key" ON "acc_payables"("dedupeKey");

-- CreateIndex
CREATE INDEX "acc_payables_status_createdAt_idx" ON "acc_payables"("status", "createdAt");

-- CreateIndex
CREATE INDEX "acc_payables_payeeKey_idx" ON "acc_payables"("payeeKey");

-- CreateIndex
CREATE INDEX "acc_payables_roundId_idx" ON "acc_payables"("roundId");

-- CreateIndex
CREATE INDEX "acc_payables_statementLineId_idx" ON "acc_payables"("statementLineId");

-- CreateIndex
CREATE INDEX "acc_payout_rounds_status_plannedDate_idx" ON "acc_payout_rounds"("status", "plannedDate");

-- CreateIndex
CREATE UNIQUE INDEX "acc_payout_statements_fileHash_key" ON "acc_payout_statements"("fileHash");

-- CreateIndex
CREATE INDEX "acc_payout_statements_createdAt_idx" ON "acc_payout_statements"("createdAt");

-- CreateIndex
CREATE INDEX "acc_payout_statement_lines_txnDate_amount_idx" ON "acc_payout_statement_lines"("txnDate", "amount");

-- CreateIndex
CREATE UNIQUE INDEX "acc_payout_statement_lines_statementId_seq_key" ON "acc_payout_statement_lines"("statementId", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "acc_payable_items_payableId_seq_key" ON "acc_payable_items"("payableId", "seq");

-- CreateIndex
CREATE INDEX "acc_payable_vendors_nameKey_idx" ON "acc_payable_vendors"("nameKey");

-- CreateIndex
CREATE UNIQUE INDEX "acc_payable_vendors_companyKey_addressKey_key" ON "acc_payable_vendors"("companyKey", "addressKey");

-- CreateIndex
CREATE UNIQUE INDEX "acc_payable_duties_staffId_duty_key" ON "acc_payable_duties"("staffId", "duty");

-- AddForeignKey
ALTER TABLE "acc_payables" ADD CONSTRAINT "acc_payables_inboxId_fkey" FOREIGN KEY ("inboxId") REFERENCES "acc_payable_inbox"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "acc_payables" ADD CONSTRAINT "acc_payables_roundId_fkey" FOREIGN KEY ("roundId") REFERENCES "acc_payout_rounds"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "acc_payables" ADD CONSTRAINT "acc_payables_statementLineId_fkey" FOREIGN KEY ("statementLineId") REFERENCES "acc_payout_statement_lines"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "acc_payout_statement_lines" ADD CONSTRAINT "acc_payout_statement_lines_statementId_fkey" FOREIGN KEY ("statementId") REFERENCES "acc_payout_statements"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- AddForeignKey
ALTER TABLE "acc_payable_items" ADD CONSTRAINT "acc_payable_items_payableId_fkey" FOREIGN KEY ("payableId") REFERENCES "acc_payables"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "acc_payable_file_parts" (
    "ref" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "acc_payable_file_parts_pkey" PRIMARY KEY ("ref","position")
);

-- CreateIndex
CREATE INDEX "acc_payable_file_parts_createdAt_idx" ON "acc_payable_file_parts"("createdAt");
