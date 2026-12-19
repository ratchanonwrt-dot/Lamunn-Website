-- เปลี่ยนบัญชีเงินประกันสังคมเดิมให้เป็นรหัสละเอียด โดยคงรายการลงบัญชีย้อนหลังทั้งหมดไว้
DO $$
DECLARE
  old_account_id TEXT;
  target_account_id TEXT;
BEGIN
  SELECT "id" INTO old_account_id
  FROM "acc_accounts"
  WHERE "code" = '21952';

  SELECT "id" INTO target_account_id
  FROM "acc_accounts"
  WHERE "code" = '21952.01';

  IF old_account_id IS NOT NULL AND target_account_id IS NULL THEN
    -- กรณีปกติ: เปลี่ยนรหัสบัญชีเดิมในที่เดิม ทำให้บรรทัดบัญชีย้อนหลังชี้บัญชีใหม่ทันที
    UPDATE "acc_accounts"
    SET
      "code" = '21952.01',
      "nameTh" = 'เงินประกันสังคมรอนำส่ง',
      "type" = 'LIABILITY',
      "parentCode" = '2100',
      "isPostable" = TRUE,
      "isActive" = TRUE,
      "updatedAt" = CURRENT_TIMESTAMP
    WHERE "id" = old_account_id;
  ELSIF old_account_id IS NOT NULL AND target_account_id IS NOT NULL THEN
    -- ถ้ามีบัญชีปลายทางอยู่แล้ว ให้รวมการอ้างอิงทั้งหมดก่อนลบบัญชีเก่า
    UPDATE "acc_journal_lines" SET "accountId" = target_account_id WHERE "accountId" = old_account_id;
    UPDATE "acc_autokey_rules" SET "accountId" = target_account_id WHERE "accountId" = old_account_id;
    UPDATE "acc_fixed_assets" SET "assetAccountId" = target_account_id WHERE "assetAccountId" = old_account_id;
    UPDATE "acc_accounts" SET "parentCode" = '21952.01' WHERE "parentCode" = '21952';
    DELETE FROM "acc_accounts" WHERE "id" = old_account_id;
  ELSIF old_account_id IS NULL AND target_account_id IS NULL THEN
    -- รองรับฐานใหม่ที่ยังไม่มีทั้งสองรหัส
    INSERT INTO "acc_accounts" (
      "id", "code", "nameTh", "type", "parentCode", "isPostable", "isActive", "sortOrder", "createdAt", "updatedAt"
    ) VALUES (
      'acc-social-security-payable-21952-01', '21952.01', 'เงินประกันสังคมรอนำส่ง',
      'LIABILITY', '2100', TRUE, TRUE, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
    );
  END IF;

  -- บังคับชื่อและคุณสมบัติปลายทางให้ตรงกันทุกกรณี
  UPDATE "acc_accounts"
  SET
    "nameTh" = 'เงินประกันสังคมรอนำส่ง',
    "type" = 'LIABILITY',
    "parentCode" = '2100',
    "isPostable" = TRUE,
    "isActive" = TRUE,
    "updatedAt" = CURRENT_TIMESTAMP
  WHERE "code" = '21952.01';
END $$;
