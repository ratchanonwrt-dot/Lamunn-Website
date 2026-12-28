"use client";

import { startTransition, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useCanEdit } from "@/lib/RoleContext";
import { formatBaht } from "@/lib/format";
import { OVERHEAD_CATEGORIES } from "@/lib/branchProfitCalc";

export interface OverheadItem {
  id: string;
  name: string;
  amount: number;
  note: string | null;
}

const CATEGORY_SET = new Set<string>(OVERHEAD_CATEGORIES);

/** ตารางค่า Operate ส่วนกลางของเดือน — หมวดหลักเป็นช่องตายตัวให้กรอกครบทุกเดือน ส่วนรายการอื่นเพิ่มเองได้
 * บันทึกทันทีที่ออกจากช่อง (optimistic) แล้วค่อย refresh ให้กำไรทั้งหน้าคิดใหม่ */
export default function BranchOverheadManager({
  year,
  month,
  items: initialItems,
  branchCount,
}: {
  year: number;
  month: number;
  items: OverheadItem[];
  branchCount: number;
}) {
  const router = useRouter();
  const canEdit = useCanEdit("BRANCH_PROFIT");
  const [items, setItems] = useState(initialItems);
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // เปลี่ยนเดือน/refresh แล้วข้อมูลจากเซิร์ฟเวอร์ใหม่ต้องแทนของเดิมในหน้าจอ
  useEffect(() => setItems(initialItems), [initialItems]);

  const total = items.reduce((a, i) => a + i.amount, 0);
  const otherItems = items.filter((i) => !CATEGORY_SET.has(i.name));
  const categoryAmount = (cat: string) => items.filter((i) => i.name === cat).reduce((a, i) => a + i.amount, 0);
  const refresh = () => startTransition(() => router.refresh());

  async function saveCategory(cat: string, raw: string) {
    const next = raw.trim() === "" ? 0 : Number(raw);
    if (!Number.isFinite(next) || next < 0) {
      setError("จำนวนเงินไม่ถูกต้อง");
      return;
    }
    if (next === categoryAmount(cat)) return;
    const before = items;
    const existing = items.find((i) => i.name === cat);
    setItems((prev) =>
      existing
        ? prev.filter((i) => i.name !== cat || i.id === existing.id).map((i) => (i.id === existing.id ? { ...i, amount: next } : i))
        : [...prev, { id: `tmp-${cat}`, name: cat, amount: next, note: null }]
    );
    setError(null);
    const res = await fetch("/api/branch-profit/overhead", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ year, month, name: cat, amount: next }),
    });
    if (!res.ok) {
      setItems(before);
      setError(`บันทึก "${cat}" ไม่สำเร็จ ค่าถูกย้อนกลับ`);
      return;
    }
    refresh();
  }

  async function addOther(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch("/api/branch-profit/overhead", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ year, month, name, amount }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(data.error ?? "บันทึกไม่สำเร็จ");
      return;
    }
    setItems((prev) => [...prev, data.item]);
    setName("");
    setAmount("");
    refresh();
  }

  async function copyPrevious() {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/branch-profit/overhead", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ year, month, copyFromPrevious: true }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(data.error ?? "คัดลอกไม่สำเร็จ");
      return;
    }
    refresh();
  }

  async function saveOtherAmount(item: OverheadItem, raw: string) {
    const next = Number(raw);
    if (!Number.isFinite(next) || next < 0 || next === item.amount) return;
    const previous = item.amount;
    setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, amount: next } : i)));
    const res = await fetch(`/api/branch-profit/overhead/${item.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amount: next }),
    });
    if (!res.ok) {
      setItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, amount: previous } : i)));
      setError("บันทึกยอดไม่สำเร็จ ค่าถูกย้อนกลับ");
      return;
    }
    refresh();
  }

  async function remove(item: OverheadItem) {
    if (!confirm(`ลบ "${item.name}"?`)) return;
    const before = items;
    setItems((prev) => prev.filter((i) => i.id !== item.id));
    const res = await fetch(`/api/branch-profit/overhead/${item.id}`, { method: "DELETE" });
    if (!res.ok) {
      setItems(before);
      setError("ลบไม่สำเร็จ");
      return;
    }
    refresh();
  }

  const inputClass =
    "w-36 rounded-lg border border-gray-200 bg-gray-50 px-2 py-1 text-right outline-none focus:border-brand-400 focus:bg-white";

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold text-gray-800">ค่า Operate ส่วนกลาง (เดือนนี้)</h2>
        {canEdit && items.length === 0 && (
          <button
            onClick={copyPrevious}
            disabled={busy}
            className="rounded-lg border border-gray-200 px-3 py-1.5 text-xs text-gray-600 hover:bg-gray-50 disabled:opacity-50"
          >
            คัดลอกยอดจากเดือนก่อน
          </button>
        )}
      </div>

      <table className="mb-3 w-full max-w-xl text-sm">
        <tbody>
          {OVERHEAD_CATEGORIES.map((cat) => {
            const value = categoryAmount(cat);
            return (
              <tr key={cat} className="border-t border-gray-100">
                <td className="py-1.5 pr-2 text-gray-700">{cat}</td>
                <td className="w-40 py-1.5 text-right">
                  {canEdit ? (
                    <input
                      key={`${cat}_${value}`}
                      type="number"
                      step="0.01"
                      min="0"
                      defaultValue={value || ""}
                      placeholder="0"
                      onBlur={(e) => saveCategory(cat, e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                      className={inputClass}
                    />
                  ) : (
                    formatBaht(value)
                  )}
                </td>
                {canEdit && <td className="w-12" />}
              </tr>
            );
          })}
          {otherItems.map((i) => (
            <tr key={i.id} className="border-t border-gray-100">
              <td className="py-1.5 pr-2 text-gray-700">
                {i.name} <span className="text-[11px] text-gray-400">(อื่น ๆ)</span>
              </td>
              <td className="w-40 py-1.5 text-right">
                {canEdit ? (
                  <input
                    key={`${i.id}_${i.amount}`}
                    type="number"
                    step="0.01"
                    min="0"
                    defaultValue={i.amount}
                    onBlur={(e) => saveOtherAmount(i, e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                    className={inputClass}
                  />
                ) : (
                  formatBaht(i.amount)
                )}
              </td>
              {canEdit && (
                <td className="w-12 py-1.5 text-right">
                  <button onClick={() => remove(i)} className="text-xs text-red-500 hover:underline">
                    ลบ
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t-2 border-gray-200 font-semibold">
            <td className="py-2 text-gray-800">รวม</td>
            <td className="py-2 text-right text-gray-800">{formatBaht(total)}</td>
            {canEdit && <td />}
          </tr>
          {branchCount > 0 && (
            <tr>
              <td className="pb-1 text-xs text-gray-500">÷ {branchCount} สาขาที่เปิดขาย</td>
              <td className="pb-1 text-right text-sm font-semibold text-brand-700">{formatBaht(Math.round(total / branchCount))} /สาขา</td>
              {canEdit && <td />}
            </tr>
          )}
        </tfoot>
      </table>

      {canEdit && (
        <form onSubmit={addOther} className="flex flex-wrap items-end gap-2">
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="รายการอื่น เช่น ค่าน้ำครัวกลาง"
            className="w-56 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm outline-none focus:border-brand-400 focus:bg-white"
          />
          <input
            required
            type="number"
            step="0.01"
            min="0"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="จำนวนเงิน"
            className="w-36 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm outline-none focus:border-brand-400 focus:bg-white"
          />
          <button type="submit" disabled={busy} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50">
            + เพิ่มรายการอื่น
          </button>
        </form>
      )}
      {error && <p className="mt-2 text-sm text-rose-600">{error}</p>}
    </div>
  );
}
