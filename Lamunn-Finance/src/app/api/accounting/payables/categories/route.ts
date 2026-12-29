import { NextRequest } from "next/server";
import { logActivity } from "@/lib/activityLog";
import { requireDuty } from "@/lib/accounting/payables/access";
import { addCategory, editCategory, removeCategory, restoreCategory } from "@/lib/accounting/payables/categoryStore";
import { forbidden, requiredText, respond } from "@/lib/accounting/payables/http";

type Body = Record<string, unknown>;
const input = (body: Body) => ({ label: requiredText(body.label, "ชื่อหมวด", 100), groupKey: requiredText(body.groupKey, "กลุ่ม") });
const keyOf = (body: Body) => requiredText(body.key, "หมวด");

/** หมวดมีผลกับหน้าสรุปย้อนหลังทุกเดือน จึงต้องดูได้ว่าใครแก้อะไร */
async function handle(req: NextRequest, action: "CREATE" | "UPDATE" | "DELETE", work: (body: Body) => Promise<unknown>) {
  const staff = await requireDuty("APPROVER");
  if (!staff) return forbidden();
  return respond(async () => {
    const body = (await req.json()) as Body;
    const result = await work(body);
    await logActivity({ staffId: staff.staffId, staffName: staff.staffName, action, entity: "หมวดค่าใช้จ่าย", summary: [body.key, body.groupKey, body.label, body.restore && "นำกลับมาใช้"].filter(Boolean).join(" · ") });
    return { ok: true, result };
  });
}

export const POST = (req: NextRequest) => handle(req, "CREATE", (body) => addCategory(input(body)));
export const PATCH = (req: NextRequest) => handle(req, "UPDATE", (body) => (body.restore === true ? restoreCategory(keyOf(body)) : editCategory(keyOf(body), input(body))));
export const DELETE = (req: NextRequest) => handle(req, "DELETE", (body) => removeCategory(keyOf(body)));
