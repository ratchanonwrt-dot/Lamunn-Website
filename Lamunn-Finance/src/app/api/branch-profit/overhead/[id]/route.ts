import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@lamunn/db-finance";
import { requireSectionApi } from "@/lib/permissions";
import { logActivity } from "@/lib/activityLog";

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const staff = await requireSectionApi("BRANCH_PROFIT", "edit");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const data: { name?: string; amount?: number; note?: string | null } = {};
  if (body.name !== undefined) {
    const name = String(body.name).trim();
    if (!name) return NextResponse.json({ error: "กรอกชื่อรายการ" }, { status: 400 });
    data.name = name;
  }
  if (body.amount !== undefined) {
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount < 0) return NextResponse.json({ error: "จำนวนเงินไม่ถูกต้อง" }, { status: 400 });
    data.amount = amount;
  }
  if (body.note !== undefined) data.note = body.note ? String(body.note).trim() : null;

  const item = await prisma.branchOverheadItem.update({ where: { id: params.id }, data });
  return NextResponse.json({ item });
}

export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  const staff = await requireSectionApi("BRANCH_PROFIT", "edit");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const item = await prisma.branchOverheadItem.delete({ where: { id: params.id } });
  await logActivity({
    staffId: staff.staffId,
    staffName: staff.staffName,
    action: "DELETE",
    entity: "BranchOverheadItem",
    summary: `ลบค่า Operate ส่วนกลาง ${item.month}/${item.year}: ${item.name} ${item.amount.toLocaleString("th-TH")} บาท`,
  });
  return NextResponse.json({ ok: true });
}
