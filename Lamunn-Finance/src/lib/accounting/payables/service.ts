import { prisma, Prisma, type AccPayableSource } from "@lamunn/db-finance";
import { fmtSatang, toBaht, toSatang } from "../money";
import { extractBills, sniffMime, TEXT_MIME, type ExtractedBill } from "./claude";
import type { PayableActor } from "./access";
import type { Category } from "./categories";
import { checkRents } from "./rent";
import { isRentBill, isRentExtra, RENT_CATEGORY, type RentKind } from "./rentLogic";
import { unlockPdf } from "./pdfUnlock";
import { loadPartners, partnerFor, partnersOf, type Partner } from "./partners";
import { accountDigits, dedupeKeyOf, invoiceKeyOf, LOCKED_FILE, normalizePayee, pickVendor } from "./logic";

export { TEXT_MIME };
export type Tx = Prisma.TransactionClient;
/** รวมหมวดที่เลิกใช้แล้วด้วย (isActive: false) บิลเก่าจะได้ยังมีชื่อหมวด */
export const loadCategories = (db: Tx = prisma): Promise<Category[]> => db.accPayableCategory.findMany({ orderBy: { seq: "asc" }, select: { key: true, groupKey: true, label: true, isActive: true } });

async function assertCategories(keys: (string | null)[]): Promise<void> {
  const wanted = Array.from(new Set(keys.filter((key): key is string => Boolean(key))));
  if (wanted.length && (await prisma.accPayableCategory.count({ where: { key: { in: wanted } } })) !== wanted.length) throw new PayableError("ไม่พบหมวดที่เลือก กรุณาเลือกหมวดใหม่");
}

type Extractor = (data: Buffer, mimeType: string) => Promise<ExtractedBill[]>;

/** ข้อผิดพลาดที่ผู้ใช้แก้เองได้ — API ส่งข้อความนี้ถึงหน้าจอ ส่วน error อื่นถือเป็นบั๊ก */
export class PayableError extends Error {}

// Claude รับรูปได้ไม่เกิน 10 MB หลังแปลงเป็น base64 จึงเหลือราว 7 MB ส่วน PDF รับได้มากกว่ามาก
const MAX_BYTES = { pdf: 20 * 1024 * 1024, image: 7 * 1024 * 1024 };
const STALE_LOCK_MS = 3 * 60_000;
const MAX_ATTEMPTS = 3;

const day = (iso: string | null | undefined) => (iso ? new Date(`${iso}T00:00:00.000Z`) : null);

// ---------- รับไฟล์เข้า ----------

export async function storeInbox(input: {
  source: AccPayableSource;
  sourceRef: string;
  data: Buffer;
  /** ใส่เฉพาะข้อความที่พิมพ์มา ส่วนไฟล์ดูชนิดจากเนื้อไฟล์เอง */
  mimeType?: typeof TEXT_MIME;
  fileName: string;
  sender?: string | null;
  subject?: string | null;
  createdBy?: string | null;
}): Promise<{ id: string; isNew: boolean }> {
  const mimeType = input.mimeType ?? sniffMime(input.data);
  if (!mimeType || mimeType === "xlsx") throw new PayableError("รองรับเฉพาะไฟล์ PDF, JPG และ PNG");
  if (mimeType === "application/pdf" && input.data.length > MAX_BYTES.pdf) throw new PayableError("ไฟล์ใหญ่เกิน 20 MB");
  if (mimeType !== "application/pdf" && input.data.length > MAX_BYTES.image) throw new PayableError("รูปใหญ่เกิน 7 MB");
  // createMany + skipDuplicates: LINE/สคริปต์อีเมลส่งซ้ำพร้อมกันได้ ให้ฐานข้อมูลเป็นคนตัดสินว่าใครมาก่อน
  const created = await prisma.accPayableInbox.createMany({
    data: [{
      source: input.source,
      sourceRef: input.sourceRef,
      fileName: input.fileName.slice(0, 255),
      mimeType,
      data: input.data,
      sender: input.sender?.slice(0, 255),
      subject: input.subject?.slice(0, 500),
      createdBy: input.createdBy,
    }],
    skipDuplicates: true,
  });
  const row = await prisma.accPayableInbox.findUniqueOrThrow({ where: { sourceRef: input.sourceRef }, select: { id: true } });
  return { id: row.id, isNew: created.count === 1 };
}

/** รับไฟล์ทีละส่วน (Vercel ตัดคำขอที่เกิน 4.5 MB) คืนไฟล์เต็มเมื่อครบทุกส่วน ไม่งั้นคืน null
 * ผู้ส่งต้องส่งเรียงกันทีละส่วน ส่งส่วนเดิมซ้ำได้ */
export async function collectFile(ref: string, position: number, total: number, data: Buffer): Promise<Buffer | null> {
  if (total === 1) return data;
  await prisma.accPayableFilePart.createMany({ data: [{ ref, position, data }], skipDuplicates: true });
  if (position < total - 1) return null;
  const parts = await prisma.accPayableFilePart.findMany({ where: { ref }, orderBy: { position: "asc" }, select: { data: true } });
  if (parts.length !== total) throw new PayableError("ได้รับไฟล์ไม่ครบ กรุณาส่งใหม่");
  return Buffer.concat(parts.map((p) => p.data));
}

