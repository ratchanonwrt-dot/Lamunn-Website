import { NextRequest, NextResponse } from "next/server";
import { requireSectionApi } from "@/lib/permissions";
import { parseEdit, respond } from "@/lib/accounting/payables/http";
import { createManualPayable } from "@/lib/accounting/payables/service";

export async function POST(req: NextRequest) {
  const staff = await requireSectionApi("ACCOUNTING", "edit");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return respond(async () => {
    const body = await req.json();
    const { items, ...bill } = parseEdit(body);
    return createManualPayable({ ...bill, invoiceDate: null, payeeTaxId: null, warnings: [] }, staff.staffName, { items, isAdvance: body.isAdvance === true });
  });
}
