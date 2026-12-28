import { redirect } from "next/navigation";

/** ค่าเช่าย้ายไปรวมกับหน้าตรวจบิลแล้ว เก็บลิงก์เดิมไว้ให้คนที่บุ๊กมาร์กไว้ */
export default function RentCheckPage() {
  redirect("/accounting/payables");
}
