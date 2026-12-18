import { reorderList } from "../src/lib/accounting/reorderList";

function check(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
  console.log(`✓ ${message}`);
}

const rows = [
  { id: "first", amount: 100 },
  { id: "second", amount: 200 },
  { id: "third", amount: 300 },
];

const movedDown = reorderList(rows, 0, 2);
check(movedDown.map((row) => row.id).join(",") === "second,third,first", "ลากบรรทัดลงได้และลำดับใหม่ถูกต้อง");
check(movedDown[2] === rows[0] && movedDown[2].amount === 100, "ข้อมูลทั้งบรรทัดติดไปกับตำแหน่งใหม่");

const movedUp = reorderList(rows, 2, 0);
check(movedUp.map((row) => row.id).join(",") === "third,first,second", "ลากบรรทัดขึ้นได้และลำดับใหม่ถูกต้อง");
check(rows.map((row) => row.id).join(",") === "first,second,third", "ไม่แก้ไขอาร์เรย์ต้นฉบับระหว่างจัดลำดับ");

const invalidMove = reorderList(rows, -1, 2);
check(invalidMove.map((row) => row.id).join(",") === "first,second,third", "ตำแหน่งไม่ถูกต้องไม่ทำให้ข้อมูลเสียหาย");
