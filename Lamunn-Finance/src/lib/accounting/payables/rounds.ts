import { prisma } from "@lamunn/db-finance";
import { toSatang } from "../money";
import type { PayableActor } from "./access";
import { pushToAccounting } from "./line";
import { roundNotice } from "./logic";
import { PayableError, type Tx } from "./service";

/** จองแถวของรอบก่อนแก้รายการข้างใน — กันอีกคนกดส่งรอบพอดีกับที่กำลังเพิ่ม/ติ๊กรายการ */
async function lockOpenRound(tx: Tx, roundId: string): Promise<void> {
  const locked = await tx.accPayoutRound.updateMany({ where: { id: roundId, status: "OPEN" }, data: { updatedAt: new Date() } });
  if (locked.count === 0) throw new PayableError("รอบนี้ส่งไปแล้วหรือถูกยกเลิก กรุณารีเฟรช");
}

async function putInRound(tx: Tx, roundId: string, ids: string[]): Promise<void> {
  const unique = Array.from(new Set(ids));
  const moved = await tx.accPayable.updateMany({
    where: { id: { in: unique }, status: "APPROVED" },
    data: { status: "IN_ROUND", roundId, tickedAt: null, tickedBy: null, statusNote: null },
  });
  if (moved.count !== unique.length) throw new PayableError("บางรายการถูกย้ายไปแล้ว กรุณารีเฟรชแล้วเลือกใหม่");
}

export async function openRound(plannedDate: string, ids: string[], actor: PayableActor): Promise<string> {
  if (ids.length === 0) throw new PayableError("กรุณาเลือกอย่างน้อย 1 รายการ");
  return prisma.$transaction(async (tx) => {
    const round = await tx.accPayoutRound.create({ data: { plannedDate: new Date(`${plannedDate}T00:00:00.000Z`), createdBy: actor.staffName } });
    await putInRound(tx, round.id, ids);
    return round.id;
  });
}

export async function addToRound(roundId: string, ids: string[]): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await lockOpenRound(tx, roundId);
    await putInRound(tx, roundId, ids);
  });
}

export async function removeFromRound(roundId: string, payableId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await lockOpenRound(tx, roundId);
    await tx.accPayable.updateMany({
      where: { id: payableId, roundId, status: "IN_ROUND" },
      data: { status: "APPROVED", roundId: null, tickedAt: null, tickedBy: null },
    });
    // เอารายการสุดท้ายออก = ยกเลิกรอบ ไม่ปล่อยรอบว่างค้างในหน้าจอ
    if ((await tx.accPayable.count({ where: { roundId } })) === 0) await tx.accPayoutRound.delete({ where: { id: roundId } });
  });
}

export async function tickPayable(roundId: string, payableId: string, ticked: boolean, actor: PayableActor): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await lockOpenRound(tx, roundId);
    const row = await tx.accPayable.findFirst({ where: { id: payableId, roundId, status: "IN_ROUND" }, select: { approvedById: true } });
    if (!row) throw new PayableError("ไม่พบรายการในรอบนี้");
    // คนอนุมัติกับคนโอนต้องเป็นคนละคน (เจ้าของ/ผู้ดูแลสูงสุดยกเว้นได้)
    if (ticked && row.approvedById === actor.staffId && actor.role !== "SUPER_ADMIN") {
      throw new PayableError("รายการนี้คุณเป็นผู้อนุมัติ ต้องให้การเงินอีกคนเป็นผู้ตั้งโอน");
    }
    await tx.accPayable.update({
      where: { id: payableId },
      data: { tickedAt: ticked ? new Date() : null, tickedBy: ticked ? actor.staffName : null },
    });
  });
}

export async function submitRound(roundId: string, actor: PayableActor): Promise<{ lineError: string | null }> {
  await prisma.$transaction(async (tx) => {
    await lockOpenRound(tx, roundId);
    const items = await tx.accPayable.findMany({ where: { roundId, status: "IN_ROUND" }, select: { tickedAt: true } });
    const left = items.filter((i) => !i.tickedAt).length;
    if (items.length === 0) throw new PayableError("รอบนี้ไม่มีรายการ");
    if (left > 0) throw new PayableError(`ยังติ๊กไม่ครบ เหลืออีก ${left} รายการ`);
    await tx.accPayable.updateMany({ where: { roundId, status: "IN_ROUND" }, data: { status: "SENT" } });
    await tx.accPayoutRound.update({
      where: { id: roundId },
      data: { status: "SUBMITTED", submittedAt: new Date(), submittedBy: actor.staffName, submittedById: actor.staffId },
    });
  });
  return { lineError: await notifyRound(roundId) };
}

/** แยกจาก submitRound เพื่อให้กดส่ง LINE ซ้ำได้โดยไม่ต้องย้อนรอบ */
export async function notifyRound(roundId: string): Promise<string | null> {
  const round = await prisma.accPayoutRound.findUnique({
    where: { id: roundId },
    include: { payables: { orderBy: { payeeName: "asc" }, include: { items: { orderBy: { seq: "asc" } } } } },
  });
  if (!round || round.status !== "SUBMITTED") throw new PayableError("รอบนี้ยังไม่ได้ส่ง");
  const text = roundNotice(
    round.plannedDate.toISOString().slice(0, 10),
    round.payables.map((p) => ({
      payeeName: p.payeeName,
      purpose: p.purpose,
      netSatang: toSatang(p.amount) - toSatang(p.whtAmount),
      note: toSatang(p.whtAmount) > 0 ? "หักภาษี ณ ที่จ่ายแล้ว" : null,
      details: p.items.map((i) => ({ text: i.description, satang: toSatang(i.amount) })),
    }))
  );
  const error = await pushToAccounting(text);
  await prisma.accPayoutRound.update({ where: { id: roundId }, data: { lineStatus: error ? "FAILED" : "SENT", lineError: error } });
  return error;
}
