import { prisma } from "@lamunn/db-finance";

export async function getStaffSignatureForDocument(staffId: string | null | undefined, signedAt?: Date | null) {
  if (!staffId) return null;
  const [historicalSignature, activeSignature, staff] = await Promise.all([
    prisma.accStaffSignature.findFirst({
      where: {
        staffId,
        ...(signedAt ? { createdAt: { lte: signedAt } } : { isActive: true }),
      },
      orderBy: { createdAt: "desc" },
      select: { processedImageData: true, createdAt: true },
    }),
    signedAt ? prisma.accStaffSignature.findFirst({
      where: { staffId, isActive: true },
      orderBy: { createdAt: "desc" },
      select: { processedImageData: true, createdAt: true },
    }) : null,
    prisma.staffUser.findUnique({ where: { id: staffId }, select: { name: true } }),
  ]);
  // เอกสารเก่ากว่าการเริ่มใช้ลายเซ็นต้องพิมพ์ได้ด้วย จึง fallback ไปลายเซ็นปัจจุบัน
  // แต่เมื่อมีลายเซ็นในช่วงเวลานั้นแล้ว จะตรึงใช้เวอร์ชันตามวันผ่านรายการ
  const signature = historicalSignature ?? activeSignature;
  if (!signature || !staff) return null;
  return { imageData: signature.processedImageData, signerName: staff.name, signatureCreatedAt: signature.createdAt };
}
