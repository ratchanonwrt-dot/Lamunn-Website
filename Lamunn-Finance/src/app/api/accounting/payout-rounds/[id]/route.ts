import { NextRequest } from "next/server";
import { logActivity } from "@/lib/activityLog";
import { requireDuty } from "@/lib/accounting/payables/access";
import { forbidden, requiredIds, requiredText, respond } from "@/lib/accounting/payables/http";
import { addToRound, notifyRound, removeFromRound, submitRound, tickPayable } from "@/lib/accounting/payables/rounds";
import { PayableError } from "@/lib/accounting/payables/service";

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const staff = await requireDuty("PAYER");
  if (!staff) return forbidden();
  return respond(async () => {
    const body = await req.json();
    switch (body.action) {
      case "tick":
        return void (await tickPayable(params.id, requiredText(body.payableId, "รายการ"), body.ticked === true, staff));
      case "add":
        return void (await addToRound(params.id, requiredIds(body.ids)));
      case "remove":
        return void (await removeFromRound(params.id, requiredText(body.payableId, "รายการ")));
      case "notify":
        return { lineError: await notifyRound(params.id) };
      case "submit": {
        const result = await submitRound(params.id, staff);
        await logActivity({ staffId: staff.staffId, staffName: staff.staffName, action: "UPDATE", entity: "รอบตั้งโอน", summary: `ส่งรอบ ${params.id}` });
        return result;
      }
      default:
        throw new PayableError("คำสั่งไม่ถูกต้อง");
    }
  });
}
