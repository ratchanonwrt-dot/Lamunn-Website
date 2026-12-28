-- AlterEnum
ALTER TYPE "PermissionSection" ADD VALUE IF NOT EXISTS 'BRANCH_PROFIT';

-- CreateTable
CREATE TABLE "branch_overhead_items" (
    "id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "branch_overhead_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "branch_overhead_items_year_month_idx" ON "branch_overhead_items"("year", "month");
