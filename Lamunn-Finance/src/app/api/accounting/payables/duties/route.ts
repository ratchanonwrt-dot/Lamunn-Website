import { NextRequest } from "next/server";
import { prisma } from "@lamunn/db-finance";
import { logActivity } from "@/lib/activityLog";
import { requireStaff } from "@/lib/requireStaff";
import { forbidden, respond } from "@/lib/accounting/payables/http";
import { PayableError } from "@/lib/accounting/payables/service";

/** กำหนดว่าใครอนุมัติ/ใครตั้งโอน — เฉพาะผู้ดูแลสูงสุด ไม่งั้นคนโอนจะตั้งตัวเองเป็นผู้อนุมัติได้ */
export async function PUT(req: NextRequest) {
  const staff = await requireStaff(["SUPER_ADMIN"]);
  if (!staff) return forbidden();
  return respond(async () => {
    const { staffId, duty, enabled } = await req.json();
    if (typeof staffId !== "string" || !["APPROVER", "PAYER", "RECONCILER"].includes(duty)) throw new PayableError("ข้อมูลไม่ถูกต้อง");
    const target = await prisma.staffUser.findUnique({ where: { id: staffId }, select: { name: true } });
    if (!target) throw new PayableError("ไม่พบพนักงานคนนี้");
    if (enabled) {
      await prisma.accPayableDuty.upsert({ where: { staffId_duty: { staffId, duty } }, create: { staffId, duty }, update: {} });
    } else {
      await prisma.accPayableDuty.deleteMany({ where: { staffId, duty } });
    }
    await logActivity({ staffId: staff.staffId, staffName: staff.staffName, action: "UPDATE", entity: "หน้าที่ตั้งโอน", summary: `${enabled ? "เพิ่ม" : "ถอด"} ${duty} ของ ${target.name}` });
  });
}
