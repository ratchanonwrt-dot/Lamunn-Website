"use client";

import { useState } from "react";
import clsx from "clsx";
import { ErrorText, secondaryBtn, usePayableApi } from "./ui";

const DUTIES = [["APPROVER", "1. ตรวจบิล"], ["PAYER", "2. ตั้งโอน"], ["RECONCILER", "3. เช็คยอด"]] as const;

/** การกำหนดคนอนุมัติ/คนตั้งโอน และสถานะการเชื่อมต่อ — เฉพาะผู้ดูแลสูงสุด */
export default function PayableSettings({
  staff, setup,
}: {
  staff: { id: string; name: string; duties: string[] }[];
  setup: { label: string; ready: boolean }[];
}) {
  const { call, busy, error } = usePayableApi();
  const missing = setup.filter((s) => !s.ready).length;
  const [tested, setTested] = useState(false);

  return (
    <details className="mt-10 border-t border-gray-200 pt-4">
      <summary className="cursor-pointer text-sm font-semibold text-gray-700">
        ตั้งค่า
        {missing > 0 && <span className="ml-2 rounded-full bg-red-100 px-2.5 py-0.5 text-xs text-red-800">ยังเชื่อมต่อไม่ครบ {missing} อย่าง</span>}
      </summary>
      <div className="mt-3 space-y-3">
      <ErrorText>{error}</ErrorText>
      <details className="rounded-xl border border-gray-200 bg-white p-4">
        <summary className="cursor-pointer text-sm font-semibold text-gray-900">พนักงานคนไหนทำขั้นตอนไหน</summary>
        <p className="mt-2 text-sm text-gray-500">ติ๊กคนละหนึ่งขั้นตอน เลือกคนสำรองเพิ่มได้ ขั้นที่ไม่เลือกใครเลยทุกคนในทีมบัญชีทำได้ (เช่น เช็คยอด ที่ใครก็อัป statement ได้) คนที่ตรวจบิลจะตั้งโอนบิลใบเดียวกันไม่ได้</p>
        <div className="overflow-x-auto"><table className="mt-3 whitespace-nowrap text-sm">
          <thead><tr className="text-left text-gray-500"><th className="py-1 pr-6">ชื่อ</th>{DUTIES.map(([duty, label]) => <th key={duty} className="px-4">{label}</th>)}</tr></thead>
          <tbody>
            {staff.map((s) => (
              <tr key={s.id} className="border-t border-gray-100">
                <td className="py-2 pr-6 text-gray-900">{s.name}</td>
                {DUTIES.map(([duty, label]) => (
                  <td key={duty} className="px-4 text-center">
                    <input
                      type="checkbox"
                      aria-label={`${s.name} ${label}`}
                      disabled={busy}
                      checked={s.duties.includes(duty)}
                      onChange={(e) => call("/api/accounting/payables/duties", "PUT", { staffId: s.id, duty, enabled: e.target.checked })}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table></div>
      </details>

      <details className="rounded-xl border border-gray-200 bg-white p-4">
        <summary className="cursor-pointer text-sm font-semibold text-gray-900">การเชื่อมต่อระบบ</summary>
        <ul className="mt-3 space-y-1 text-sm">
          {setup.map((s) => (
            <li key={s.label} className="flex items-center gap-2 text-gray-800">
              <span className={clsx("w-28 shrink-0 rounded-full px-2 py-0.5 text-center text-xs font-semibold", s.ready ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800")}>{s.ready ? "พร้อมใช้" : "ยังไม่ได้ตั้งค่า"}</span>{s.label}
            </li>
          ))}
        </ul>
        <div className="mt-3 flex items-center gap-3">
          <button type="button" className={secondaryBtn} disabled={busy} onClick={async () => setTested(Boolean(await call("/api/accounting/payables/line-test", "POST")))}>ส่ง LINE ทดสอบเข้าทั้งสองกลุ่ม</button>
          {tested && <span role="status" className="text-sm text-emerald-700">ส่งแล้ว เช็คใน LINE ได้เลย</span>}
        </div>
      </details>
      </div>
    </details>
  );
}
