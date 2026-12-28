"use client";

import { useState } from "react";
import clsx from "clsx";
import { dangerBtn, ErrorText, Field, inputCls, primaryBtn, secondaryBtn, usePayableApi } from "./ui";

const DUTIES = [["APPROVER", "1. ตรวจบิล"], ["PAYER", "2. ตั้งโอน"], ["RECONCILER", "3. เช็คยอด"]] as const;

/** ตารางชื่อคู่ค้า+ที่อยู่ → ค่าอะไร และการกำหนดคนอนุมัติ/คนตั้งโอน */
export default function PayableSettings({
  purposes, staff, isSuperAdmin, canApprove, setup,
}: {
  purposes: { id: string; payeeName: string; address: string; purpose: string }[];
  staff: { id: string; name: string; duties: string[] }[];
  setup: { label: string; ready: boolean }[];
  isSuperAdmin: boolean;
  canApprove: boolean;
}) {
  const { call, busy, error } = usePayableApi();
  const missing = setup.filter((s) => !s.ready).length;
  const [tested, setTested] = useState(false);
  const [form, setForm] = useState({ payeeName: "", address: "", purpose: "" });

  return (
    <details className="mt-10 border-t border-gray-200 pt-4">
      <summary className="cursor-pointer text-sm font-semibold text-gray-700">
        ตั้งค่า
        {isSuperAdmin && missing > 0 && <span className="ml-2 rounded-full bg-red-100 px-2.5 py-0.5 text-xs text-red-800">ยังเชื่อมต่อไม่ครบ {missing} อย่าง</span>}
      </summary>
      <div className="mt-3 space-y-3">
      <ErrorText>{error}</ErrorText>
      <details className="rounded-xl border border-gray-200 bg-white p-4">
        <summary className="cursor-pointer text-sm font-semibold text-gray-900">ตารางชื่อคู่ค้าและที่อยู่ ว่าเป็นค่าอะไร ({purposes.length})</summary>
        <p className="mt-2 text-sm text-gray-500">บิลใหม่ที่ชื่อและที่อยู่ตรงกับตารางนี้จะใช้ข้อความนี้แทนที่ AI อ่าน เว้นที่อยู่ไว้ถ้าใช้ได้กับทุกบิลของรายนั้น</p>
        {canApprove && (
          <form
            className="mt-3 grid items-end gap-3 sm:grid-cols-4"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await call("/api/accounting/payables/purposes", "POST", form)) setForm({ payeeName: "", address: "", purpose: "" });
            }}
          >
            <Field label="ชื่อคู่ค้า"><input required value={form.payeeName} onChange={(e) => setForm({ ...form, payeeName: e.target.value })} className={inputCls} /></Field>
            <Field label="ที่อยู่ในบิล"><input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className={inputCls} /></Field>
            <Field label="เป็นค่าอะไร"><input required value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })} className={inputCls} /></Field>
            <button className={primaryBtn} disabled={busy}>เพิ่ม</button>
          </form>
        )}
        <ul className="mt-3 divide-y divide-gray-100">
          {purposes.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span className="min-w-0"><b className="font-medium text-gray-900">{p.purpose}</b><br /><span className="text-gray-500">{p.payeeName}{p.address && ` · ${p.address}`}</span></span>
              {canApprove && <button className={dangerBtn} disabled={busy} onClick={() => call("/api/accounting/payables/purposes", "DELETE", { id: p.id })}>ลบ</button>}
            </li>
          ))}
        </ul>
      </details>

      {isSuperAdmin && (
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
      )}

      {isSuperAdmin && (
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
            <button type="button" className={secondaryBtn} disabled={busy} onClick={async () => setTested(Boolean(await call("/api/accounting/payables/line-test", "POST")))}>ส่ง LINE ทดสอบหาเจ้าของ</button>
            {tested && <span role="status" className="text-sm text-emerald-700">ส่งแล้ว เช็คใน LINE ได้เลย</span>}
          </div>
        </details>
      )}
      </div>
    </details>
  );
}
