import { NextResponse } from "next/server";
import { prisma } from "@lamunn/db-finance";
import { requireSectionApi } from "@/lib/permissions";
import { respond } from "@/lib/accounting/payables/http";
import { PayableError, processInbox } from "@/lib/accounting/payables/service";

export const maxDuration = 60;

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const staff = await requireSectionApi("ACCOUNTING", "view");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const inbox = await prisma.accPayableInbox.findUnique({ where: { id: params.id }, select: { data: true, mimeType: true, fileName: true } });
  if (!inbox) return NextResponse.json({ error: "ไม่พบเอกสาร" }, { status: 404 });
  return new NextResponse(Buffer.from(inbox.data), {
    headers: {
      "Content-Type": inbox.mimeType,
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(inbox.fileName)}`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function POST(_req: Request, { params }: { params: { id: string } }) {
  const staff = await requireSectionApi("ACCOUNTING", "edit");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return respond(async () => {
    const created = await processInbox(params.id);
    if (created) return { created };
    const row = await prisma.accPayableInbox.findUnique({ where: { id: params.id }, select: { errorMessage: true } });
    throw new PayableError(row?.errorMessage ?? "ไฟล์นี้กำลังอ่านอยู่หรืออ่านเสร็จแล้ว");
  });
}
