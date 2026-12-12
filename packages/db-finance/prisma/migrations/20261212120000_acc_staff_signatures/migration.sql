CREATE TABLE "acc_staff_signatures" (
    "id" TEXT NOT NULL,
    "staffId" TEXT NOT NULL,
    "originalImageData" TEXT NOT NULL,
    "processedImageData" TEXT NOT NULL,
    "originalMimeType" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deactivatedAt" TIMESTAMP(3),

    CONSTRAINT "acc_staff_signatures_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "acc_staff_signatures_staffId_isActive_idx" ON "acc_staff_signatures"("staffId", "isActive");
CREATE INDEX "acc_staff_signatures_staffId_createdAt_idx" ON "acc_staff_signatures"("staffId", "createdAt");
