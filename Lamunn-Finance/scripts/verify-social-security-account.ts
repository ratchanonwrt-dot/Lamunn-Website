/** ตรวจว่าบัญชีเงินประกันสังคมใช้รหัสใหม่ และไม่มีรหัสเดิมหลงเหลือ
 * รันหลัง migration: npx tsx scripts/verify-social-security-account.ts
 */
import { prisma } from "@lamunn/db-finance";
import { DEFAULT_CHART, SYSTEM_ACCOUNTS } from "../src/lib/accounting/chartOfAccounts";

async function main() {
  const expected = {
    code: "21952.01",
    nameTh: "เงินประกันสังคมรอนำส่ง",
    type: "LIABILITY",
    parentCode: "2100",
  } as const;

  if (SYSTEM_ACCOUNTS.SOCIAL_SECURITY_PAYABLE !== expected.code) {
    throw new Error("SYSTEM_ACCOUNTS ยังไม่ใช้รหัส 21952.01");
  }
  const seeded = DEFAULT_CHART.find((account) => account.code === expected.code);
  if (!seeded || seeded.nameTh !== expected.nameTh || seeded.type !== expected.type || seeded.parentCode !== expected.parentCode) {
    throw new Error("ผังบัญชีมาตรฐานของเงินประกันสังคมไม่ถูกต้อง");
  }

  const [oldAccount, account] = await Promise.all([
    prisma.accAccount.findUnique({ where: { code: "21952" }, select: { id: true } }),
    prisma.accAccount.findUnique({
      where: { code: expected.code },
      select: { id: true, code: true, nameTh: true, type: true, parentCode: true, isPostable: true, isActive: true, _count: { select: { lines: true } } },
    }),
  ]);

  if (oldAccount) throw new Error("ยังพบบัญชีรหัสเดิม 21952");
  if (!account) throw new Error("ไม่พบบัญชี 21952.01");
  if (account.nameTh !== expected.nameTh || account.type !== expected.type || account.parentCode !== expected.parentCode) {
    throw new Error(`ข้อมูลบัญชี 21952.01 ไม่ถูกต้อง: ${JSON.stringify(account)}`);
  }
  if (!account.isPostable || !account.isActive) throw new Error("บัญชี 21952.01 ต้องเปิดใช้งานและลงรายการได้");

  console.log(`✅ บัญชี ${account.code} ${account.nameTh} ถูกต้อง · เชื่อมรายการบัญชี ${account._count.lines} บรรทัด`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
