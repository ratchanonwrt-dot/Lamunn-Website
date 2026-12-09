"use client";

import { FormEvent, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarRange, Loader2 } from "lucide-react";
import AccountingDateInput from "./AccountingDateInput";
import { thaiMonthLabel } from "@/lib/format";
import type { ReportPeriodMode } from "@/lib/accounting/reportPeriod";

export default function ReportPeriodFilter({
  basePath,
  mode,
  year,
  month,
  from,
  to,
  extras = {},
}: {
  basePath: string;
  mode: ReportPeriodMode;
  year: number;
  month: number;
  from: string;
  to: string;
  extras?: Record<string, string>;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [fromValue, setFromValue] = useState(from);
  const [toValue, setToValue] = useState(to);

  function push(qs: URLSearchParams) {
    for (const [key, value] of Object.entries(extras)) if (value) qs.set(key, value);
    startTransition(() => router.push(`${basePath}?${qs}`));
  }

  function monthGo(nextYear: number, nextMonth: number) {
    push(new URLSearchParams({ year: String(nextYear), month: String(nextMonth) }));
  }

  function submitRange(event: FormEvent) {
    event.preventDefault();
    const qs = new URLSearchParams({ scope: "range" });
    if (fromValue) qs.set("from", fromValue);
    if (toValue) qs.set("to", toValue);
    push(qs);
  }

  return (
    <div aria-busy={pending} className={`mb-4 rounded-xl border border-gray-200 bg-white p-4 ${pending ? "opacity-70" : ""}`}>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => monthGo(year, month)} className={`rounded-lg px-3 py-2 text-sm font-semibold ${mode === "month" ? "bg-brand-600 text-white" : "border border-gray-200 text-gray-600 hover:bg-gray-50"}`}>รายเดือน</button>
        <button type="button" onClick={() => push(new URLSearchParams({ scope: "range", from: fromValue, to: toValue }))} className={`rounded-lg px-3 py-2 text-sm font-semibold ${mode === "range" ? "bg-brand-600 text-white" : "border border-gray-200 text-gray-600 hover:bg-gray-50"}`}>ช่วงวันที่</button>
        <button type="button" onClick={() => push(new URLSearchParams({ scope: "all" }))} className={`rounded-lg px-3 py-2 text-sm font-semibold ${mode === "all" ? "bg-brand-600 text-white" : "border border-gray-200 text-gray-600 hover:bg-gray-50"}`}>ทั้งหมด</button>
        {pending && <span className="inline-flex items-center gap-1 text-sm text-brand-700"><Loader2 size={15} className="animate-spin" /> กำลังโหลด</span>}
      </div>

      {mode === "month" && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => month === 1 ? monthGo(year - 1, 12) : monthGo(year, month - 1)} className="rounded-lg border border-gray-200 px-3 py-2 text-sm hover:bg-gray-50">← เดือนก่อน</button>
          <span className="min-w-40 text-center text-sm font-bold">{thaiMonthLabel(year, month - 1)}</span>
          <button type="button" onClick={() => month === 12 ? monthGo(year + 1, 1) : monthGo(year, month + 1)} className="rounded-lg border border-gray-200 px-3 py-2 text-sm hover:bg-gray-50">เดือนถัดไป →</button>
        </div>
      )}

      {mode === "range" && (
        <form onSubmit={submitRange} className="mt-3 flex flex-wrap items-end gap-3">
          <label><span className="mb-1 block text-xs text-gray-500">ตั้งแต่วันที่</span><AccountingDateInput value={fromValue} onChange={setFromValue} ariaLabel="ตั้งแต่วันที่" className="w-44 rounded-lg border border-gray-200 px-3 py-2 text-sm" /></label>
          <label><span className="mb-1 block text-xs text-gray-500">ถึงวันที่</span><AccountingDateInput value={toValue} onChange={setToValue} ariaLabel="ถึงวันที่" className="w-44 rounded-lg border border-gray-200 px-3 py-2 text-sm" /></label>
          <button type="submit" className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"><CalendarRange size={16} /> แสดงข้อมูล</button>
        </form>
      )}
      {mode === "all" && <p className="mt-3 text-sm text-gray-500">กำลังแสดงข้อมูลที่ผ่านรายการทั้งหมด โดยไม่จำกัดวันที่</p>}
    </div>
  );
}
