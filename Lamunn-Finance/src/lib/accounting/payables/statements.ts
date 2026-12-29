import { createHash } from "node:crypto";
import { prisma } from "@lamunn/db-finance";
import { toBaht, toSatang } from "../money";
import type { PayableActor } from "./access";
import { extractStatement, sniffMime, type ExtractedStatement } from "./claude";
import { pushToAccounting, pushToAllRooms } from "./line";
import { matchTransfers, normalizePayee, statementNotice } from "./logic";
import { PayableError, type Tx } from "./service";

const STALE_LOCK_MS = 3 * 60_000;
const iso = (date: Date) => date.toISOString().slice(0, 10);

/** ทุกงานที่จับคู่ต้องเข้าคิวเดียวกัน ไม่งั้น statement สองไฟล์พร้อมกันอาจใช้เงินออกบรรทัดเดียวยืนยันสองรายการ */
const lockMatching = (tx: Tx) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('acc_payable_matching'))`;

export async function storeStatement(data: Buffer, fileName: string, createdBy: string): Promise<string> {
  const fileHash = createHash("sha256").update(data).digest("hex");
  const existing = await prisma.accPayoutStatement.findUnique({ where: { fileHash }, select: { id: true, status: true } });
  if (existing?.status === "DONE") throw new PayableError("ไฟล์นี้เคยอัปโหลดและตรวจแล้ว");
  if (existing) return existing.id;
  const kind = sniffMime(data);
  const mimeType = kind === "xlsx" ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : kind ?? "text/csv";
  if (!kind && !/\.(csv|txt)$/i.test(fileName)) throw new PayableError("รองรับไฟล์ PDF, JPG, PNG, XLSX และ CSV");
  const row = await prisma.accPayoutStatement.create({ data: { fileName: fileName.slice(0, 255), mimeType, fileHash, data, createdBy }, select: { id: true } });
  return row.id;
}

const repeatKey = (line: { date: string; satang: number; balanceSatang: number | null }) => `${line.date}|${line.satang}|${line.balanceSatang ?? "-"}`;

/** statement ช่วงซ้อนกันมีบรรทัดเดิมซ้ำ — นับจำนวนครั้งต่อวัน/ยอด/ยอดคงเหลือ แล้วรับเฉพาะส่วนที่เกินจากที่เคยเก็บ */
async function findRepeats(tx: Tx, extracted: ExtractedStatement): Promise<boolean[]> {
  const dates = extracted.lines.map((l) => l.date).sort();
  if (dates.length === 0) return [];
  const stored = await tx.accPayoutStatementLine.findMany({
    where: { isRepeat: false, txnDate: { gte: new Date(dates[0]), lte: new Date(dates[dates.length - 1]) } },
    select: { txnDate: true, amount: true, balanceAfter: true },
  });
  const seen = new Map<string, number>();
  for (const line of stored) {
    const key = repeatKey({ date: iso(line.txnDate), satang: toSatang(line.amount), balanceSatang: line.balanceAfter === null ? null : toSatang(line.balanceAfter) });
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  return extracted.lines.map((line) => {
    const left = seen.get(repeatKey(line)) ?? 0;
    if (left > 0) seen.set(repeatKey(line), left - 1);
    return left > 0;
  });
}

/** จับคู่ทุกรายการที่ยังไม่พิสูจน์กับเงินออกทุกบรรทัดที่ยังไม่ถูกใช้ (ไม่จำกัดเฉพาะไฟล์ล่าสุด)
 * เพราะรอบอาจถูกกดส่งหลังอัปโหลด statement และรายการค้างเก่าอาจเพิ่งโอนออกในไฟล์ใหม่ */
export async function runMatching(tx: Tx): Promise<{ paidIds: string[]; unmatchedIds: string[] }> {
  const items = await tx.accPayable.findMany({ where: { status: { in: ["SENT", "UNMATCHED"] }, roundId: { not: null } }, include: { round: true } });
  if (items.length === 0) return { paidIds: [], unmatchedIds: [] };
  const [lines, periods] = await Promise.all([
    tx.accPayoutStatementLine.findMany({ where: { isRepeat: false, payables: { none: {} } } }),
    tx.accPayoutStatement.findMany({ where: { status: "DONE" }, select: { periodFrom: true, periodTo: true } }),
  ]);
  const { matches, hints } = matchTransfers(
    items.map((p) => ({
      id: p.id,
      roundId: p.roundId!,
      payeeKey: p.payeeKey || normalizePayee(p.payeeName),
      bankAccountNo: p.bankAccountNo,
      netSatang: toSatang(p.amount) - toSatang(p.whtAmount),
      plannedDate: iso(p.round!.plannedDate),
    })),
    lines.map((l) => ({ id: l.id, date: iso(l.txnDate), satang: toSatang(l.amount), description: l.description, counterparty: l.counterparty, accountHint: l.accountHint }))
  );
  for (const match of matches) {
    await tx.accPayable.update({ where: { id: match.itemId }, data: { status: "PAID", statementLineId: match.lineId, statusNote: match.note } });
  }
  const paidIds = matches.map((m) => m.itemId);
  const unmatchedIds: string[] = [];
  for (const item of items) {
    if (paidIds.includes(item.id)) continue;
    // ฟ้องว่าไม่ได้โอนเฉพาะเมื่อมี statement ที่ครอบคลุมวันตั้งโอนจริง
    const planned = item.round!.plannedDate;
    if (!periods.some((p) => p.periodFrom && p.periodTo && p.periodFrom <= planned && planned <= p.periodTo)) continue;
    unmatchedIds.push(item.id);
    await tx.accPayable.update({ where: { id: item.id }, data: { status: "UNMATCHED", statusNote: hints[item.id] ?? "ไม่พบเงินออกยอดนี้ใน statement" } });
  }
  return { paidIds, unmatchedIds };
}

export async function processStatement(
  id: string,
  extractor: (data: Buffer, fileName: string) => Promise<ExtractedStatement> = extractStatement
): Promise<{ paid: number; unmatched: number; lineError: string | null }> {
  const lockedAt = new Date();
  const claimed = await prisma.accPayoutStatement.updateMany({
    where: { id, OR: [{ status: { in: ["QUEUED", "FAILED"] } }, { status: "PROCESSING", lockedAt: { lt: new Date(Date.now() - STALE_LOCK_MS) } }] },
    data: { status: "PROCESSING", lockedAt, errorMessage: null },
  });
  if (claimed.count === 0) throw new PayableError("ไฟล์นี้กำลังตรวจอยู่หรือตรวจเสร็จแล้ว");
  const statement = await prisma.accPayoutStatement.findUniqueOrThrow({ where: { id } });
  let result: { paidIds: string[]; unmatchedIds: string[] };
  let warnings: string[];
  try {
    const extracted = await extractor(Buffer.from(statement.data), statement.fileName);
    warnings = extracted.warnings;
    result = await prisma.$transaction(async (tx) => {
      await lockMatching(tx);
      const closed = await tx.accPayoutStatement.updateMany({
        where: { id, status: "PROCESSING", lockedAt: statement.lockedAt },
        data: { status: "DONE", lockedAt: null, periodFrom: new Date(extracted.periodFrom), periodTo: new Date(extracted.periodTo), warnings: extracted.warnings },
      });
      if (closed.count === 0) throw new PayableError("ไฟล์นี้ถูกตรวจโดยอีกคำสั่งหนึ่งแล้ว");
      const repeats = await findRepeats(tx, extracted);
      await tx.accPayoutStatementLine.createMany({
        data: extracted.lines.map((line, index) => ({
          statementId: id,
          seq: index + 1,
          txnDate: new Date(line.date),
          amount: toBaht(line.satang),
          balanceAfter: line.balanceSatang === null ? null : toBaht(line.balanceSatang),
          description: line.description,
          counterparty: line.counterparty,
          accountHint: line.accountHint,
          isRepeat: repeats[index],
        })),
      });
      return runMatching(tx);
    }, { timeout: 30_000 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "อ่าน statement ไม่สำเร็จ";
    await prisma.accPayoutStatement.updateMany({
      where: { id, status: "PROCESSING", lockedAt: statement.lockedAt },
      data: { status: "FAILED", errorMessage: message.slice(0, 500), lockedAt: null },
    });
    throw new PayableError(message);
  }
  const lineError = await notifyStatement(id, result.paidIds.length, warnings);
  return { paid: result.paidIds.length, unmatched: result.unmatchedIds.length, lineError };
}

/** ถามถึงทุกยอดที่ค้างอยู่ตอนนี้ (รวมที่ค้างจากไฟล์ก่อน) เพราะคำถามคือ "มียอดไหนยังไม่โอน"
 * โอนไม่ครบ จัดซื้อต้องรู้ด้วยเพราะเป็นคนคุยกับคู่ค้า ส่วนโอนครบแจ้งแค่บัญชี */
export async function notifyStatement(id: string, paid: number, warnings: string[]): Promise<string | null> {
  const [statement, unmatched] = await Promise.all([
    prisma.accPayoutStatement.findUniqueOrThrow({ where: { id }, select: { fileName: true } }),
    prisma.accPayable.findMany({ where: { status: "UNMATCHED" }, orderBy: { payeeName: "asc" } }),
  ]);
  const notify = unmatched.length ? pushToAllRooms : pushToAccounting;
  const error = await notify(
    statementNotice({
      fileName: statement.fileName,
      paid,
      warnings,
      unmatched: unmatched.map((p) => ({ payeeName: p.payeeName, purpose: p.purpose, netSatang: toSatang(p.amount) - toSatang(p.whtAmount), note: p.statusNote })),
    })
  );
  await prisma.accPayoutStatement.update({ where: { id }, data: { lineStatus: error ? "FAILED" : "SENT", lineError: error } });
  return error;
}

export async function resendStatementNotice(id: string): Promise<string | null> {
  const statement = await prisma.accPayoutStatement.findUnique({ where: { id }, include: { lines: { include: { _count: { select: { payables: true } } } } } });
  if (!statement || statement.status !== "DONE") throw new PayableError("ไฟล์นี้ยังตรวจไม่เสร็จ");
  return notifyStatement(id, statement.lines.reduce((sum, l) => sum + l._count.payables, 0), statement.warnings);
}

export async function rematch(): Promise<{ paid: number; unmatched: number }> {
  return prisma.$transaction(async (tx) => {
    await lockMatching(tx);
    const result = await runMatching(tx);
    return { paid: result.paidIds.length, unmatched: result.unmatchedIds.length };
  }, { timeout: 30_000 });
}

// ---------- พนักงานแก้ยอดที่ค้าง ----------

export type Resolution =
  | { action: "pair"; lineId: string; note: string }
  | { action: "paid"; note: string }
  | { action: "requeue" }
  | { action: "cancel"; note: string };

export async function resolveUnmatched(id: string, resolution: Resolution, actor: PayableActor): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await lockMatching(tx);
    const by = `โดย ${actor.staffName}`;
    let data;
    if (resolution.action === "pair") {
      const line = await tx.accPayoutStatementLine.findFirst({ where: { id: resolution.lineId, isRepeat: false, payables: { none: {} } }, select: { id: true } });
      if (!line) throw new PayableError("เงินออกบรรทัดนี้ถูกใช้ยืนยันรายการอื่นไปแล้ว");
      data = { status: "PAID" as const, statementLineId: line.id, statusNote: `จับคู่เอง: ${resolution.note} (${by})` };
    } else if (resolution.action === "paid") {
      data = { status: "PAID" as const, statusNote: `ยืนยันเอง: ${resolution.note} (${by})` };
    } else if (resolution.action === "requeue") {
      data = { status: "APPROVED" as const, roundId: null, tickedAt: null, tickedBy: null, statusNote: `ย้ายมารอบใหม่เพราะยังไม่ได้โอน (${by})` };
    } else {
      data = { status: "REJECTED" as const, statusNote: `ยกเลิก: ${resolution.note} (${by})` };
    }
    const result = await tx.accPayable.updateMany({ where: { id, status: "UNMATCHED" }, data });
    if (result.count === 0) throw new PayableError("รายการนี้ถูกแก้ไปแล้ว กรุณารีเฟรช");
  });
}