/** ลบชิ้นส่วนของไฟล์ที่เก็บเสร็จแล้ว และของไฟล์ที่ส่งค้างไว้เกินหนึ่งวัน */
export async function dropFileParts(ref: string): Promise<void> {
  await prisma.accPayableFilePart.deleteMany({ where: { OR: [{ ref }, { createdAt: { lt: new Date(Date.now() - 86_400_000) } }] } });
}

/** บิลจากอีเมลที่เก็บไฟล์ไม่ได้ ต้องขึ้นในหน้าจอ ไม่งั้นไม่มีใครรู้ว่ามีบิลนี้ — ไม่มีไฟล์ จึงไม่ให้ระบบลองอ่านซ้ำ */
export async function recordRejectedFile(input: { sourceRef: string; fileName: string; sender: string; subject: string; reason: string }): Promise<void> {
  await prisma.accPayableInbox.createMany({
    data: [{
      source: "EMAIL",
      sourceRef: input.sourceRef,
      fileName: input.fileName.slice(0, 255),
      mimeType: "",
      data: Buffer.alloc(0),
      sender: input.sender.slice(0, 255),
      subject: input.subject.slice(0, 500),
      status: "FAILED",
      attempts: MAX_ATTEMPTS,
      errorMessage: `${input.reason} ให้เปิดไฟล์จากอีเมลแล้วกด "พิมพ์เอง"`,
    }],
    skipDuplicates: true,
  });
}

export interface CreatedPayable {
  id: string;
  payeeName: string;
  amountSatang: number;
  purpose: string;
  duplicate: boolean;
}

/** บิลพิมพ์ได้ทั้งชื่อร้านและชื่อบริษัท จึงหาทั้งสองแบบ แล้วใช้กุญแจชื่อบริษัทเป็นตัวกลาง
 * ไม่งั้นบิลใบเดียวกันที่พิมพ์คนละชื่อจะหลุดการกันซ้ำ */
async function findVendors(tx: Tx, payeeName: string, taxId: string | null): Promise<{ vendors: Partner[]; payeeKey: string }> {
  const key = normalizePayee(payeeName);
  const vendors = partnersOf(await loadPartners(tx), key, taxId);
  return { vendors, payeeKey: sameValue(vendors, "companyKey") ?? key };
}

/** ค่าที่ทุกแถวของคู่ค้ารายนี้ตรงกัน ใช้เมื่อรู้ว่าเป็นรายไหนแต่ไม่รู้ว่าสาขาไหน */
function sameValue<K extends "companyKey" | "payCategory" | "bankAccountNo">(vendors: Partner[], field: K): Partner[K] | null {
  return vendors.length > 0 && vendors.every((v) => v[field] === vendors[0][field]) ? vendors[0][field] : null;
}

/** บัญชีปลายทางเปลี่ยนจากที่เคยใช้ = รูปแบบการหลอกโอนเงินที่พบบ่อยที่สุด ต้องเตือนก่อนอนุมัติ */
async function bankWarning(tx: Tx, vendors: Partner[], payeeKey: string, payeeTaxId: string | null, account: string | null): Promise<string | null> {
  const digits = accountDigits(account);
  if (digits.length < 8) return null;
  // เลขที่คนกรอกไว้ในสมุดคู่ค้าเชื่อถือได้กว่าเลขที่เคยเห็นในบิลเก่า
  const registered = vendors.map((v) => accountDigits(v.bankAccountNo)).filter((d) => d.length >= 8);
  if (registered.length > 0) return registered.includes(digits) ? null : "เลขบัญชีในบิลไม่ตรงกับที่ตั้งไว้ในสมุดคู่ค้า กรุณาโทรยืนยันกับคู่ค้าก่อนอนุมัติ";
  const previous = await tx.accPayable.findMany({
    where: { payeeKey, bankAccountNo: { not: null }, status: { in: ["APPROVED", "IN_ROUND", "SENT", "PAID"] } },
    select: { bankAccountNo: true },
    take: 50,
  });
  const known = previous.map((p) => accountDigits(p.bankAccountNo)).filter((d) => d.length >= 8);
  const taxId = accountDigits(payeeTaxId);
  if (taxId.length === 13) {
    // ทะเบียนคู่ค้าจดเลขบัญชีธนาคารไว้ในช่องหมายเหตุ
    const partners = await tx.accPartner.findMany({ where: { taxId, note: { not: null } }, select: { note: true } });
    for (const partner of partners) known.push(...(partner.note!.match(/\d[\d\s-]{8,}\d/g) ?? []).map(accountDigits).filter((d) => d.length >= 10));
  }
  if (known.length === 0 || known.includes(digits)) return null;
  return "เลขบัญชีปลายทางไม่ตรงกับที่เคยใช้กับรายนี้ กรุณาโทรยืนยันกับคู่ค้าก่อนอนุมัติ";
}

