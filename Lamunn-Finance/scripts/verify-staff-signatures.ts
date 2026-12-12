import assert from "node:assert/strict";
import {
  MAX_SIGNATURE_PROCESSED_BYTES,
  MAX_SIGNATURE_SOURCE_BYTES,
  validateSignatureImageData,
} from "../src/lib/accounting/signatureImageValidation";

const ONE_PIXEL_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

async function main() {
  assert.ok(validateSignatureImageData(ONE_PIXEL_PNG, MAX_SIGNATURE_SOURCE_BYTES, ["image/png", "image/jpeg"]));
  assert.ok(validateSignatureImageData(ONE_PIXEL_PNG, MAX_SIGNATURE_PROCESSED_BYTES, ["image/png"]));
  assert.equal(validateSignatureImageData("data:text/plain;base64,SGVsbG8=", MAX_SIGNATURE_SOURCE_BYTES, ["image/png"]), null);
  console.log("✓ ตรวจชนิดไฟล์และขนาดข้อมูลภาพลายเซ็นผ่าน");
  if (process.argv.includes("--validation-only")) return;

  const { prisma } = await import("@lamunn/db-finance");

  const staffId = `[test]-signature-${Date.now()}`;
  const createdIds: string[] = [];
  try {
    const first = await prisma.accStaffSignature.create({
      data: {
        staffId,
        originalImageData: ONE_PIXEL_PNG,
        processedImageData: ONE_PIXEL_PNG,
        originalMimeType: "image/png",
        createdBy: staffId,
        createdAt: new Date("2090-01-01T00:00:00.000Z"),
      },
    });
    createdIds.push(first.id);
    await prisma.accStaffSignature.update({ where: { id: first.id }, data: { isActive: false, deactivatedAt: new Date("2090-02-01T00:00:00.000Z") } });
    const second = await prisma.accStaffSignature.create({
      data: {
        staffId,
        originalImageData: ONE_PIXEL_PNG,
        processedImageData: ONE_PIXEL_PNG,
        originalMimeType: "image/png",
        createdBy: staffId,
        createdAt: new Date("2090-02-01T00:00:01.000Z"),
      },
    });
    createdIds.push(second.id);
    const rows = await prisma.accStaffSignature.findMany({ where: { staffId }, orderBy: { createdAt: "asc" } });
    assert.equal(rows.length, 2);
    assert.equal(rows[0].isActive, false, "ลายเซ็นเดิมต้องอยู่เป็นประวัติและไม่ active");
    assert.equal(rows[1].isActive, true, "ลายเซ็นล่าสุดต้อง active");
    console.log("✓ ตรวจการตรวจไฟล์ การเปลี่ยนเวอร์ชัน และประวัติลายเซ็นผ่าน");
  } finally {
    for (const id of createdIds) await prisma.accStaffSignature.delete({ where: { id } }).catch(() => undefined);
    await prisma.$disconnect();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
