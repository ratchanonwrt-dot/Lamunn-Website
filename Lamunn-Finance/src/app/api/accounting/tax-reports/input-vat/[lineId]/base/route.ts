import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@lamunn/db-finance";
import { requireSectionApi } from "@/lib/permissions";
import { signedInputToSatang } from "@/lib/accounting/money";
import { AccountingError, updateInputVatReportBase } from "@/lib/accounting/post";

/** แก้ฐานภาษีในรายงานเท่านั้น — ห้ามแก้บรรทัดบัญชีหรือยอด VAT ของใบสำคัญที่ผ่านรายการแล้ว */
export async function PATCH(req: NextRequest, { params }: { params: { lineId: string } }) {
  const staff = await requireSectionApi("ACCOUNTING", "edit");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const rawAmount = String(body.baseAmount ?? "").trim();
  const normalizedAmount = rawAmount.replace(/^\((.*)\)$/, "-$1").replace(/[,\s฿]/g, "");
  if (!rawAmount || !/^-?\d+(?:\.\d{1,2})?$/.test(normalizedAmount)) {
    return NextResponse.json({ error: "กรอกมูลค่าสินค้า/บริการเป็นตัวเลขไม่เกิน 2 ตำแหน่ง" }, { status: 400 });
  }
  const baseSatang = signedInputToSatang(rawAmount);
  if (!Number.isSafeInteger(baseSatang)) {
    return NextResponse.json({ error: "มูลค่าสินค้า/บริการไม่ถูกต้อง" }, { status: 400 });
  }

  try {
    const line = await prisma.accJournalLine.findUnique({
      where: { id: params.lineId },
      select: { entryId: true },
    });
    if (!line) return NextResponse.json({ error: "ไม่พบบรรทัดภาษีซื้อที่ต้องการแก้ไข" }, { status: 404 });
    await updateInputVatReportBase(line.entryId, params.lineId, baseSatang);
  } catch (error) {
    if (error instanceof AccountingError) return NextResponse.json({ error: error.message }, { status: 400 });
    throw error;
  }

  return NextResponse.json({ ok: true, baseSatang });
}
