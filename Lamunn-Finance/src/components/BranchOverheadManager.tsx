"use client";

import { startTransition, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useCanEdit } from "@/lib/RoleContext";
import { formatBaht } from "@/lib/format";
import { OVERHEAD_CATEGORIES, type OverheadCategory } from "@/lib/branchProfitCalc";
import type { AutoOverheadMonth } from "@/lib/overheadAuto";
import { RotateCcw } from "lucide-react";

export interface OverheadItem {
  id: string;
  name: string;
  amount: number;
  note: string | null;
}

const CATEGORY_SET = new Set<string>(OVERHEAD_CATEGORIES);

/** ตารางค่า Operate ส่วนกลางของเดือน — หมวดหลักมีค่าตั้งต้นให้ (ค่าคงที่ หรือเงินเดือนจาก HRM) แก้ทับได้
 * ช่องสีฟ้า = ใช้ค่าตั้งต้น, สีส้ม = แก้เอง (มีปุ่มรีเซ็ตกลับค่าตั้งต้น) ส่วนรายการอื่นเพิ่มเองได้
 * บันทึกทันทีที่ออกจากช่อง (optimistic) แล้วค่อย refresh ให้กำไรทั้งหน้าคิดใหม่ */
export default function BranchOverheadManager({
  year,
  month,
  items: initialItems,
  auto,
  branchCount,
}: {
  year: number;
  month: number;
  items: OverheadItem[];
  auto: AutoOverheadMonth;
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

  const otherItems = items.filter((i) => !CATEGORY_SET.has(i.name));
  const manualRows = (cat: string) => items.filter((i) => i.name === cat);
  const isManual = (cat: string) => manualRows(cat).length > 0;
  /** ยอดที่ใช้จริงของหมวด: แก้เองถ้ามี ไม่งั้นค่าตั้งต้น (null = ยังไม่มีข้อมูล) */
  const categoryValue = (cat: OverheadCategory): number | null =>
    isManual(cat) ? manualRows(cat).reduce((a, i) => a + i.amount, 0) : auto[cat].amount;
  const total = otherItems.reduce((a, i) => a + i.amount, 0) + OVERHEAD_CATEGORIES.reduce((a, c) => a + (categoryValue(c) ?? 0), 0);
  const refresh = () => startTransition(() => router.refresh());

  async function saveCategory(cat: OverheadCategory, raw: string) {
    // ลบช่องให้ว่างในหมวดที่ยังไม่ได้แก้ = ไม่ได้ตั้งใจแก้ (เช่นช่องเงินเดือนที่รอ HRM) ไม่ต้องบันทึก 0 ทับ
    if (raw.trim() === "" && !isManual(cat)) return;
    const next = raw.trim() === "" ? 0 : Number(raw);
    if (!Number.isFinite(next) || next < 0) {
      setError("จำนวนเงินไม่ถูกต้อง");
      return;
    }
    if (next === categoryValue(cat)) return;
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
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setItems(before);
      setError(`บันทึก "${cat}" ไม่สำเร็จ ค่าถูกย้อนกลับ`);
      return;
    }
    // ใช้ id จริงจากเซิร์ฟเวอร์แทน tmp- เพื่อให้กดรีเซ็ตได้ทันทีโดยไม่ต้องรอ refresh
    if (data.item) setItems((prev) => prev.map((i) => (i.name === cat ? { ...i, id: data.item.id } : i)));
    refresh();
  }

  /** กลับไปใช้ค่าตั้งต้น = ลบแถวที่แก้เองของหมวดนั้นทิ้ง */
  async function resetCategory(cat: OverheadCategory) {
    const rows = manualRows(cat).filter((r) => !r.id.startsWith("tmp-"));
    if (rows.length === 0) return;
    const before = items;
    setItems((prev) => prev.filter((i) => i.name !== cat));
    setError(null);
    const results = await Promise.all(rows.map((r) => fetch(`/api/branch-profit/overhead/${r.id}`, { method: "DELETE" })));
    if (results.some((r) => !r.ok)) {
      setItems(before);
      setError(`รีเซ็ต "${cat}" ไม่สำเร็จ`);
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
    <div>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3 text-xs text-gray-500">
          <span>รวมแล้วหารรายวันตามจำนวนสาขาที่เปิดวันนั้น</span>
          <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded border border-sky-200 bg-sky-50" /> ค่าตั้งต้น / จาก HRM</span>
          <span className="inline-flex items-center gap-1"><span className="h-3 w-3 rounded border border-amber-300 bg-amber-50" /> แก้เอง</span>
        </div>
        {canEdit && otherItems.length === 0 && (
          <button
            onClick={copyPrevious}
            disabled={busy}
            className="rounded-lg border border-gray-200 px-3 py-1.5 text-xs text-gray-600 hover:bg-gray-50 disabled:opacity-50"
          >
            คัดลอกรายการอื่นจากเดือนก่อน
          </button>
        )}
      </div>

      <table className="mb-3 w-full max-w-xl text-sm">
        <tbody>
          {OVERHEAD_CATEGORIES.map((cat) => {
            const manual = isManual(cat);
            const value = categoryValue(cat);
            const a = auto[cat];
            const tone = manual
              ? "border-amber-300 bg-amber-50 text-amber-900 focus:border-amber-500"
              : "border-sky-200 bg-sky-50 text-sky-900 focus:border-sky-400";
            return (
              <tr key={cat} className="border-t border-gray-100">
                <td className="py-1.5 pr-2 text-gray-700">
                  {cat}
                  <span className={`ml-2 rounded-full px-2 py-0.5 text-[10px] font-semibold ${manual ? "bg-amber-100 text-amber-700" : "bg-sky-100 text-sky-700"}`}>
                    {manual ? "แก้เอง" : a.hint}
                  </span>
                </td>
                <td className="w-40 py-1.5 text-right">
                  {canEdit ? (
                    <input
                      key={`${cat}_${value}_${manual}`}
                      type="number"
                      step="0.01"
                      min="0"
                      defaultValue={value ?? ""}
                      placeholder={value === null ? "รอข้อมูล" : "0"}
                      onBlur={(e) => saveCategory(cat, e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
                      className={`w-36 rounded-lg border px-2 py-1 text-right font-medium outline-none focus:bg-white ${tone}`}
                    />
                  ) : value === null ? (
                    <span className="text-gray-400">—</span>
                  ) : (
                    <span className={manual ? "text-amber-700" : "text-sky-700"}>{formatBaht(value)}</span>
                  )}
                </td>
                {canEdit && (
                  <td className="w-16 py-1.5 text-right">
                    {manual && (
                      <button
                        onClick={() => resetCategory(cat)}
                        title={a.amount === null ? "ล้างยอดที่แก้เอง (รอข้อมูล HRM)" : `กลับไปใช้ค่าตั้งต้น ${formatBaht(a.amount)}`}
                        className="inline-flex items-center gap-0.5 text-xs text-gray-500 hover:text-brand-600"
                      >
                        <RotateCcw className="h-3.5 w-3.5" /> รีเซ็ต
                      </button>
                    )}
                  </td>
                )}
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
                <td className="w-16 py-1.5 text-right">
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
              <td className="pb-1 text-xs text-gray-500">เฉลี่ย {branchCount} สาขา (คิดจริงตามวันที่เปิด)</td>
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
