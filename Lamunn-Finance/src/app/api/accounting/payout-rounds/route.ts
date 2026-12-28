import { NextRequest } from "next/server";
import { requireDuty } from "@/lib/accounting/payables/access";
import { forbidden, requiredIds, respond } from "@/lib/accounting/payables/http";
import { isIsoDate } from "@/lib/accounting/payables/logic";
import { openRound } from "@/lib/accounting/payables/rounds";
import { PayableError } from "@/lib/accounting/payables/service";

export async function POST(req: NextRequest) {
  const staff = await requireDuty("PAYER");
  if (!staff) return forbidden();
  return respond(async () => {
    const { plannedDate, ids } = await req.json();
    if (!isIsoDate(plannedDate)) throw new PayableError("กรุณาเลือกวันที่ตั้งโอน");
    return { id: await openRound(plannedDate, requiredIds(ids), staff) };
  });
}
