import { NextResponse } from "next/server";
import { requireSectionApi } from "@/lib/permissions";
import { getDuties } from "@/lib/accounting/payables/duties";
import { payableCounts } from "@/lib/accounting/payables/service";

export const dynamic = "force-dynamic";

/** ตัวเลขแจ้งเตือนในเมนูซ้าย — นับเฉพาะงานที่เป็นหน้าที่ของคนนั้น ไม่งั้นทั้งสามคนเห็นเลขแดงของคนอื่นจนเลิกสนใจ */
export async function GET() {
  const staff = await requireSectionApi("ACCOUNTING", "view");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const [counts, duties] = await Promise.all([payableCounts(), getDuties(staff)]);
  return NextResponse.json({
    payables: duties.APPROVER.mine ? counts.pending + counts.duplicate + counts.failed : 0,
    rent: duties.APPROVER.mine ? counts.rent : 0,
    rounds: duties.PAYER.mine ? counts.approved + counts.inRound : 0,
    reconciliation: duties.RECONCILER.mine ? counts.unmatched + counts.sent : 0,
  });
}
