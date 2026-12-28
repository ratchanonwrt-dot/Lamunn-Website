import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@lamunn/db-finance";
import { requireSectionApi } from "@/lib/permissions";
import { logActivity } from "@/lib/activityLog";
import { OVERHEAD_CATEGORIES } from "@/lib/branchProfitCalc";

function parseYearMonth(year: unknown, month: unknown): { year: number; month: number } | null {
  const y = Number(year);
  const m = Number(month);
  if (!Number.isInteger(y) || y < 2000 || y > 2200 || !Number.isInteger(m) || m < 1 || m > 12) return null;
  return { year: y, month: m };
}

/** เพิ่มค่า Operate ส่วนกลาง 1 รายการ — หรือ { copyFromPrevious: true } คัดลอกรายการทั้งหมดของเดือนก่อนมาเป็นตั้งต้น
 * (ค่าส่วนกลางส่วนใหญ่ซ้ำทุกเดือน ไม่ต้องพิมพ์ใหม่ทุกรอบ แค่แก้ยอดที่เปลี่ยน) */
export async function POST(req: NextRequest) {
  const staff = await requireSectionApi("BRANCH_PROFIT", "edit");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const ym = parseYearMonth(body.year, body.month);
  if (!ym) return NextResponse.json({ error: "เดือนไม่ถูกต้อง" }, { status: 400 });

  if (body.copyFromPrevious) {
    const prev = ym.month === 1 ? { year: ym.year - 1, month: 12 } : { year: ym.year, month: ym.month - 1 };
    const [source, existingCount] = await Promise.all([
      // หมวดหลักไม่คัดลอก — มีค่าตั้งต้น/ยอดจาก HRM ของเดือนนั้นเองอยู่แล้ว คัดลอกยอดเก่ามาจะทับยอดจริงของเดือนนี้
      prisma.branchOverheadItem.findMany({ where: { ...prev, name: { notIn: [...OVERHEAD_CATEGORIES] } }, orderBy: { createdAt: "asc" } }),
      prisma.branchOverheadItem.count({ where: { ...ym, name: { notIn: [...OVERHEAD_CATEGORIES] } } }),
    ]);
    // กันกดซ้ำแล้วรายการเบิ้ล — คัดลอกได้เฉพาะเดือนที่ยังว่าง
    if (existingCount > 0) return NextResponse.json({ error: "เดือนนี้มีรายการอื่นอยู่แล้ว — ลบออกก่อนถ้าต้องการคัดลอกใหม่" }, { status: 400 });
    if (source.length === 0) return NextResponse.json({ error: "เดือนก่อนไม่มีรายการอื่นให้คัดลอก" }, { status: 400 });
    await prisma.branchOverheadItem.createMany({
      data: source.map((s) => ({ year: ym.year, month: ym.month, name: s.name, amount: s.amount, note: s.note })),
    });
    await logActivity({
      staffId: staff.staffId,
      staffName: staff.staffName,
      action: "CREATE",
      entity: "BranchOverheadItem",
      summary: `คัดลอกค่า Operate ส่วนกลาง ${source.length} รายการ จาก ${prev.month}/${prev.year} ไป ${ym.month}/${ym.year}`,
    });
    return NextResponse.json({ ok: true, copied: source.length });
  }

  const name = String(body.name ?? "").trim();
  const amount = Number(body.amount);
  if (!name) return NextResponse.json({ error: "กรอกชื่อรายการ" }, { status: 400 });
  if (!Number.isFinite(amount) || amount < 0) return NextResponse.json({ error: "จำนวนเงินไม่ถูกต้อง" }, { status: 400 });

  const item = await prisma.branchOverheadItem.create({
    data: { ...ym, name, amount, note: body.note ? String(body.note).trim() : null },
  });
  await logActivity({
    staffId: staff.staffId,
    staffName: staff.staffName,
    action: "CREATE",
    entity: "BranchOverheadItem",
    summary: `เพิ่มค่า Operate ส่วนกลาง ${ym.month}/${ym.year}: ${name} ${amount.toLocaleString("th-TH")} บาท`,
  });
  return NextResponse.json({ item });
}

/** กรอกยอดของหมวดตายตัว (ค่าขนส่ง / พนักงานผลิต ฯลฯ) — หาแถวของหมวดนั้นในเดือนนั้น มีแล้วแก้ ไม่มีสร้างใหม่
 * ไม่ได้ทำ unique index ที่ DB เลยรวมแถวซ้ำ (ถ้าเคยกดเพิ่มชื่อเดียวกันไว้) ให้เหลือแถวเดียวที่นี่ ยอดจะไม่ถูกนับซ้ำ */
export async function PUT(req: NextRequest) {
  const staff = await requireSectionApi("BRANCH_PROFIT", "edit");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const ym = parseYearMonth(body.year, body.month);
  if (!ym) return NextResponse.json({ error: "เดือนไม่ถูกต้อง" }, { status: 400 });
  const name = String(body.name ?? "").trim();
  const amount = Number(body.amount);
  if (!name) return NextResponse.json({ error: "กรอกชื่อรายการ" }, { status: 400 });
  if (!Number.isFinite(amount) || amount < 0) return NextResponse.json({ error: "จำนวนเงินไม่ถูกต้อง" }, { status: 400 });

  const existing = await prisma.branchOverheadItem.findMany({ where: { ...ym, name }, orderBy: { createdAt: "asc" } });
  let item;
  if (existing.length > 0) {
    item = await prisma.branchOverheadItem.update({ where: { id: existing[0].id }, data: { amount } });
    if (existing.length > 1) await prisma.branchOverheadItem.deleteMany({ where: { id: { in: existing.slice(1).map((e) => e.id) } } });
  } else {
    item = await prisma.branchOverheadItem.create({ data: { ...ym, name, amount } });
  }
  await logActivity({
    staffId: staff.staffId,
    staffName: staff.staffName,
    action: "UPDATE",
    entity: "BranchOverheadItem",
    summary: `ค่า Operate ส่วนกลาง ${ym.month}/${ym.year}: ${name} = ${amount.toLocaleString("th-TH")} บาท`,
  });
  return NextResponse.json({ item });
}