/** งานกันซ้ำทั้งหมดเข้าคิวเดียวกัน ไม่งั้นบิลเลขเดียวกันสองใบที่เข้าหรือถูกอนุมัติพร้อมกันจะมองไม่เห็นกัน */
const lockDedupe = (tx: Tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('acc_payable_dedupe'))`;

/** บิลอื่นของผู้รับรายเดียวกันที่เลขที่บิลตรงกัน ใบแรกสุด */
async function findSameInvoice(
  tx: Tx,
  bill: { id?: string; payeeKey: string; payeeTaxId: string | null; invoiceNo: string | null },
  status: Prisma.AccPayableWhereInput["status"]
) {
  const key = invoiceKeyOf(bill.invoiceNo);
  if (!key) return null;
  const rows = await tx.accPayable.findMany({
    where: {
      status,
      invoiceNo: { not: null },
      ...(bill.id && { id: { not: bill.id } }),
      OR: [{ payeeKey: bill.payeeKey }, ...(accountDigits(bill.payeeTaxId).length === 13 ? [{ payeeTaxId: bill.payeeTaxId }] : [])],
    },
    orderBy: { createdAt: "asc" },
    select: { id: true, invoiceNo: true },
  });
  return rows.find((row) => invoiceKeyOf(row.invoiceNo) === key) ?? null;
}
const LIVE: Prisma.AccPayableWhereInput["status"] = { notIn: ["DUPLICATE", "REJECTED"] };
const COMMITTED: Prisma.AccPayableWhereInput["status"] = { in: ["APPROVED", "IN_ROUND", "SENT", "UNMATCHED", "PAID"] };

async function createPayable(
  tx: Tx,
  bill: ExtractedBill,
  meta: { source: AccPayableSource; inboxId?: string; createdBy?: string | null; isAdvance?: boolean; items?: PayableItemInput[] }
): Promise<CreatedPayable> {
  const { vendors, payeeKey } = await findVendors(tx, bill.payeeName, bill.payeeTaxId);
  const dedupeKey = dedupeKeyOf(payeeKey, bill.amountSatang);
  const vendor = partnerFor(vendors, bill.payeeAddress);
  // ข้อความผูกกับที่อยู่ ("ค่าเช่าสาขาบางนา") จึงใช้เฉพาะตอนที่อยู่ตรง ไม่ใช้กับบิลของที่อื่น
  // พิมพ์เอง = พนักงานตั้งใจเขียนข้อความนี้ อย่าเอาข้อความในสมุดไปทับ
  const purpose = (meta.source === "MANUAL" || meta.isAdvance ? null : pickVendor(vendors, bill.payeeAddress)?.payPurpose) || bill.purpose;
  const items = meta.items ?? [];
  assertItemsTotal(items, bill.amountSatang);
  // หมวดที่เลิกใช้แล้วแต่คู่ค้ายังจำอยู่ ไม่เอามาใส่บิลใหม่
  const active = new Set((await loadCategories(tx)).filter((c) => c.isActive).map((c) => c.key));
  const offers = [meta.source === "MANUAL" ? bill.category : null, vendor?.payCategory, sameValue(vendors.filter((v) => v.payCategory), "payCategory"), bill.category];
  const category = items.length ? null : offers.find((key) => key && active.has(key)) ?? null;
  // บิลไม่พิมพ์เลขบัญชี ใช้เลขจากสมุดคู่ค้า ถ้ารายเดียวมีหลายบัญชีและไม่รู้ว่าสาขาไหน ปล่อยว่างให้คนเลือก
  const account = bill.bankAccountNo ? null : vendor ?? (sameValue(vendors, "bankAccountNo") ? vendors[0] : null);
  const warning = await bankWarning(tx, vendors, payeeKey, bill.payeeTaxId, bill.bankAccountNo);
  const data = {
    source: meta.source,
    inboxId: meta.inboxId,
    createdBy: meta.createdBy,
    payeeName: bill.payeeName,
    payeeKey,
    amount: toBaht(bill.amountSatang),
    whtAmount: toBaht(bill.whtSatang),
    invoiceNo: bill.invoiceNo,
    invoiceDate: day(bill.invoiceDate),
    dueDate: day(bill.dueDate),
    payeeTaxId: bill.payeeTaxId,
    payeeAddress: bill.payeeAddress,
    bankName: account?.bankName ?? bill.bankName,
    bankAccountNo: account?.bankAccountNo ?? bill.bankAccountNo,
    purpose,
    category,
    isAdvance: meta.isAdvance ?? false,
    warnings: warning ? [warning, ...bill.warnings] : bill.warnings,
    rentBranchId: bill.rentBranch ? (await tx.branch.findFirst({ where: { name: bill.rentBranch }, select: { id: true } }))?.id ?? null : null,
    rentMonth: bill.rentMonth,
  };
  const itemRows = (payableId: string) => tx.accPayableItem.createMany({ data: toItemRows(payableId, items) });
  await lockDedupe(tx);
  // เลขที่บิลเดียวกันถือว่าซ้ำแม้ยอดต่าง เพราะบิลที่ส่งซ้ำมักถูกแก้ยอดหรือ AI อ่านยอดคลาดเคลื่อน
  const sameInvoice = await findSameInvoice(tx, { payeeKey, payeeTaxId: bill.payeeTaxId, invoiceNo: bill.invoiceNo }, { not: "DUPLICATE" });
  if (sameInvoice) {
    const again = await tx.accPayable.create({ data: { ...data, status: "DUPLICATE", duplicateOfId: sameInvoice.id }, select: { id: true } });
    await itemRows(again.id);
    return { id: again.id, payeeName: bill.payeeName, amountSatang: bill.amountSatang, purpose, duplicate: true };
  }
  const inserted = await tx.accPayable.createMany({ data: [{ ...data, dedupeKey }], skipDuplicates: true });
  const original = await tx.accPayable.findUniqueOrThrow({ where: { dedupeKey }, select: { id: true } });
  if (inserted.count === 1) {
    await itemRows(original.id);
    return { id: original.id, payeeName: bill.payeeName, amountSatang: bill.amountSatang, purpose, duplicate: false };
  }

  // ไม่ทิ้งบิลที่ซ้ำ: ค่าเช่า/ค่าบริการรายเดือนมีชื่อและยอดเดิมทุกเดือน ถ้าทิ้งเงียบๆ จะไม่ได้จ่าย
  const duplicate = await tx.accPayable.create({ data: { ...data, status: "DUPLICATE", duplicateOfId: original.id }, select: { id: true } });
  await itemRows(duplicate.id);
  return { id: duplicate.id, payeeName: bill.payeeName, amountSatang: bill.amountSatang, purpose, duplicate: true };
}

/** อ่านไฟล์หนึ่งไฟล์ด้วย AI แล้วสร้างรายการ — เรียกซ้ำได้ปลอดภัย รายการถูกสร้างพร้อมกับปิดสถานะไฟล์ใน transaction เดียว */
const readBills: Extractor = async (data, mimeType) => {
  // ให้ AI เลือกจากชื่อสาขาจริง เพราะบิลห้างพิมพ์ชื่อไทย แต่ระบบเก็บชื่ออังกฤษ เทียบตัวอักษรกันไม่ได้
  const [branches, categories] = await Promise.all([prisma.branch.findMany({ select: { name: true }, orderBy: { sortOrder: "asc" } }), loadCategories()]);
  return extractBills(data, mimeType, branches.map((b) => b.name), categories);
};

/** ลองรหัสที่เคยใส่ไว้ทั้งหมด รวมไฟล์ที่ไม่ตั้งรหัสเปิด (ล็อกแค่การแก้ไข) และเลขทะเบียนบริษัทที่ห้างนิยมใช้เป็นรหัส */
async function openPdf(data: Buffer): Promise<Buffer> {
  if (!data.includes("/Encrypt")) return data;
  const [saved, taxId] = await Promise.all([
    prisma.accPayablePdfPassword.findMany({ select: { password: true } }),
    prisma.setting.findUnique({ where: { key: "companyTaxId" } }),
  ]);
  const opened = unlockPdf(data, ["", accountDigits(taxId?.value), ...saved.map((s) => s.password)]);
  if (!opened) throw new Error(`${LOCKED_FILE} ใส่รหัสครั้งเดียว ครั้งหน้าระบบเปิดให้เอง`);
  return opened;
}

/** จำรหัสไว้เฉพาะเมื่อเปิดไฟล์นี้ได้จริง */
export async function savePdfPassword(id: string, password: string, createdBy: string): Promise<void> {
  const inbox = await prisma.accPayableInbox.findUnique({ where: { id }, select: { data: true } });
  if (!inbox) throw new PayableError("ไม่พบไฟล์");
  let opened: Buffer | null;
  try {
    opened = unlockPdf(Buffer.from(inbox.data), [password]);
  } catch {
    throw new PayableError("ระบบเปิดไฟล์แบบนี้ไม่ได้ ให้เปิดไฟล์แล้วพิมพ์เอง");
  }
  if (!opened) throw new PayableError("รหัสไม่ถูกต้อง ลองดูวิธีใส่รหัสในอีเมลที่ส่งบิลมา");
  await prisma.accPayablePdfPassword.createMany({ data: [{ password, createdBy }], skipDuplicates: true });
}

export async function processInbox(id: string, extractor: Extractor = readBills): Promise<CreatedPayable[] | null> {
  const claimed = await prisma.accPayableInbox.updateMany({
    where: {
      id,
      OR: [{ status: { in: ["QUEUED", "FAILED"] } }, { status: "PROCESSING", lockedAt: { lt: new Date(Date.now() - STALE_LOCK_MS) } }],
    },
    data: { status: "PROCESSING", lockedAt: new Date(), attempts: { increment: 1 }, errorMessage: null },
  });
  if (claimed.count === 0) return null;
  const inbox = await prisma.accPayableInbox.findUniqueOrThrow({ where: { id } });
  try {
    const original = Buffer.from(inbox.data);
    const data = inbox.mimeType === "application/pdf" ? await openPdf(original) : original;
    const bills = await extractor(data, inbox.mimeType);
    return await prisma.$transaction(async (tx) => {
      const closed = await tx.accPayableInbox.updateMany({
        where: { id, status: "PROCESSING", lockedAt: inbox.lockedAt },
        // เก็บฉบับที่ปลดรหัสแล้ว พนักงานกดดูบิลจะได้ไม่ต้องใส่รหัสอีก
        data: { status: bills.length ? "DONE" : "IGNORED", lockedAt: null, ...(data !== original && { data }) },
      });
      if (closed.count === 0) return [];
      const created: CreatedPayable[] = [];
      for (const bill of bills) created.push(await createPayable(tx, bill, { source: inbox.source, inboxId: id, createdBy: inbox.createdBy, isAdvance: bill.isAdvance, items: bill.items }));
      return created;
    }, { timeout: 20_000 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "อ่านไฟล์ไม่สำเร็จ";
    await prisma.accPayableInbox.updateMany({
      where: { id, status: "PROCESSING", lockedAt: inbox.lockedAt },
      data: { status: "FAILED", errorMessage: message.slice(0, 500), lockedAt: null },
    });
    return null;
  }
}

/** เก็บตกไฟล์ที่ค้าง (AI ล่ม/function ถูกตัด) — สคริปต์ Gmail เรียกทุกรอบตอนเช้า แทน cron ที่แพ็กเกจ Vercel ให้แค่วันละครั้ง */
export async function processPendingInbox(limit = 2): Promise<number> {
  const rows = await prisma.accPayableInbox.findMany({
    where: {
      attempts: { lt: MAX_ATTEMPTS },
      OR: [
        { status: { in: ["QUEUED", "FAILED"] }, updatedAt: { lt: new Date(Date.now() - 60_000) } },
        { status: "PROCESSING", lockedAt: { lt: new Date(Date.now() - STALE_LOCK_MS) } },
      ],
    },
    orderBy: { createdAt: "asc" },
    take: limit,
    select: { id: true },
  });
  await Promise.all(rows.map((row) => processInbox(row.id)));
  return rows.length;
}

/** ไฟล์ที่ยังอ่านไม่เสร็จและยังลองใหม่ได้ — สคริปต์ Gmail ทำต่อจนเหลือ 0 */
export function countWaitingInbox(): Promise<number> {
  return prisma.accPayableInbox.count({ where: { attempts: { lt: MAX_ATTEMPTS }, status: { in: ["QUEUED", "FAILED", "PROCESSING"] } } });
}

export async function createManualPayable(bill: ExtractedBill, createdBy: string, split: { isAdvance?: boolean; items?: PayableItemInput[] } = {}): Promise<CreatedPayable> {
  if (split.isAdvance && !split.items?.length) throw new PayableError("กรุณาใส่รายการที่กรรมการสำรองจ่ายอย่างน้อย 1 รายการ");
  await assertCategories([bill.category ?? null, ...(split.items ?? []).map((i) => i.category)]);
  return prisma.$transaction((tx) => createPayable(tx, bill, { source: "MANUAL", createdBy, ...split }));
}

// ---------- รายการย่อย (ยอดโอนก้อนเดียว หลายหมวด) ----------

export interface PayableItemInput {
  description: string;
  category: string;
  amountSatang: number;
  /** ค่าอื่นในบิลค่าเช่า ไม่เอาไปเทียบกับ POS */
  rentExtra?: boolean;
}

function assertItemsTotal(items: PayableItemInput[], amountSatang: number): void {
  if (items.length === 0) return;
  const total = items.reduce((sum, i) => sum + i.amountSatang, 0);
  if (total !== amountSatang) throw new PayableError(`รายการย่อยรวม ${fmtSatang(total)} บาท ไม่เท่ากับยอดบิล ${fmtSatang(amountSatang)} บาท`);
}

const toItemRows = (payableId: string, items: PayableItemInput[]) =>
  items.map((item, seq) => ({ payableId, seq, description: item.description, category: item.category, amount: toBaht(item.amountSatang), rentExtra: item.rentExtra ?? false }));

// ---------- ตรวจ / อนุมัติ ----------

export interface PayableEdit {
  payeeName: string;
  amountSatang: number;
  whtSatang: number;
  purpose: string;
  invoiceNo: string | null;
  dueDate: string | null;
  bankName: string | null;
  bankAccountNo: string | null;
  payeeAddress: string | null;
  category: string | null;
  items: PayableItemInput[];
}

export async function editPayable(id: string, edit: PayableEdit): Promise<void> {
  const row = await prisma.accPayable.findUnique({ where: { id }, select: { dedupeKey: true, payeeTaxId: true, payeeName: true } });
  if (!row) throw new PayableError("ไม่พบรายการ");
  // รายการที่คนยืนยันแล้วว่าไม่ซ้ำมี "#id" ต่อท้ายกุญแจ ต้องคงไว้ ไม่งั้นแก้คำผิดแล้วจะชนรายการเดิมอีก
  assertItemsTotal(edit.items, edit.amountSatang);
  await assertCategories([edit.category, ...edit.items.map((i) => i.category)]);
  const { payeeKey } = await findVendors(prisma, edit.payeeName, edit.payeeName === row.payeeName ? row.payeeTaxId : null);
  const base = dedupeKeyOf(payeeKey, edit.amountSatang);
  const confirmed = Boolean(row.dedupeKey?.endsWith(`#${id}`));
  const dedupeKey = confirmed ? `${base}#${id}` : base;
  if (!confirmed && (await findSameInvoice(prisma, { id, payeeKey, payeeTaxId: row.payeeTaxId, invoiceNo: edit.invoiceNo }, LIVE))) {
    throw new PayableError(`บิลเลขที่ ${edit.invoiceNo} ของรายนี้มีอยู่ในระบบแล้ว`);
  }
  try {
    await prisma.$transaction(async (tx) => {
      const result = await tx.accPayable.updateMany({
        where: { id, status: "PENDING" },
        data: {
          payeeName: edit.payeeName,
          payeeKey,
          dedupeKey,
          amount: toBaht(edit.amountSatang),
          whtAmount: toBaht(edit.whtSatang),
          purpose: edit.purpose,
          invoiceNo: edit.invoiceNo,
          dueDate: day(edit.dueDate),
          bankName: edit.bankName,
          bankAccountNo: edit.bankAccountNo,
          payeeAddress: edit.payeeAddress,
          category: edit.items.length ? null : edit.category,
        },
      });
      if (result.count === 0) throw new PayableError("แก้ได้เฉพาะรายการที่รออนุมัติ");
      await tx.accPayableItem.deleteMany({ where: { payableId: id } });
      await tx.accPayableItem.createMany({ data: toItemRows(id, edit.items) });
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new PayableError("มีรายการชื่อและยอดนี้อยู่ในระบบแล้ว");
    }
    throw error;
  }
}

