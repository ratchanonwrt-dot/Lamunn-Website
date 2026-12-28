-- CreateTable
CREATE TABLE "acc_payable_pdf_passwords" (
    "password" TEXT NOT NULL,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "acc_payable_pdf_passwords_pkey" PRIMARY KEY ("password")
);
