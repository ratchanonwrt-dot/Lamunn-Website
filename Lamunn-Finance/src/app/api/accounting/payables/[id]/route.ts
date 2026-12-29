import { NextRequest, NextResponse } from "next/server";
import { logActivity } from "@/lib/activityLog";
import { requireSectionApi } from "@/lib/permissions";
import { hasDuty } from "@/lib/accounting/payables/access";
import { forbidden, parseEdit, parseItems, requiredCategory, requiredText, respond } from "@/lib/accounting/payables/http";
import { isMonth, isRentKind } from "@/lib/accounting/payables/rentLogic";
import { approvePayable, confirmNotDuplicate, editPayable, markPaid, PayableError, rejectPayable, restorePayable, setCategory, setRentExtras, setRentKind, setRentTarget } from "@/lib/accounting/payables/service";
import { ACC_PARTNERS_TAG, revalidateAccountingRef } from "@/lib/accounting/refData";
import { resolveUnmatched, type Resolution } from "@/lib/accounting/payables/statements";

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const staff = await requireSectionApi("ACCOUNTING", "edit");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = await req.json();
  const { id } = params;
  // แก้ยอดที่ค้างเป็นงานของคนกระทบยอด ส่วนที่เหลือเป็นงานของผู้อนุมัติ
  if (!(await hasDuty(staff, body.action === "resolve" ? "RECONCILER" : "APPROVER"))) return forbidden();

  return respond(async () => {
    switch (body.action) {
      case "approve":
        if (body.edit) await editPayable(id, parseEdit(body.edit));
        await approvePayable(id, staff, body.rememberPurpose === true ? "vendor+purpose" : body.remember === true && "vendor", typeof body.rentNote === "string" ? body.rentNote.trim().slice(0, 500) || null : null);
        break;
      case "paid":
        await markPaid(id, staff, body.remember === true && "vendor");
        break;
      case "edit":
        await editPayable(id, parseEdit(body.edit ?? {}));
        break;
      case "category":
        await setCategory(id, requiredCategory(body.category), typeof body.itemId === "string" ? body.itemId : undefined);
        break;
      case "rent":
        if (!isMonth(body.month)) throw new PayableError("กรุณาเลือกเดือนของค่าเช่า");
        await setRentTarget(id, requiredText(body.branchId, "สาขา"), body.month);
        break;
      case "rentKind":
        if (!isRentKind(body.kind)) throw new PayableError("กรุณาเลือกแบบของค่าเช่า");
        await setRentKind(id, body.kind);
        break;
      case "rentExtras":
        await setRentExtras(id, parseItems(body.items));
        break;
      case "reject":
        await rejectPayable(id, requiredText(body.note, "เหตุผล"));
        break;
      case "notDuplicate":
        await confirmNotDuplicate(id, staff);
        break;
      case "restore":
        await restorePayable(id);
        break;
      case "resolve": {
        const how = body.how;
        let resolution: Resolution;
        if (how === "pair") resolution = { action: "pair", lineId: requiredText(body.lineId, "รายการเงินออก"), note: requiredText(body.note, "หมายเหตุ") };
        else if (how === "paid" || how === "cancel") resolution = { action: how, note: requiredText(body.note, "หมายเหตุ") };
        else if (how === "requeue") resolution = { action: "requeue" };
        else throw new PayableError("คำสั่งไม่ถูกต้อง");
        await resolveUnmatched(id, resolution, staff);
        break;
      }
      default:
        throw new PayableError("คำสั่งไม่ถูกต้อง");
    }
    // อนุมัติแล้วอาจจำข้อมูลลงทะเบียนคู่ค้า ช่องเลือกคู่ค้าของหน้าบัญชีต้องเห็นรายใหม่
    if (body.action === "approve" || body.action === "paid") revalidateAccountingRef(ACC_PARTNERS_TAG);
    await logActivity({ staffId: staff.staffId, staffName: staff.staffName, action: "UPDATE", entity: "รายการต้องชำระ", summary: `${body.action}${body.how ? `/${body.how}` : ""} ${id}` });
  });
}
