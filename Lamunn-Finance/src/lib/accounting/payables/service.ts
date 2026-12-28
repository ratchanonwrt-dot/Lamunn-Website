import { prisma, Prisma, type AccPayableSource } from "@lamunn/db-finance";
import { toBaht, toSatang } from "../money";
import { extractBills, sniffMime, type ExtractedBill } from "./claude";
import type { PayableActor } from "./access";
import { accountDigits, dedupeKeyOf, invoiceKeyOf, normalizeAddress, normalizePayee, pickPurpose } from "./logic";

export type Tx = Prisma.TransactionClient;
type Extractor = (data: Buffer, mimeType: string) => Promise<ExtractedBill[]>;

/** ข้อผิดพลาดที่ผู้ใช้แก้เองได้ — API ส่งข้อความนี้ถึงหน้าจอ ส่วน error อื่นถือเป็นบั๊ก */
export class PayableError extends Error {}

export const MAX_INBOX_BYTES = 10 * 1024 * 1024;
const STALE_LOCK_MS = 3 * 60_000;
const MAX_ATTEMPTS = 3;

const day = (iso: string | null | undefined) => (iso ? new Date(`${iso}T00:00:00.000Z`) : null);

// ---------- รับไฟล์เข้า ----------

export async function storeInbox(input: {
  source: AccPayableSource;
  sourceRef: string;
  data: Buffer;
  fileName: string;
  sender?: string | null;
  subject?: string | null;
  createdBy?: string | null;
}): Promise<{ id: string; isNew: boolean }> {
  const mimeType = sniffMime(input.data);
  if (!mimeType || mimeType === "xlsx") throw new PayableError("รองรับเฉพาะไฟล์ PDF, JPG และ PNG");
  if (input.data.length > MAX_INBOX_BYTES) throw new PayableError("ไฟล์ใหญ่เกิน 10 MB");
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

export interface CreatedPayable {
  id: string;
  payeeName: string;
  amountSatang: number;
  purpose: string;
  duplicate: boolean;
}

/** บัญชีปลายทางเปลี่ยนจากที่เคยใช้ = รูปแบบการหลอกโอนเงินที่พบบ่อยที่สุด ต้องเตือนก่อนอนุมัติ */
async function bankWarning(tx: Tx, payeeKey: string, payeeTaxId: string | null, account: string | null): Promise<string | null> {
  const digits = accountDigits(account);
  if (digits.length < 8) return null;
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
  meta: { source: AccPayableSource; inboxId?: string; createdBy?: string | null }
): Promise<CreatedPayable> {
  const payeeKey = normalizePayee(bill.payeeName);
  const dedupeKey = dedupeKeyOf(bill.payeeName, bill.amountSatang);
  const known = await tx.accPayeePurpose.findMany({ where: { payeeKey }, select: { addressKey: true, purpose: true } });
  const purpose = pickPurpose(known, bill.payeeAddress) ?? bill.purpose;
  const warning = await bankWarning(tx, payeeKey, bill.payeeTaxId, bill.bankAccountNo);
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
    bankName: bill.bankName,
    bankAccountNo: bill.bankAccountNo,
    purpose,
    warnings: warning ? [warning, ...bill.warnings] : bill.warnings,
  };
  await lockDedupe(tx);
  // เลขที่บิลเดียวกันถือว่าซ้ำแม้ยอดต่าง เพราะบิลที่ส่งซ้ำมักถูกแก้ยอดหรือ AI อ่านยอดคลาดเคลื่อน
  const sameInvoice = await findSameInvoice(tx, { payeeKey, payeeTaxId: bill.payeeTaxId, invoiceNo: bill.invoiceNo }, { not: "DUPLICATE" });
  if (sameInvoice) {
    const again = await tx.accPayable.create({ data: { ...data, status: "DUPLICATE", duplicateOfId: sameInvoice.id }, select: { id: true } });
    return { id: again.id, payeeName: bill.payeeName, amountSatang: bill.amountSatang, purpose, duplicate: true };
  }
  const inserted = await tx.accPayable.createMany({ data: [{ ...data, dedupeKey }], skipDuplicates: true });
  const original = await tx.accPayable.findUniqueOrThrow({ where: { dedupeKey }, select: { id: true } });
  if (inserted.count === 1) return { id: original.id, payeeName: bill.payeeName, amountSatang: bill.amountSatang, purpose, duplicate: false };

  // ไม่ทิ้งบิลที่ซ้ำ: ค่าเช่า/ค่าบริการรายเดือนมีชื่อและยอดเดิมทุกเดือน ถ้าทิ้งเงียบๆ จะไม่ได้จ่าย
  const duplicate = await tx.accPayable.create({ data: { ...data, status: "DUPLICATE", duplicateOfId: original.id }, select: { id: true } });
  return { id: duplicate.id, payeeName: bill.payeeName, amountSatang: bill.amountSatang, purpose, duplicate: true };
}

