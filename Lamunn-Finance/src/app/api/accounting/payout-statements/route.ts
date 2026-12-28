import { NextRequest } from "next/server";
import { requireDuty } from "@/lib/accounting/payables/access";
import { forbidden, readUpload, respond } from "@/lib/accounting/payables/http";
import { processStatement, rematch, storeStatement } from "@/lib/accounting/payables/statements";

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const staff = await requireDuty("RECONCILER");
  if (!staff) return forbidden();
  return respond(async () => {
    const { data, name } = await readUpload(req);
    return processStatement(await storeStatement(data, name, staff.staffName));
  });
}

/** จับคู่ใหม่จาก statement ที่อ่านไว้แล้ว — ไม่เรียก AI จึงไม่เสียเครดิต */
export async function PATCH() {
  const staff = await requireDuty("RECONCILER");
  if (!staff) return forbidden();
  return respond(rematch);
}
