import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@lamunn/db-finance";
import { requireSectionApi } from "@/lib/permissions";
import { signedInputToSatang } from "@/lib/accounting/money";

const dateOnly = (value: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(value ?? "")) ? new Date(`${value}T00:00:00.000Z`) : null;
const clean = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);
const db = prisma as any;
export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const staff = await requireSectionApi("ACCOUNTING", "edit");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const { id } = await params; const body = await req.json();
    const lines = (Array.isArray(body.lines) ? body.lines : []).map((raw: Record<string, unknown>, index: number) => ({
      sortOrder: index + 1, expenseDate: dateOnly(raw.date), detail: clean(raw.detail, 240), amountSatang: Math.max(0, signedInputToSatang(String(raw.amount ?? ""))), note: clean(raw.note, 160) || null,
    })).filter((line: { detail: string; amountSatang: number; expenseDate: Date | null; note: string | null }) => line.detail || line.amountSatang || line.expenseDate || line.note);
    if (!lines.length || lines.some((line: { detail: string; amountSatang: number }) => !line.detail || line.amountSatang <= 0)) return NextResponse.json({ error: "ทุกรายการต้องมีรายละเอียดและจำนวนเงินมากกว่า 0" }, { status: 400 });
    const certificate = await db.$transaction(async (tx: any) => {
      await tx.accReceiptCertificateLine.deleteMany({ where: { certificateId: id } });
      return tx.accReceiptCertificate.update({ where: { id }, data: {
        companyName: clean(body.companyName, 160), claimantName: clean(body.claimantName, 120), claimantPosition: clean(body.claimantPosition, 120) || null,
        periodStart: dateOnly(body.periodStart), periodEnd: dateOnly(body.periodEnd), approverName: clean(body.approverName, 120) || null, lines: { create: lines },
      }, include: { lines: { orderBy: { sortOrder: "asc" } } } });
    });
    return NextResponse.json({ certificate });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "แก้ไขใบรับรองไม่สำเร็จ" }, { status: 400 }); }
}