/** อ่านไฟล์หนึ่งไฟล์ด้วย AI แล้วสร้างรายการ — เรียกซ้ำได้ปลอดภัย รายการถูกสร้างพร้อมกับปิดสถานะไฟล์ใน transaction เดียว */
export async function processInbox(id: string, extractor: Extractor = extractBills): Promise<CreatedPayable[] | null> {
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
    const bills = await extractor(Buffer.from(inbox.data), inbox.mimeType);
    return await prisma.$transaction(async (tx) => {
      const closed = await tx.accPayableInbox.updateMany({
        where: { id, status: "PROCESSING", lockedAt: inbox.lockedAt },
        data: { status: bills.length ? "DONE" : "IGNORED", lockedAt: null },
      });
      if (closed.count === 0) return [];
      const created: CreatedPayable[] = [];
      for (const bill of bills) created.push(await createPayable(tx, bill, { source: inbox.source, inboxId: id, createdBy: inbox.createdBy }));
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

/** เก็บตกไฟล์ที่ค้าง (AI ล่ม/function ถูกตัด) — สคริปต์อีเมลเรียกทุกรอบ แทน cron ที่แพ็กเกจ Vercel ให้แค่วันละครั้ง */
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

export function createManualPayable(bill: ExtractedBill, createdBy: string): Promise<CreatedPayable> {
  return prisma.$transaction((tx) => createPayable(tx, bill, { source: "MANUAL", createdBy }));
}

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
}

export async function editPayable(id: string, edit: PayableEdit): Promise<void> {
  const row = await prisma.accPayable.findUnique({ where: { id }, select: { dedupeKey: true, payeeTaxId: true } });
  if (!row) throw new PayableError("ไม่พบรายการ");
  // รายการที่คนยืนยันแล้วว่าไม่ซ้ำมี "#id" ต่อท้ายกุญแจ ต้องคงไว้ ไม่งั้นแก้คำผิดแล้วจะชนรายการเดิมอีก
  const base = dedupeKeyOf(edit.payeeName, edit.amountSatang);
  const confirmed = Boolean(row.dedupeKey?.endsWith(`#${id}`));
  const dedupeKey = confirmed ? `${base}#${id}` : base;
  if (!confirmed && (await findSameInvoice(prisma, { id, payeeKey: normalizePayee(edit.payeeName), payeeTaxId: row.payeeTaxId, invoiceNo: edit.invoiceNo }, LIVE))) {
    throw new PayableError(`บิลเลขที่ ${edit.invoiceNo} ของรายนี้มีอยู่ในระบบแล้ว`);
  }
  try {
    const result = await prisma.accPayable.updateMany({
      where: { id, status: "PENDING" },
      data: {
        payeeName: edit.payeeName,
        payeeKey: normalizePayee(edit.payeeName),
        dedupeKey,
        amount: toBaht(edit.amountSatang),
        whtAmount: toBaht(edit.whtSatang),
        purpose: edit.purpose,
        invoiceNo: edit.invoiceNo,
        dueDate: day(edit.dueDate),
        bankName: edit.bankName,
        bankAccountNo: edit.bankAccountNo,
        payeeAddress: edit.payeeAddress,
      },
    });
    if (result.count === 0) throw new PayableError("แก้ได้เฉพาะรายการที่รออนุมัติ");
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new PayableError("มีรายการชื่อและยอดนี้อยู่ในระบบแล้ว");
    }
    throw error;
  }
}

export async function approvePayable(id: string, actor: PayableActor, rememberPurpose: boolean): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const row = await tx.accPayable.findUnique({ where: { id } });
    if (!row) throw new PayableError("ไม่พบรายการ");
    if (!row.purpose.trim()) throw new PayableError("กรุณาระบุว่าเป็นค่าอะไรก่อนอนุมัติ");
    if (toSatang(row.amount) - toSatang(row.whtAmount) <= 0) throw new PayableError("ยอดโอนต้องมากกว่า 0 บาท");
    // ด่านสุดท้ายก่อนเงินออก: เลขที่บิลอาจเพิ่งถูกแก้ให้ตรงกับใบที่อนุมัติไปแล้ว
    await lockDedupe(tx);
    if (!row.dedupeKey?.endsWith(`#${id}`) && (await findSameInvoice(tx, row, COMMITTED))) {
      throw new PayableError(`บิลเลขที่ ${row.invoiceNo} ของรายนี้อนุมัติไปแล้ว อนุมัติซ้ำไม่ได้`);
    }
    const result = await tx.accPayable.updateMany({
      // updatedAt: ถ้ามีคนแก้ยอดระหว่างที่อีกคนกดอนุมัติ ต้องไม่อนุมัติยอดที่ผู้อนุมัติไม่ได้เห็น
      where: { id, status: "PENDING", updatedAt: row.updatedAt },
      data: { status: "APPROVED", approvedById: actor.staffId, approvedByName: actor.staffName, approvedAt: new Date(), statusNote: null },
    });
    if (result.count === 0) throw new PayableError("รายการนี้เปลี่ยนสถานะไปแล้ว กรุณารีเฟรช");
    if (rememberPurpose) await savePurpose(tx, { payeeName: row.payeeName, address: row.payeeAddress, purpose: row.purpose }, actor.staffName);
  });
}

export async function savePurpose(tx: Tx, input: { payeeName: string; address: string | null; purpose: string }, createdBy: string): Promise<void> {
  const key = { payeeKey: normalizePayee(input.payeeName), addressKey: normalizeAddress(input.address) };
  await tx.accPayeePurpose.upsert({
    where: { payeeKey_addressKey: key },
    create: { ...key, payeeName: input.payeeName, address: input.address?.trim() ?? "", purpose: input.purpose, createdBy },
    update: { purpose: input.purpose, payeeName: input.payeeName },
  });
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
  await transition(id, "DUPLICATE", { status: "PENDING", dedupeKey: `${dedupeKeyOf(row.payeeName, toSatang(row.amount))}#${id}` });
}

export async function restorePayable(id: string): Promise<void> {
  const row = await prisma.accPayable.findUnique({ where: { id }, select: { dedupeKey: true } });
  if (!row) throw new PayableError("ไม่พบรายการ");
  await transition(id, "REJECTED", { status: row.dedupeKey ? "PENDING" : "DUPLICATE", statusNote: null });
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
