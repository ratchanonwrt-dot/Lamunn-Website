import { forbidden, respond } from "@/lib/accounting/payables/http";
import { pushToOwner } from "@/lib/accounting/payables/line";
import { PayableError } from "@/lib/accounting/payables/service";
import { requireStaff } from "@/lib/requireStaff";

/** ให้เจ้าของลองส่งข้อความหาตัวเองหลังตั้งค่า LINE จะได้ไม่รู้ว่าพังตอนส่งรอบจริง */
export async function POST() {
  if (!(await requireStaff(["SUPER_ADMIN"]))) return forbidden();
  return respond(async () => {
    const error = await pushToOwner("ทดสอบระบบตรวจสอบยอดโอน: ข้อความนี้ถึงคุณแล้ว ระบบพร้อมแจ้งเตือน");
    if (error) throw new PayableError(error);
  });
}
