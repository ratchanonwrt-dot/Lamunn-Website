"use client";

import { createContext, useContext } from "react";
import clsx from "clsx";
import { Plus, Trash2 } from "lucide-react";
import { fmtSatang } from "@/lib/accounting/money";
import { CATEGORY_GROUPS, categoryLabel, categoryShort, type Category } from "@/lib/accounting/payables/categories";
import { parseBaht } from "@/lib/accounting/payables/logic";
import { inputCls, secondaryBtn } from "./ui";

/** หมวดอยู่ในฐานข้อมูล หน้าเป็นคนโหลดแล้วส่งลงมาครั้งเดียว ช่องเลือกหมวดซึ่งอยู่ลึกหลายชั้นจะได้ไม่ต้องรับต่อกันมา */
const Categories = createContext<Category[]>([]);
export const CategoryProvider = ({ categories, children }: { categories: Category[]; children: React.ReactNode }) => <Categories.Provider value={categories}>{children}</Categories.Provider>;

export function CategoryName({ value, short }: { value: string | null | undefined; short?: boolean }) {
  const categories = useContext(Categories);
  return <>{short ? categoryShort(categories, value) : categoryLabel(categories, value)}</>;
}

export function CategorySelect({ value, onChange, disabled, required, label = "หมวดค่าใช้จ่าย", className }: {
  value: string;
  onChange: (category: string) => void;
  disabled?: boolean;
  required?: boolean;
  label?: string;
  className?: string;
}) {
  // หมวดที่เลิกใช้แล้วเลือกใหม่ไม่ได้ แต่บิลที่ใช้อยู่ต้องยังเห็นชื่อ
  const categories = useContext(Categories).filter((c) => c.isActive || c.key === value);
  return (
    <select aria-label={label} required={required} disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)} className={clsx(inputCls, !value && "text-gray-600", className)}>
      <option value="" disabled={required}>เลือกหมวด</option>
      {CATEGORY_GROUPS.map((group) => (
        <optgroup key={group.key} label={group.label}>
          {categories.filter((c) => c.groupKey === group.key).map((c) => <option key={c.key} value={c.key}>{c.label}{!c.isActive && " (เลิกใช้แล้ว)"}</option>)}
        </optgroup>
      ))}
    </select>
  );
}

export interface ItemForm {
  description: string;
  category: string;
  amount: string;
  rentExtra?: boolean;
}
export const blankItem: ItemForm = { description: "", category: "", amount: "" };
export const itemsTotal = (items: ItemForm[]) => items.reduce((sum, i) => sum + (parseBaht(i.amount) ?? 0), 0);

/** แยกยอดเดียวเป็นหลายหมวด — target คือยอดบิลที่ต้องรวมให้ได้พอดี ส่วนกรรมการสำรองจ่ายไม่มี target เพราะยอดโอนมาจากผลรวม */
export function ItemsEditor({ items, onChange, target, blank = blankItem, addLabel = "เพิ่มรายการย่อย" }: { items: ItemForm[]; onChange: (items: ItemForm[]) => void; target?: number | null; blank?: ItemForm; addLabel?: string }) {
  const total = itemsTotal(items);
  const left = target == null ? 0 : target - total;
  const set = (index: number, patch: Partial<ItemForm>) => onChange(items.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  return (
    <div className="rounded-xl border border-gray-200 bg-gray-50 p-3">
      <ul className="space-y-2">
        {items.map((item, i) => (
          <li key={i} className="grid grid-cols-[1fr_auto] gap-2 rounded-lg border border-gray-200 bg-white p-2.5 sm:grid-cols-[minmax(0,5fr)_minmax(0,5fr)_7.5rem_auto]">
            <input required value={item.description} onChange={(e) => set(i, { description: e.target.value })} placeholder="ค่าอะไร" aria-label={`รายการที่ ${i + 1} ค่าอะไร`} className={clsx(inputCls, "col-span-2 sm:col-span-1")} />
            <CategorySelect required value={item.category} onChange={(category) => set(i, { category })} label={`รายการที่ ${i + 1} หมวด`} className="col-span-2 sm:col-span-1" />
            <input required inputMode="decimal" value={item.amount} onChange={(e) => set(i, { amount: e.target.value })} placeholder="0.00" aria-label={`รายการที่ ${i + 1} ยอดเงิน`} className={clsx(inputCls, "text-right tabular-nums")} />
            <button type="button" onClick={() => onChange(items.filter((_, n) => n !== i))} aria-label={`ลบรายการที่ ${i + 1}`} className="rounded-lg px-2 text-gray-500 hover:bg-red-50 hover:text-red-700"><Trash2 size={16} /></button>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <button type="button" className={secondaryBtn} onClick={() => onChange([...items, blank])}><Plus size={15} />{addLabel}</button>
        <p className="text-right text-sm text-gray-700">
          รวม <b className="text-lg tabular-nums text-gray-900">{fmtSatang(total)}</b> บาท
          {left !== 0 && <span className="block font-medium text-red-700">{left > 0 ? `ยังขาดอีก ${fmtSatang(left)}` : `เกินยอดบิล ${fmtSatang(-left)}`} บาท</span>}
        </p>
      </div>
    </div>
  );
}
