-- ตั้งแต่เดือนธันวาคม 2569 แยกเลขหนังสือรับรอง 50 ทวิเป็นรายประเภทและรายเดือน
-- ใบที่ยกเลิกยังคงอยู่ในลำดับเดิม จึงไม่เกิดการนำเลขกลับมาใช้ซ้ำ

UPDATE "acc_wht_certificates"
SET "docNo" = 'WHT-MIG-' || "id"
WHERE "payDate" >= DATE '2026-12-01';

WITH ranked AS (
  SELECT
    "id",
    "formType",
    "payDate",
    ROW_NUMBER() OVER (
      PARTITION BY "formType", DATE_TRUNC('month', "payDate")
      ORDER BY "payDate", "createdAt", "id"
    ) AS sequence_no
  FROM "acc_wht_certificates"
  WHERE "payDate" >= DATE '2026-12-01'
)
UPDATE "acc_wht_certificates" AS certificate
SET "docNo" =
  'WHT' || CASE WHEN ranked."formType"::text = 'PND3' THEN '3' ELSE '53' END || '-' ||
  LPAD((((EXTRACT(YEAR FROM ranked."payDate")::integer + 543) % 100))::text, 2, '0') ||
  LPAD(EXTRACT(MONTH FROM ranked."payDate")::integer::text, 2, '0') || '-' ||
  LPAD(ranked.sequence_no::text, 4, '0')
FROM ranked
WHERE certificate."id" = ranked."id";
