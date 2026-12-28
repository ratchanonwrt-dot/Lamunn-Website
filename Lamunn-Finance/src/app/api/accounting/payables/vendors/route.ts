import { NextRequest } from "next/server";
import { prisma } from "@lamunn/db-finance";
import { logActivity } from "@/lib/activityLog";
import { requireDuty, type PayableActor } from "@/lib/accounting/payables/access";
import { forbidden, parseVendor, requiredText, respond } from "@/lib/accounting/payables/http";
import { saveVendor } from "@/lib/accounting/payables/service";

/** เลขบัญชีในสมุดคู่ค้าถูกใช้เติมลงบิล จึงต้องย้อนดูได้ว่าใครเปลี่ยนเป็นเลขอะไร */
const log = (staff: PayableActor, action: "CREATE" | "UPDATE" | "DELETE", summary: string) =>
  logActivity({ staffId: staff.staffId, staffName: staff.staffName, action, entity: "คู่ค้ารับโอน", summary });

async function save(req: NextRequest, editing: boolean) {
  const staff = await requireDuty("APPROVER");
  if (!staff) return forbidden();
  return respond(async () => {
    const body = await req.json();
    const vendor = parseVendor(body);
    await saveVendor(vendor, staff.staffName, editing ? requiredText(body.id, "รายการ") : undefined);
    await log(staff, editing ? "UPDATE" : "CREATE", `${vendor.name} · ${vendor.bankName ?? ""} ${vendor.bankAccountNo ?? "ไม่มีเลขบัญชี"}`);
  });
}
export const POST = (req: NextRequest) => save(req, false);
export const PUT = (req: NextRequest) => save(req, true);

export async function DELETE(req: NextRequest) {
  const staff = await requireDuty("APPROVER");
  if (!staff) return forbidden();
  return respond(async () => {
    const id = requiredText((await req.json()).id, "รายการ");
    const vendor = await prisma.accPayableVendor.findUnique({ where: { id }, select: { name: true } });
    if (!vendor) return;
    await prisma.accPayableVendor.deleteMany({ where: { id } });
    await log(staff, "DELETE", vendor.name);
  });
}
