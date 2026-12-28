import { NextRequest, NextResponse } from "next/server";
import { requireSectionApi } from "@/lib/permissions";
import { parseEdit, respond } from "@/lib/accounting/payables/http";
import { createManualPayable } from "@/lib/accounting/payables/service";

export async function POST(req: NextRequest) {
  const staff = await requireSectionApi("ACCOUNTING", "edit");
  if (!staff) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return respond(async () => {
    const edit = parseEdit(await req.json());
    return createManualPayable({ ...edit, invoiceDate: null, payeeTaxId: null, warnings: [] }, staff.staffName);
  });
}
