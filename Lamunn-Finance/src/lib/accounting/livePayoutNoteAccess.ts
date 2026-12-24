import { prisma } from "@lamunn/db-finance";

export async function canEditLivePayoutNote(staff: { staffId: string; role: string }) {
  if (staff.role === "SUPER_ADMIN") return true;

  // ใช้รหัสบัญชีที่เข้าสู่ระบบ และไม่ให้สิทธิ์จากชื่อที่มีเจ้าของมากกว่าหนึ่งบัญชี
  const candidates = await prisma.staffUser.findMany({
    where: { isActive: true, name: { equals: "Yim", mode: "insensitive" } },
    select: { id: true },
    take: 2,
  });
  return candidates.length === 1 && candidates[0].id === staff.staffId;
}
