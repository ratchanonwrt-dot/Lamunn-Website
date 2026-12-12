import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@lamunn/db-finance";
import { requireStaff } from "@/lib/requireStaff";
import { logActivity } from "@/lib/activityLog";
import {
  MAX_SIGNATURE_PROCESSED_BYTES,
  MAX_SIGNATURE_SOURCE_BYTES,
  validateSignatureImageData,
} from "@/lib/accounting/signatureImageValidation";

async function authorizeTarget(staffId: string) {
  const actor = await requireStaff(["SUPER_ADMIN"]);
  if (!actor) return { error: NextResponse.json({ error: "unauthorized" }, { status: 401 }) };
  const target = await prisma.staffUser.findUnique({ where: { id: staffId }, select: { id: true, name: true, email: true } });
  if (!target) return { error: NextResponse.json({ error: "ไม่พบผู้ใช้งาน" }, { status: 404 }) };
  return { actor, target };
}

export async function GET(_req: NextRequest, { params }: { params: { staffId: string } }) {
  const auth = await authorizeTarget(params.staffId);
  if ("error" in auth) return auth.error;
  const signatures = await prisma.accStaffSignature.findMany({
    where: { staffId: params.staffId },
    orderBy: { createdAt: "desc" },
    select: { id: true, processedImageData: true, isActive: true, createdAt: true, deactivatedAt: true },
  });
  return NextResponse.json({ signatures });
}

export async function POST(req: NextRequest, { params }: { params: { staffId: string } }) {
  const auth = await authorizeTarget(params.staffId);
  if ("error" in auth) return auth.error;
  const body = await req.json().catch(() => null);
  const original = validateSignatureImageData(body?.originalImageData, MAX_SIGNATURE_SOURCE_BYTES, ["image/png", "image/jpeg"]);
  const processed = validateSignatureImageData(body?.processedImageData, MAX_SIGNATURE_PROCESSED_BYTES, ["image/png"]);
  if (!original || !processed) {
    return NextResponse.json({ error: "ไฟล์ลายเซ็นไม่ถูกต้องหรือมีขนาดใหญ่เกินกำหนด" }, { status: 400 });
  }

  const signature = await prisma.$transaction(async (tx) => {
    const now = new Date();
    await tx.accStaffSignature.updateMany({
      where: { staffId: params.staffId, isActive: true },
      data: { isActive: false, deactivatedAt: now },
    });
    return tx.accStaffSignature.create({
      data: {
        staffId: params.staffId,
        originalImageData: body.originalImageData,
        processedImageData: body.processedImageData,
        originalMimeType: original.mimeType,
        createdBy: auth.actor.staffId,
      },
      select: { id: true, processedImageData: true, isActive: true, createdAt: true },
    });
  });

  await logActivity({
    staffId: auth.actor.staffId,
    staffName: auth.actor.staffName,
    action: "UPDATE",
    entity: "StaffSignature",
    summary: `อัปโหลดลายเซ็นอิเล็กทรอนิกส์ของ ${auth.target.name} (${auth.target.email})`,
  });
  return NextResponse.json({ signature });
}

export async function DELETE(_req: NextRequest, { params }: { params: { staffId: string } }) {
  const auth = await authorizeTarget(params.staffId);
  if ("error" in auth) return auth.error;
  await prisma.accStaffSignature.updateMany({
    where: { staffId: params.staffId, isActive: true },
    data: { isActive: false, deactivatedAt: new Date() },
  });
  await logActivity({
    staffId: auth.actor.staffId,
    staffName: auth.actor.staffName,
    action: "DELETE",
    entity: "StaffSignature",
    summary: `นำลายเซ็นอิเล็กทรอนิกส์ของ ${auth.target.name} (${auth.target.email}) ออกจากการใช้งาน`,
  });
  return NextResponse.json({ ok: true });
}