type Remember = false | "vendor" | "vendor+purpose";

/** rentNote: เหตุผลที่อนุมัติทั้งที่ค่าเช่าไม่ตรงหรือเทียบไม่ได้ — คืน id คู่ค้าที่สร้างใหม่ (ถ้ามี) */
export const approvePayable = (id: string, actor: PayableActor, remember: Remember = false, rentNote: string | null = null) => settle(id, actor, remember, false, rentNote);

/** บิลที่จ่ายไปแล้วนอกระบบ (โอนด่วน เงินสด หักบัญชี): ปิดบิลโดยไม่เข้ารอบตั้งโอน ไม่งั้นจะถูกโอนซ้ำ
 * ค่าเช่าที่ยอดไม่ตรงไม่ต้องใส่เหตุผล เพราะเงินออกไปแล้ว */
export const markPaid = (id: string, actor: PayableActor, remember: Remember = false) => settle(id, actor, remember, true, null);

async function settle(id: string, actor: PayableActor, remember: Remember, paid: boolean, rentNote: string | null): Promise<string | null> {
  return prisma.$transaction(async (tx) => {
    const row = await tx.accPayable.findUnique({ where: { id }, include: { items: true } });
    if (!row) throw new PayableError("ไม่พบรายการ");
    if (!row.purpose.trim()) throw new PayableError("กรุณาระบุก่อนว่าเป็นค่าอะไร");
    if (row.items.length === 0 ? !row.category : row.items.some((i) => !i.category)) throw new PayableError("กรุณาเลือกหมวดค่าใช้จ่ายก่อน");
    if (toSatang(row.amount) - toSatang(row.whtAmount) <= 0) throw new PayableError("ยอดโอนต้องมากกว่า 0 บาท");
    // ด่านสุดท้ายก่อนเงินออก: เลขที่บิลอาจเพิ่งถูกแก้ให้ตรงกับใบที่อนุมัติไปแล้ว
    await lockDedupe(tx);
    if (!row.dedupeKey?.endsWith(`#${id}`) && (await findSameInvoice(tx, row, COMMITTED))) {
      throw new PayableError(`บิลเลขที่ ${row.invoiceNo} ของรายนี้อนุมัติหรือจ่ายไปแล้ว ทำซ้ำไม่ได้`);
    }
    // คำนวณใหม่ตรงนี้ ไม่เชื่อผลจากหน้าจอ เพราะยอด POS หรือบิลใบอื่นของสาขาอาจเพิ่งเปลี่ยน
    const rent = isRentBill(row) ? (await checkRents([row], tx)).get(id)! : null;
    if (!paid && rent && rent.state !== "match" && !rentNote) {
      throw new PayableError(rent.state === "unknown" ? `ยังเทียบค่าเช่าไม่ได้ (${rent.hints[0]}) กรุณาเขียนเหตุผลก่อนอนุมัติ` : "ค่าเช่าไม่ตรงกับยอดที่คำนวณจาก POS กรุณาเขียนเหตุผลก่อนอนุมัติ");
    }
    const rentData = rent && {
      rentBranchId: rent.branchId,
      rentMonth: rent.month,
      rentKind: rent.kind === "FULL" ? null : rent.kind,
      rentExpected: rent.expectedSatang === null ? null : toBaht(rent.expectedSatang),
      rentNote: rent.state === "match" ? null : rentNote,
    };
    const result = await tx.accPayable.updateMany({
      // updatedAt: ถ้ามีคนแก้ยอดระหว่างที่อีกคนกดอนุมัติ ต้องไม่อนุมัติยอดที่ผู้อนุมัติไม่ได้เห็น
      where: { id, status: "PENDING", updatedAt: row.updatedAt },
      data: {
        status: paid ? "PAID" : "APPROVED",
        approvedById: actor.staffId,
        approvedByName: actor.staffName,
        approvedAt: new Date(),
        statusNote: paid ? `จ่ายแล้วนอกรอบตั้งโอน (โดย ${actor.staffName})` : null,
        ...rentData,
      },
    });
    if (result.count === 0) throw new PayableError("รายการนี้เปลี่ยนสถานะไปแล้ว กรุณารีเฟรช");
    const store = rent?.state === "match" ? rent.branchId : null;
    return remember || store ? rememberVendor(tx, row, remember, store) : null;
  }, { timeout: 15_000 });
}

