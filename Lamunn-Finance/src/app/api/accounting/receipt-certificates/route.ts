import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@lamunn/db-finance";
import { requireSectionApi } from "@/lib/permissions";
import { signedInputToSatang } from "@/lib/accounting/money";

const dateOnly = (value: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(value ?? "")) ? new Date(`${value}T00:00:00.000Z`) : null;
const clean = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);
const db = prisma as any;
function normalizeLines(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.map((raw, index) => ({
    sortOrder: index + 1, expenseDate: dateOnly(raw.date), detail: clean(raw.detail, 240),
    amountSatang: Math.max(0, signedInputToSatang(raw.amount)), note: clean(raw.note, 160) || null,
  })).filter((line) => line.detail || line.amountSatang || line.expenseDate || line.note);
}
function prefix(date: Date) {
  return `RC-${String((date.getUTCFullYear() + 543) % 100).padStart(2, "0")}${String(date.getUTCMonth() + 1).padStart(2, "0")}-`;
}

export async function GET() {
  const staff = await requireSectionApi("ACCOUNTING", "view");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json({ certificates: await db.accReceiptCertificate.findMany({ include: { lines: { orderBy: { sortOrder: "asc" } } }, orderBy: { createdAt: "desc" } }) });
}

export async function POST(req: NextRequest) {
  const staff = await requireSectionApi("ACCOUNTING", "edit");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  try {
    const body = await req.json();
    const lines = normalizeLines(body.lines);
    if (!lines.length || lines.some((line) => !line.detail || line.amountSatang <= 0)) return NextResponse.json({ error: "ทุกรายการต้องมีรายละเอียดและจำนวนเงินมากกว่า 0" }, { status: 400 });
    const sourceDate = dateOnly(body.periodStart) ?? lines.find((line) => line.expenseDate)?.expenseDate ?? new Date();
    const docPrefix = prefix(sourceDate);
    const latest = await db.accReceiptCertificate.findFirst({ where: { docNo: { startsWith: docPrefix } }, orderBy: { docNo: "desc" }, select: { docNo: true } });
    const docNo = `${docPrefix}${String(Number(latest?.docNo.slice(-4) ?? 0) + 1).padStart(4, "0")}`;
    const certificate = await db.accReceiptCertificate.create({ data: {
      docNo, companyName: clean(body.companyName, 160), claimantName: clean(body.claimantName, 120),
      claimantPosition: clean(body.claimantPosition, 120) || null, periodStart: dateOnly(body.periodStart), periodEnd: dateOnly(body.periodEnd),
      approverName: clean(body.approverName, 120) || null, createdBy: staff.staffId, lines: { create: lines },
    }, include: { lines: { orderBy: { sortOrder: "asc" } } } });
    return NextResponse.json({ certificate }, { status: 201 });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "บันทึกใบรับรองไม่สำเร็จ" }, { status: 400 }); }
}
