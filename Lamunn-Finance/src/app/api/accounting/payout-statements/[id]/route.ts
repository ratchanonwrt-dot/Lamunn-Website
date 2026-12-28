import { NextRequest } from "next/server";
import { requireDuty } from "@/lib/accounting/payables/access";
import { forbidden, respond } from "@/lib/accounting/payables/http";
import { PayableError } from "@/lib/accounting/payables/service";
import { processStatement, resendStatementNotice } from "@/lib/accounting/payables/statements";

export const maxDuration = 60;

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const staff = await requireDuty("RECONCILER");
  if (!staff) return forbidden();
  return respond(async () => {
    const { action } = await req.json();
    if (action === "retry") return processStatement(params.id);
    if (action === "notify") return { lineError: await resendStatementNotice(params.id) };
    throw new PayableError("คำสั่งไม่ถูกต้อง");
  });
}
