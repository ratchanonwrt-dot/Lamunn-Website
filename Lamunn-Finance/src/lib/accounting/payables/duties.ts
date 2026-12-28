import { prisma, type AccPayableDutyType } from "@lamunn/db-finance";
import type { Role } from "@/lib/requireStaff";

/** แยกจาก access.ts ที่ผูกกับ session ของ Next เพื่อให้สคริปต์ทดสอบเรียกได้ตรงๆ */

export interface DutyInfo {
  /** ผู้ใช้คนนี้ทำหน้าที่นี้ได้ */
  mine: boolean;
  /** ชื่อคนที่ได้รับมอบหมาย ว่าง = ยังไม่กำหนด */
  names: string[];
}

/** หน้าที่ทั้งสามขั้นตอน ใช้ทั้งตรวจสิทธิ์และบอกบนหน้าจอว่าขั้นไหนเป็นงานของใคร
 * ยังไม่กำหนดใครเลย = ทุกคนที่แก้ไขระบบบัญชีได้ทำได้ เพื่อให้เริ่มใช้งานได้ก่อนตั้งค่า */
export async function getDuties(actor: { staffId: string; role: Role }): Promise<Record<AccPayableDutyType, DutyInfo>> {
  const rows = await prisma.accPayableDuty.findMany({ select: { staffId: true, duty: true } });
  // นับเฉพาะคนที่ยังใช้งานอยู่ ไม่งั้นพนักงานลาออกแล้วขั้นนั้นจะไม่มีใครทำได้เลย
  const staff = await prisma.staffUser.findMany({
    where: { id: { in: rows.map((r) => r.staffId) }, isActive: true },
    select: { id: true, name: true },
  });
  const info = (duty: AccPayableDutyType): DutyInfo => {
    const assigned = staff.filter((s) => rows.some((r) => r.duty === duty && r.staffId === s.id));
    return {
      mine: actor.role === "SUPER_ADMIN" || assigned.length === 0 || assigned.some((s) => s.id === actor.staffId),
      names: assigned.map((s) => s.name),
    };
  };
  return { APPROVER: info("APPROVER"), PAYER: info("PAYER"), RECONCILER: info("RECONCILER") };
}
