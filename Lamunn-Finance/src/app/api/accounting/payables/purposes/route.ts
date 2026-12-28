import { NextRequest } from "next/server";
import { prisma } from "@lamunn/db-finance";
import { requireDuty } from "@/lib/accounting/payables/access";
import { forbidden, requiredText, respond } from "@/lib/accounting/payables/http";
import { savePurpose } from "@/lib/accounting/payables/service";

export async function POST(req: NextRequest) {
  const staff = await requireDuty("APPROVER");
  if (!staff) return forbidden();
  return respond(async () => {
    const body = await req.json();
    const input = {
      payeeName: requiredText(body.payeeName, "ชื่อคู่ค้า", 255),
      address: typeof body.address === "string" ? body.address.slice(0, 500) : null,
      purpose: requiredText(body.purpose, "ว่าเป็นค่าอะไร"),
    };
    await prisma.$transaction((tx) => savePurpose(tx, input, staff.staffName));
  });
}

export async function DELETE(req: NextRequest) {
  const staff = await requireDuty("APPROVER");
  if (!staff) return forbidden();
  return respond(async () => {
    const { id } = await req.json();
    await prisma.accPayeePurpose.deleteMany({ where: { id: requiredText(id, "รายการ") } });
  });
}
