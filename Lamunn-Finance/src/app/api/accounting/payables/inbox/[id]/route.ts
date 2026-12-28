import { NextResponse } from "next/server";
import { prisma } from "@lamunn/db-finance";
import { logActivity } from "@/lib/activityLog";
import { requireSectionApi } from "@/lib/permissions";
import { requiredText, respond } from "@/lib/accounting/payables/http";
import { PayableError, processInbox, savePdfPassword } from "@/lib/accounting/payables/service";

export const maxDuration = 60;

const STREAM_BYTES = 256 * 1024;

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const staff = await requireSectionApi("ACCOUNTING", "view");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const inbox = await prisma.accPayableInbox.findUnique({ where: { id: params.id }, select: { data: true, mimeType: true, fileName: true } });
  if (!inbox?.data.length) return NextResponse.json({ error: "ไม่พบเอกสาร" }, { status: 404 });
  // ต้องตอบแบบ stream เพราะ Vercel ตัดคำตอบธรรมดาที่ใหญ่กว่า 4.5 MB
  const { data } = inbox;
  let sent = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= data.length) return controller.close();
      controller.enqueue(new Uint8Array(data.subarray(sent, sent + STREAM_BYTES)));
      sent += STREAM_BYTES;
    },
  });
  return new NextResponse(stream, {
    headers: {
      "Content-Type": inbox.mimeType,
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(inbox.fileName)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const staff = await requireSectionApi("ACCOUNTING", "edit");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return respond(async () => {
    const body = await req.json().catch(() => null);
    if (body?.password !== undefined) await savePdfPassword(params.id, requiredText(body.password, "รหัสเปิดไฟล์", 127), staff.staffName);
    const created = await processInbox(params.id);
    if (created) return { created };
    const row = await prisma.accPayableInbox.findUnique({ where: { id: params.id }, select: { errorMessage: true } });
    throw new PayableError(row?.errorMessage ?? "ไฟล์นี้กำลังอ่านอยู่หรืออ่านเสร็จแล้ว");
  });
}

/** ปิดไฟล์ที่ AI อ่านไม่ได้หลังพนักงานพิมพ์บิลเองแล้ว ไม่งั้นตัวเลขงานค้างไม่มีวันลด */
export async function PATCH(_req: Request, { params }: { params: { id: string } }) {
  const staff = await requireSectionApi("ACCOUNTING", "edit");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return respond(async () => {
    const closed = await prisma.accPayableInbox.updateMany({ where: { id: params.id, status: "FAILED" }, data: { status: "IGNORED" } });
    if (closed.count === 0) throw new PayableError("ไฟล์นี้ถูกจัดการไปแล้ว");
    await logActivity({ staffId: staff.staffId, staffName: staff.staffName, action: "UPDATE", entity: "ไฟล์บิล", summary: `ปิดไฟล์ที่อ่านไม่สำเร็จ ${params.id}` });
  });
}
