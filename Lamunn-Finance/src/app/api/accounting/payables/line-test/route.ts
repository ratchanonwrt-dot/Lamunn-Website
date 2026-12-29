import { forbidden, respond } from "@/lib/accounting/payables/http";
import { pushToAllRooms } from "@/lib/accounting/payables/line";
import { PayableError } from "@/lib/accounting/payables/service";
import { requireStaff } from "@/lib/requireStaff";

/** ลองส่งเข้าทั้งสองกลุ่มหลังตั้งค่า LINE จะได้ไม่รู้ว่าพังตอนส่งรอบจริง */
export async function POST() {
  if (!(await requireStaff(["SUPER_ADMIN"]))) return forbidden();
  return respond(async () => {
    const error = await pushToAllRooms("ทดสอบระบบตรวจสอบยอดโอน: กลุ่มนี้พร้อมรับแจ้งเตือนแล้ว");
    if (error) throw new PayableError(error);
  });
}
