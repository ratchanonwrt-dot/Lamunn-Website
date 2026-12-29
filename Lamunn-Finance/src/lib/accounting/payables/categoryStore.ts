import { randomUUID } from "node:crypto";
import { prisma, type Prisma } from "@lamunn/db-finance";
import { CATEGORY_GROUPS, type Category } from "./categories";
import { RENT_CATEGORY } from "./rentLogic";
import { PayableError } from "./service";

const normalize = (label: string) => label.normalize("NFC").replace(/\s/g, "").toLowerCase();

export interface CategoryInput {
  label: string;
  groupKey: string;
}

/** เพิ่ม/แก้ทีละคน ไม่งั้นสองคนเพิ่มชื่อเดียวกันพร้อมกันจะได้หมวดซ้ำ */
async function guarded<T>(input: CategoryInput, key: string | null, write: (tx: Prisma.TransactionClient, all: Category[]) => Promise<T>): Promise<T> {
  if (!CATEGORY_GROUPS.some((g) => g.key === input.groupKey)) throw new PayableError("กรุณาเลือกกลุ่ม");
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('acc_payable_categories'))`;
    const all = await tx.accPayableCategory.findMany();
    const same = all.find((c) => c.key !== key && normalize(c.label) === normalize(input.label));
    if (same) throw new PayableError(same.isActive ? "มีหมวดชื่อนี้อยู่แล้ว" : "เคยมีหมวดชื่อนี้และเลิกใช้ไปแล้ว กด \"นำกลับมาใช้\" ด้านล่าง");
    return write(tx, all);
  });
}

export const addCategory = (input: CategoryInput): Promise<string> =>
  guarded(input, null, async (tx) => {
    const { _max } = await tx.accPayableCategory.aggregate({ _max: { seq: true } });
    const { key } = await tx.accPayableCategory.create({ data: { ...input, key: `custom.${randomUUID().slice(0, 8)}`, seq: (_max.seq ?? 0) + 1 } });
    return key;
  });

export const editCategory = (key: string, input: CategoryInput): Promise<void> =>
  guarded(input, key, async (tx, all) => {
    const current = all.find((c) => c.key === key);
    if (!current) throw new PayableError("ไม่พบหมวดนี้ กรุณารีเฟรช");
    if (key === RENT_CATEGORY && input.groupKey !== current.groupKey) throw new PayableError("หมวดนี้ใช้ตรวจค่าเช่ากับ POS เปลี่ยนชื่อได้ แต่ย้ายกลุ่มไม่ได้");
    await tx.accPayableCategory.update({ where: { key }, data: input });
  });

/** ไม่เคยใช้ = ลบทิ้ง เคยใช้แล้ว = เลิกใช้ บิลเก่าและหน้าสรุปย้อนหลังต้องยังมีชื่อหมวด */
export async function removeCategory(key: string): Promise<"deleted" | "retired"> {
  if (key === RENT_CATEGORY) throw new PayableError("หมวดนี้ใช้ตรวจค่าเช่ากับ POS ลบไม่ได้");
  const [bills, items, partners] = await Promise.all([
    prisma.accPayable.count({ where: { category: key } }),
    prisma.accPayableItem.count({ where: { category: key } }),
    prisma.accPartner.count({ where: { payCategory: key } }),
  ]);
  const used = bills + items + partners > 0;
  const { count } = used ? await prisma.accPayableCategory.updateMany({ where: { key }, data: { isActive: false } }) : await prisma.accPayableCategory.deleteMany({ where: { key } });
  if (count === 0) throw new PayableError("ไม่พบหมวดนี้ กรุณารีเฟรช");
  return used ? "retired" : "deleted";
}

export async function restoreCategory(key: string): Promise<void> {
  const { count } = await prisma.accPayableCategory.updateMany({ where: { key }, data: { isActive: true } });
  if (count === 0) throw new PayableError("ไม่พบหมวดนี้ กรุณารีเฟรช");
}
