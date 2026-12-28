import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@lamunn/db-finance";
import { requireSectionApi } from "@/lib/permissions";
import { revalidateSettings } from "@/lib/settings";
import { logActivity } from "@/lib/activityLog";
import { BRANCH_PROFIT_SETTING_KEYS } from "@/lib/branchProfitCalc";

const ALLOWED_KEYS = new Set<string>(Object.values(BRANCH_PROFIT_SETTING_KEYS));
// คีย์ที่เป็นอัตรา % ต้องอยู่ระหว่าง 0-1 — กันพิมพ์ 24 แทน 0.24 แล้วกำไรติดลบหลายเท่า
const RATE_KEYS = new Set<string>([BRANCH_PROFIT_SETTING_KEYS.grabGp, BRANCH_PROFIT_SETTING_KEYS.linemanGp, BRANCH_PROFIT_SETTING_KEYS.shopeeGp]);

/** บันทึกสมมติฐานของหน้ากำไร/ขาดทุนรายสาขา (GP Delivery / ราคาต่อชุด / ต้นทุนต่อชุด / ค่าพนักงาน) */
export async function POST(req: NextRequest) {
  const staff = await requireSectionApi("BRANCH_PROFIT", "edit");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const { key, value } = await req.json().catch(() => ({}));
  if (typeof key !== "string" || !ALLOWED_KEYS.has(key)) return NextResponse.json({ error: "ไม่รู้จักค่านี้" }, { status: 400 });
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return NextResponse.json({ error: "ตัวเลขไม่ถูกต้อง" }, { status: 400 });
  if (RATE_KEYS.has(key) && n > 1) return NextResponse.json({ error: "อัตรา % ต้องอยู่ระหว่าง 0-100%" }, { status: 400 });

  await prisma.setting.upsert({ where: { key }, update: { value: String(n) }, create: { key, value: String(n) } });
  revalidateSettings();
  await logActivity({ staffId: staff.staffId, staffName: staff.staffName, action: "UPDATE", entity: "Setting", summary: `ตั้งค่ากำไร/ขาดทุนรายสาขา ${key} = ${n}` });
  return NextResponse.json({ ok: true });
}