/** แก้หมวดได้ทุกสถานะ รวมถึงหลังโอนแล้ว เพราะเลือกผิดมักมารู้ตอนดูหน้าสรุป — ไม่กระทบยอดเงิน */
export async function setCategory(id: string, category: string, itemId?: string): Promise<void> {
  await assertCategories([category]);
  const result = itemId
    ? await prisma.accPayableItem.updateMany({ where: { id: itemId, payableId: id }, data: { category } })
    : await prisma.accPayable.updateMany({ where: { id, items: { none: {} } }, data: { category } });
  if (result.count === 0) throw new PayableError("ไม่พบรายการ กรุณารีเฟรช");
}

/** บอกว่าบิลค่าเช่าเป็นของสาขาและเดือนไหน แล้วหน้าจอจะเทียบยอดใหม่ให้ */
export async function setRentTarget(id: string, branchId: string, month: string): Promise<void> {
  if (!(await prisma.branch.findUnique({ where: { id: branchId }, select: { id: true } }))) throw new PayableError("ไม่พบสาขานี้");
  const result = await prisma.accPayable.updateMany({ where: { id, status: "PENDING" }, data: { rentBranchId: branchId, rentMonth: month } });
  if (result.count === 0) throw new PayableError("แก้ได้เฉพาะรายการที่รออนุมัติ");
}

