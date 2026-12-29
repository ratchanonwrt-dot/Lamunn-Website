import { redirect } from "next/navigation";

/** คู่ค้ารับโอนรวมกับทะเบียนคู่ค้าของบัญชีแล้ว ลิงก์และบุ๊กมาร์กเดิมยังใช้ได้ */
export default function PayableVendorsPage() {
  redirect("/accounting/partners");
}
