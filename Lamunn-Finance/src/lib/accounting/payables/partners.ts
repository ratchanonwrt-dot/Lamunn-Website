import { prisma, type Prisma } from "@lamunn/db-finance";
import { accountDigits, normalizeAddress, normalizePayee, pickVendor, similarity } from "./logic";

type Db = Prisma.TransactionClient;

/** ชื่อแปลงเป็นกุญแจตอนอ่าน ไม่เก็บลงตาราง เพราะคู่ค้าถูกแก้ได้จากหลายหน้า (ฟอร์ม นำเข้า Excel) กุญแจที่เก็บไว้จะค้างเก่า */
export async function loadPartners(db: Db = prisma) {
  const rows = await db.accPartner.findMany({
    where: { isActive: true },
    orderBy: { name: "asc" },
    select: { id: true, name: true, type: true, taxId: true, branchTag: true, address: true, nickname: true, bankName: true, bankAccountNo: true, payCategory: true, payPurpose: true, storeIds: true },
  });
  return rows.map((row) => ({
    ...row,
    companyKey: normalizePayee(row.name),
    nameKey: row.nickname ? normalizePayee(row.nickname) : null,
    addressKey: normalizeAddress(row.address),
  }));
}
export type Partner = Awaited<ReturnType<typeof loadPartners>>[number];

/** ทุกแถวของคู่ค้ารายเดียวกัน (ห้างเดียวมีหลายแถวตามสาขาภาษี)
 * ชื่อมาก่อน เลขผู้เสียภาษีใช้เมื่อชื่อในบิลสะกดไม่เหมือนในทะเบียน */
export function partnersOf(all: Partner[], payeeKey: string, taxId: string | null | undefined): Partner[] {
  const digits = accountDigits(taxId);
  const byName = all.filter((p) => p.companyKey === payeeKey || p.nameKey === payeeKey);
  const rows = byName.length || digits.length !== 13 ? byName : all.filter((p) => accountDigits(p.taxId) === digits);
  // บริษัทเดียวกันอาจเป็นลูกหนี้ด้วย บิลที่เราต้องจ่ายให้ยึดแถวเจ้าหนี้
  const creditors = rows.filter((p) => p.type === "CREDITOR");
  return creditors.length ? creditors : rows;
}

/** แถวที่ใช้กับบิลใบนี้ได้โดยไม่ต้องเดา: ที่อยู่ตรง หรือทั้งบริษัทมีแถวเดียว */
export const partnerFor = (rows: Partner[], address: string | null | undefined): Partner | null => pickVendor(rows, address) ?? (rows.length === 1 ? rows[0] : null);

export interface MallStore {
  id: string;
  creditTermConfig: { mallLegalName: string | null } | null;
}

/** เชื่อมสาขาเครดิตเทอมกับคู่ค้าจาก "ชื่อนิติบุคคลของห้าง" ในหน้าตั้งค่าวางบิล เช่น "บริษัท เดอะมอลล์ กรุ๊ป สาขาที่ 00004"
 * คำนวณสดทุกครั้ง แก้ที่หน้าวางบิลแล้วตรงกันเอง คืนค่าเป็น partnerId → storeId[] */
export function linkMallStores(partners: Partner[], stores: MallStore[]): Map<string, string[]> {
  const links = new Map<string, string[]>();
  for (const store of stores) {
    const legal = store.creditTermConfig?.mallLegalName?.trim();
    const tag = legal?.match(/\d{5}/)?.[0] ?? (legal?.includes("สำนักงานใหญ่") ? "สำนักงานใหญ่" : null);
    if (!legal || !tag) continue;
    const key = normalizePayee(legal.replace(/(สาขาที่|สาขา)?\s*\d{5}/, " "));
    const hits = partners
      .filter((p) => p.type === "CREDITOR" && p.branchTag?.trim() === tag)
      // สองหน้าสะกดวรรณยุกต์ไม่เหมือนกัน (ซิตี/ซิตี้) แต่เลขสาขาต้องตรงเป๊ะ
      .map((p) => ({ p, score: similarity(p.companyKey, key) }))
      .filter((h) => h.score >= 0.8)
      .sort((a, b) => b.score - a.score);
    if (hits[0]) links.set(hits[0].p.id, [...(links.get(hits[0].p.id) ?? []), store.id]);
  }
  return links;
}
