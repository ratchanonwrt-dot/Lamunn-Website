-- AlterTable
ALTER TABLE "acc_partners" ADD COLUMN     "bankAccountNo" TEXT,
ADD COLUMN     "bankName" TEXT,
ADD COLUMN     "nickname" TEXT,
ADD COLUMN     "payCategory" TEXT,
ADD COLUMN     "payPurpose" TEXT,
ADD COLUMN     "storeIds" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- ย้ายสมุดคู่ค้ารับโอนมารวมกับทะเบียนคู่ค้า จับคู่ด้วยชื่อ หรือเลขผู้เสียภาษีจากบิลของรายนั้น
CREATE TEMP TABLE "_vendor_match" ON COMMIT DROP AS
SELECT DISTINCT v."id" AS "vendorId", p."id" AS "partnerId"
FROM "acc_payable_vendors" v
JOIN "acc_partners" p ON p."isActive" AND (
  regexp_replace(p."name", '\s', '', 'g') = regexp_replace(v."companyName", '\s', '', 'g')
  OR p."taxId" IN (SELECT b."payeeTaxId" FROM "acc_payables" b WHERE b."payeeKey" = v."companyKey" AND length(b."payeeTaxId") = 13)
);

UPDATE "acc_partners" p
SET "nickname" = CASE WHEN v."name" <> v."companyName" THEN v."name" END,
    "bankName" = v."bankName",
    "bankAccountNo" = v."bankAccountNo",
    "payCategory" = v."category",
    "payPurpose" = v."purpose"
FROM "_vendor_match" m
JOIN "acc_payable_vendors" v ON v."id" = m."vendorId"
WHERE p."id" = m."partnerId";

INSERT INTO "acc_partners" ("id", "name", "type", "address", "nickname", "bankName", "bankAccountNo", "payCategory", "payPurpose", "updatedAt")
SELECT v."id", v."companyName", 'CREDITOR', NULLIF(v."address", ''), CASE WHEN v."name" <> v."companyName" THEN v."name" END, v."bankName", v."bankAccountNo", v."category", v."purpose", CURRENT_TIMESTAMP
FROM "acc_payable_vendors" v
WHERE NOT EXISTS (SELECT 1 FROM "_vendor_match" m WHERE m."vendorId" = v."id");

INSERT INTO "acc_partner_branches" ("id", "partnerId", "branchTag", "address", "isDefault", "updatedAt")
SELECT v."id", v."id", 'สำนักงานใหญ่', v."address", true, CURRENT_TIMESTAMP
FROM "acc_payable_vendors" v
WHERE v."address" <> '' AND NOT EXISTS (SELECT 1 FROM "_vendor_match" m WHERE m."vendorId" = v."id");