/** บอกว่าบิลนี้เป็นค่าเช่าทั้งเดือน เฉพาะ Minimum หรือเฉพาะส่วนเกิน (ห้างที่เก็บเดือนละสองบิล) */
export const setRentKind = (id: string, kind: RentKind) => transition(id, "PENDING", { rentKind: kind === "FULL" ? null : kind });

/** ห้างรวมค่าอื่นมาในบิลค่าเช่า: หักออกเป็นรายการย่อย ที่เหลือคือค่าเช่าที่เอาไปเทียบกับ POS */
export async function setRentExtras(id: string, extras: PayableItemInput[]): Promise<void> {
  await assertCategories(extras.map((i) => i.category));
  await prisma.$transaction(async (tx) => {
    const row = await tx.accPayable.findUnique({ where: { id }, include: { items: { orderBy: { seq: "asc" } } } });
    if (!row || !isRentBill(row)) throw new PayableError("ไม่พบบิลค่าเช่านี้");
    const rentSatang = toSatang(row.amount) - extras.reduce((sum, i) => sum + i.amountSatang, 0);
    if (rentSatang <= 0) throw new PayableError("ค่าอื่นรวมกันต้องน้อยกว่ายอดบิล");
    const result = await tx.accPayable.updateMany({ where: { id, status: "PENDING", updatedAt: row.updatedAt }, data: { category: extras.length ? null : RENT_CATEGORY } });
    if (result.count === 0) throw new PayableError("รายการนี้เปลี่ยนไปแล้ว กรุณารีเฟรช");
    await tx.accPayableItem.deleteMany({ where: { payableId: id } });
    if (!extras.length) return;
    const description = row.items.find((i) => !isRentExtra(i))?.description ?? "ค่าเช่า";
    await tx.accPayableItem.createMany({ data: toItemRows(id, [{ description, category: RENT_CATEGORY, amountSatang: rentSatang }, ...extras.map((i) => ({ ...i, rentExtra: true }))]) });
  });
}

