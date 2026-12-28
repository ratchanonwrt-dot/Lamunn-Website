import type { AccPayableDutyType } from "@lamunn/db-finance";
import { requireSectionApi } from "@/lib/permissions";
import type { Role } from "@/lib/requireStaff";
import { getDuties } from "./duties";

export interface PayableActor {
  staffId: string;
  staffName: string;
  role: Role;
}

export async function hasDuty(actor: { staffId: string; role: Role }, duty: AccPayableDutyType): Promise<boolean> {
  return (await getDuties(actor))[duty].mine;
}

/** คืน null เมื่อไม่มีสิทธิ์ — ตรวจทั้งสิทธิ์ระบบบัญชีและหน้าที่รายคน */
export async function requireDuty(duty: AccPayableDutyType): Promise<PayableActor | null> {
  const staff = await requireSectionApi("ACCOUNTING", "edit");
  return staff && (await hasDuty(staff, duty)) ? staff : null;
}
