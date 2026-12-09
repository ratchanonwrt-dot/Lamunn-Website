"use client";

import { FormEvent, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Search, X } from "lucide-react";
import AccountingDateInput from "./AccountingDateInput";

export default function AgingFilterBar({
  from,
  to,
  name,
  amount,
  tab,
}: {
  from: string;
  to: string;
  name: string;
  amount: string;
  tab: "all" | "ar" | "ap";
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [fromValue, setFromValue] = useState(from);
  const [toValue, setToValue] = useState(to);
  const [nameValue, setNameValue] = useState(name);
  const [amountValue, setAmountValue] = useState(amount);

  function submit(event: FormEvent) {
    event.preventDefault();
    const qs = new URLSearchParams();
    qs.set("tab", tab);
    if (fromValue) qs.set("from", fromValue);
    if (toValue) qs.set("to", toValue);
    if (nameValue.trim()) qs.set("name", nameValue.trim());
    if (amountValue.trim()) qs.set("amount", amountValue.trim());
    startTransition(() => router.push(`/accounting/ap-ar-aging${qs.size ? `?${qs}` : ""}`));
  }

  function clear() {
    setFromValue("");
    setToValue("");
    setNameValue("");
    setAmountValue("");
    startTransition(() => router.push(`/accounting/ap-ar-aging?tab=${tab}`));
  }

  const hasFilter = Boolean(fromValue || toValue || nameValue || amountValue);

  return (
    <form onSubmit={submit} aria-busy={pending} className="mb-5 rounded-xl border border-gray-200 bg-white p-4">
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-[1fr_1fr_1.6fr_1fr_auto] xl:items-end">
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-gray-500">วันที่เกิดรายการ ตั้งแต่</span>
          <AccountingDateInput
            value={fromValue}
            onChange={setFromValue}
            className="rounded-lg border border-gray-200 px-3 py-2.5 text-sm"
            ariaLabel="วันที่เกิดรายการ ตั้งแต่"
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-gray-500">ถึงวันที่</span>
          <AccountingDateInput
            value={toValue}
            onChange={setToValue}
            className="rounded-lg border border-gray-200 px-3 py-2.5 text-sm"
            ariaLabel="วันที่เกิดรายการ ถึงวันที่"
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-gray-500">ชื่อลูกหนี้ / เจ้าหนี้</span>
          <input
            value={nameValue}
            onChange={(event) => setNameValue(event.target.value)}
            placeholder="พิมพ์ชื่อเพื่อค้นหา"
            className="w-full rounded-lg border border-gray-200 px-3 py-2.5 text-sm outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100"
          />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium text-gray-500">ยอดคงเหลือ (บาท)</span>
          <input
            inputMode="decimal"
            value={amountValue}
            onChange={(event) => setAmountValue(event.target.value)}
            placeholder="เช่น 1,500.00"
            className="w-full rounded-lg border border-gray-200 px-3 py-2.5 text-sm outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100"
          />
        </label>
        <div className="flex gap-2">
          <button type="submit" disabled={pending} className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60">
            {pending ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />} ค้นหา
          </button>
          {hasFilter && (
            <button type="button" onClick={clear} disabled={pending} className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-3 py-2.5 text-sm text-gray-600 hover:bg-gray-50">
              <X size={15} /> ล้าง
            </button>
          )}
        </div>
      </div>
    </form>
  );
}
