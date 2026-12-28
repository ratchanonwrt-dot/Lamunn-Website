import { NextRequest, NextResponse } from "next/server";
import { sendMorningNotice } from "@/lib/accounting/payables/morning";

export const dynamic = "force-dynamic";

/** Vercel Cron ทุกเช้า 9 โมงกว่า หลังสคริปต์ Gmail ดึงบิลตอน 8 โมงเสร็จ (แพ็กเกจ Hobby ยิงภายในชั่วโมงนั้น ไม่ตรงนาที) */
export async function GET(req: NextRequest) {
  if (!process.env.CRON_SECRET || req.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  return NextResponse.json(await sendMorningNotice());
}
