import { NextRequest } from "next/server";
import { logActivity } from "@/lib/activityLog";
import { requireDuty } from "@/lib/accounting/payables/access";
import { forbidden, parseBilling, respond } from "@/lib/accounting/payables/http";
import { savePartnerBilling } from "@/lib/accounting/payables/service";
import { ACC_PARTNERS_TAG, revalidateAccountingRef } from "@/lib/accounting/refData";

/** แยกจากการแก้ชื่อ/ที่อยู่คู่ค้า เพราะเลขบัญชีนี้ถูกเติมลงบิลที่จะโอนจริง จึงให้แก้ได้เฉพาะผู้อนุมัติบิล */
export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  const staff = await requireDuty("APPROVER");
  if (!staff) return forbidden();
  return respond(async () => {
    const billing = parseBilling(await req.json());
    const { name } = await savePartnerBilling(params.id, billing);
    revalidateAccountingRef(ACC_PARTNERS_TAG);
    // ต้องย้อนดูได้ว่าใครเปลี่ยนเลขบัญชีเป็นอะไร
    await logActivity({ staffId: staff.staffId, staffName: staff.staffName, action: "UPDATE", entity: "คู่ค้า (ตรวจบิล)", summary: `${name} · ${billing.bankName ?? ""} ${billing.bankAccountNo ?? "ไม่มีเลขบัญชี"}` });
  });
}