// ---------- คู่ค้า (ทะเบียนเดียวกับบัญชี) ----------

export interface PartnerBilling {
  nickname: string | null;
  bankName: string | null;
  bankAccountNo: string | null;
  payCategory: string | null;
  payPurpose: string | null;
  storeIds: string[];
}

export async function savePartnerBilling(id: string, input: PartnerBilling): Promise<{ name: string }> {
  await assertCategories([input.payCategory]);
  const known = await prisma.branch.count({ where: { id: { in: input.storeIds } } });
  if (known !== new Set(input.storeIds).size) throw new PayableError("ไม่พบสาขาที่เลือก กรุณารีเฟรช");
  const result = await prisma.accPartner.updateMany({ where: { id }, data: input });
  if (result.count === 0) throw new PayableError("คู่ค้ารายนี้ถูกลบไปแล้ว กรุณารีเฟรช");
  const partner = await prisma.accPartner.findUniqueOrThrow({ where: { id }, select: { name: true, taxId: true } });
  if (input.payCategory) {
    // บิลของรายนี้ที่รอตรวจอยู่แล้วได้หมวดทันที ไม่ต้องไล่เลือกซ้ำ
    const keys = [partner.name, input.nickname].flatMap((name) => (name ? [normalizePayee(name)] : []));
    await prisma.accPayable.updateMany({
      where: {
        OR: [{ payeeKey: { in: keys } }, ...(accountDigits(partner.taxId).length === 13 ? [{ payeeTaxId: partner.taxId }] : [])],
        status: { in: ["PENDING", "DUPLICATE"] },
        category: null,
        items: { none: {} },
      },
      data: { category: input.payCategory },
    });
  }
  return { name: partner.name };
}

/** จำจากบิลที่เพิ่งอนุมัติลงทะเบียนคู่ค้า ช่องที่บิลไม่มีให้คงค่าเดิมไว้
 * store: สาขาที่ค่าเช่าตรงแล้ว บิลหน้าจะรู้เองว่าเป็นของสาขาไหน */
