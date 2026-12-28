import { prisma } from "@lamunn/db-finance";
import { toSatang } from "../money";
import { pushToTeam } from "./line";
import { billTiming, morningNotice, todayTH } from "./logic";
import { checkRents, NOT_RENT_WHERE, RENT_WHERE } from "./rent";
import { payableCounts } from "./service";

const iso = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;

/** สรุปงานเช้าให้ทีมบัญชี: Milk รู้ว่ามีบิลให้ตรวจ และ Reiko รู้ว่าวันนี้เป็นวันโอน */
export async function sendMorningNotice(today = todayTH()): Promise<{ sent: boolean; error: string | null }> {
  const [counts, pending, rents, approved] = await Promise.all([
    payableCounts(),
    prisma.accPayable.findMany({ where: { status: "PENDING", ...NOT_RENT_WHERE }, select: { createdAt: true, dueDate: true } }),
    prisma.accPayable.findMany({ where: { status: "PENDING", ...RENT_WHERE }, include: { items: true } }),
    prisma.accPayable.findMany({ where: { status: { in: ["APPROVED", "IN_ROUND"] } }, select: { amount: true, whtAmount: true } }),
  ]);
  const text = morningNotice({
    today,
    toReview: counts.pending,
    late: pending.filter((p) => billTiming({ arrivedOn: todayTH(p.createdAt), dueDate: iso(p.dueDate), today }).level === "late").length,
    rent: { waiting: rents.length, mismatched: Array.from((await checkRents(rents)).values()).filter((r) => r.state === "over" || r.state === "under").length },
    duplicate: counts.duplicate,
    failed: counts.failed,
    toPay: { count: approved.length, satang: approved.reduce((sum, p) => sum + toSatang(p.amount) - toSatang(p.whtAmount), 0) },
    waitingStatement: counts.sent,
  });
  if (!text) return { sent: false, error: null };
  const error = await pushToTeam(text);
  return { sent: !error, error };
}
