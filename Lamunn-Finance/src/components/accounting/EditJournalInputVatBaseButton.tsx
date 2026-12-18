"use client";

import { FormEvent, useState } from "react";
import { Pencil, X } from "lucide-react";
import { useServerRefresh } from "./useServerRefresh";

function satangToInput(value: number) {
  return (value / 100).toFixed(2);
}

export default function EditJournalInputVatBaseButton({ lineId, currentBaseSatang }: { lineId: string; currentBaseSatang: number }) {
  const { refresh, refreshing } = useServerRefresh();
  const [open, setOpen] = useState(false);
  const [baseAmount, setBaseAmount] = useState(() => satangToInput(currentBaseSatang));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function openDialog() {
    setBaseAmount(satangToInput(currentBaseSatang));
    setError(null);
    setOpen(true);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    const response = await fetch(`/api/accounting/tax-reports/input-vat/${lineId}/base`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ baseAmount }),
    });
    const data = await response.json().catch(() => ({}));
    setSubmitting(false);
    if (!response.ok) {
      setError(data.error ?? "บันทึกไม่สำเร็จ");
      return;
    }
    setOpen(false);
    refresh();
  }

  const busy = submitting || refreshing;
  return <>
    <button type="button" onClick={openDialog} disabled={busy} className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-blue-200 px-2.5 py-1 text-xs text-blue-700 hover:bg-blue-50 disabled:opacity-50">
      <Pencil size={12} /> แก้ไข
    </button>
    {open && <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-gray-900/40 p-4 print:hidden">
      <form onSubmit={submit} className="my-16 w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
        <div className="flex items-center justify-between gap-3 border-b border-gray-100 pb-3">
          <h2 className="font-semibold text-gray-900">แก้ไขมูลค่าสินค้า/บริการ</h2>
          <button type="button" onClick={() => setOpen(false)} className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100" aria-label="ปิด"><X size={18} /></button>
        </div>
        <label className="mt-4 block text-xs text-gray-500">มูลค่าสินค้า/บริการ (ก่อน VAT)
          <input autoFocus required inputMode="decimal" value={baseAmount} onChange={(event) => setBaseAmount(event.target.value)} className="mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-right text-sm tabular-nums text-gray-900" />
        </label>
        <p className="mt-2 text-xs leading-5 text-gray-500">ยอดนี้ใช้ในรายงานภาษีซื้อ, PDF และ Excel เท่านั้น ไม่เปลี่ยนยอดภาษีซื้อหรือเดบิต/เครดิตของใบสำคัญที่ผ่านรายการแล้ว</p>
        {error && <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
        <div className="mt-5 flex gap-2">
          <button type="submit" disabled={busy} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{submitting ? "กำลังบันทึก..." : "บันทึก"}</button>
          <button type="button" onClick={() => setOpen(false)} className="rounded-lg border border-gray-200 px-4 py-2 text-sm text-gray-600">ยกเลิก</button>
        </div>
      </form>
    </div>}
  </>;
}