async function rememberVendor(tx: Tx, bill: Prisma.AccPayableGetPayload<object>, remember: Remember, store: string | null): Promise<string | null> {
  const { vendors } = await findVendors(tx, bill.payeeName, bill.payeeTaxId);
  const target = partnerFor(vendors, bill.payeeAddress);
  const learned = remember
    ? {
        ...(bill.bankAccountNo && { bankName: bill.bankName, bankAccountNo: bill.bankAccountNo }),
        ...(bill.category && { payCategory: bill.category }),
        ...(remember === "vendor+purpose" && { payPurpose: bill.purpose }),
      }
    : {};
  if (target) {
    const storeIds = store && !target.storeIds.includes(store) ? [...target.storeIds, store] : target.storeIds;
    await tx.accPartner.update({ where: { id: target.id }, data: { ...learned, storeIds } });
    return null;
  }
  if (!remember) return null;
  if (vendors.length > 0) {
    // รู้ว่าบริษัทไหนแต่ไม่รู้ว่าสาขาภาษีไหน จำได้แค่หมวด ส่วนเลขบัญชีอาจต่างกันตามสาขา
    if (bill.category) await tx.accPartner.updateMany({ where: { id: { in: vendors.map((v) => v.id) }, payCategory: null }, data: { payCategory: bill.category } });
    return null;
  }
  const address = bill.payeeAddress?.trim() || null;
  const created = await tx.accPartner.create({
    data: {
      name: bill.payeeName,
      type: "CREDITOR",
      taxId: accountDigits(bill.payeeTaxId).length === 13 ? accountDigits(bill.payeeTaxId) : null,
      address,
      ...learned,
      storeIds: store ? [store] : [],
      // เอกสารภาษีอ่านที่อยู่จากตารางสาขาของคู่ค้า เหมือนตอนเพิ่มจากหน้าคู่ค้า
      ...(address && { branches: { create: { branchTag: "สำนักงานใหญ่", address, isDefault: true } } }),
    },
    select: { id: true },
  });
  return created.id;
}

async function transition(id: string, from: Prisma.AccPayableWhereInput["status"], data: Prisma.AccPayableUncheckedUpdateManyInput): Promise<void> {
  const result = await prisma.accPayable.updateMany({ where: { id, status: from }, data });
  if (result.count === 0) throw new PayableError("รายการนี้เปลี่ยนสถานะไปแล้ว กรุณารีเฟรช");
}

/** กุญแจกันซ้ำยังอยู่กับรายการที่ปฏิเสธ บิลใบเดิมที่ส่งมาอีกจึงถูกจับเป็น "สงสัยซ้ำ" ไม่กลับมารออนุมัติเงียบๆ */
export const rejectPayable = (id: string, note: string) =>
  transition(id, { in: ["PENDING", "DUPLICATE", "APPROVED"] }, { status: "REJECTED", statusNote: note });

export async function confirmNotDuplicate(id: string, actor: PayableActor): Promise<void> {
  const row = await prisma.accPayable.findUnique({ where: { id } });
  if (!row) throw new PayableError("ไม่พบรายการ");
  // ชื่อและยอดเดิมแต่คนละเลขที่ = บิลรายเดือน พนักงานปล่อยได้ ส่วนเลขที่เดียวกันแทบไม่มีเหตุให้จ่ายสองครั้ง
  if (actor.role !== "SUPER_ADMIN" && (await findSameInvoice(prisma, row, LIVE))) {
    throw new PayableError(`บิลเลขที่ ${row.invoiceNo} รับไว้แล้ว จ่ายซ้ำไม่ได้ ถ้าจำเป็นให้เจ้าของเป็นคนปล่อย`);
  }
  await transition(id, "DUPLICATE", { status: "PENDING", dedupeKey: `${dedupeKeyOf(row.payeeKey, toSatang(row.amount))}#${id}` });
}

/** บิลที่ปิดด้วยปุ่ม "จ่ายแล้ว" ไม่เคยอยู่ในรอบโอนและไม่ได้จับคู่กับ statement */
const OUTSIDE_ROUND = { roundId: null, statementLineId: null };

export async function restorePayable(id: string): Promise<void> {
  const row = await prisma.accPayable.findUnique({ where: { id }, select: { dedupeKey: true } });
  if (!row) throw new PayableError("ไม่พบรายการ");
  const back = { status: row.dedupeKey ? ("PENDING" as const) : ("DUPLICATE" as const), statusNote: null, approvedById: null, approvedByName: null, approvedAt: null, rentExpected: null };
  // เผื่อกด "จ่ายแล้ว" ผิดใบ ย้อนได้เฉพาะที่ไม่ได้ผ่านรอบโอน ที่โอนจริงแล้วห้ามกลับมาจ่ายอีก
  const result = await prisma.accPayable.updateMany({ where: { id, OR: [{ status: "REJECTED" }, { status: "PAID", ...OUTSIDE_ROUND }] }, data: back });
  if (result.count === 0) throw new PayableError("รายการนี้เปลี่ยนสถานะไปแล้ว กรุณารีเฟรช");
}

export async function payableCounts() {
  const [groups, failed] = await Promise.all([
    prisma.accPayable.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.accPayableInbox.count({ where: { status: "FAILED" } }),
  ]);
  const count = (status: string) => groups.find((g) => g.status === status)?._count._all ?? 0;
  return {
    pending: count("PENDING"),
    duplicate: count("DUPLICATE"),
    approved: count("APPROVED"),
    inRound: count("IN_ROUND"),
    sent: count("SENT"),
    unmatched: count("UNMATCHED"),
    failed,
  };
}
