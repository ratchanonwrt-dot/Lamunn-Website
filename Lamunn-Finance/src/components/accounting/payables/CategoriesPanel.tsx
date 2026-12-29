"use client";

import { useEffect, useState } from "react";
import { Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import { CATEGORY_GROUPS, type Category } from "@/lib/accounting/payables/categories";
import { RENT_CATEGORY } from "@/lib/accounting/payables/rentLogic";
import { ErrorText, Fold, inputCls, primaryBtn, secondaryBtn, usePayableApi, Zone } from "./ui";

const URL = "/api/accounting/payables/categories";

function CategoryForm({ label = "", groupKey, canMove, busy, onSave, onCancel }: { label?: string; groupKey: string; canMove: boolean; busy: boolean; onSave: (label: string, groupKey: string) => void; onCancel: () => void }) {
  const [name, setName] = useState(label);
  const [group, setGroup] = useState(groupKey);
  return (
    <form className="flex flex-wrap gap-2 py-2" onSubmit={(e) => { e.preventDefault(); onSave(name.trim(), group); }}>
      <input autoFocus required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder="ชื่อหมวด" aria-label="ชื่อหมวด" className={`${inputCls} min-w-48 flex-[2]`} />
      {canMove && (
        <select value={group} onChange={(e) => setGroup(e.target.value)} aria-label="กลุ่ม" className={`${inputCls} min-w-48 flex-1`}>
          {CATEGORY_GROUPS.map((g) => <option key={g.key} value={g.key}>{g.label}</option>)}
        </select>
      )}
      <button className={primaryBtn} disabled={busy}>บันทึก</button>
      <button type="button" className={secondaryBtn} onClick={onCancel}>ยกเลิก</button>
    </form>
  );
}

export default function CategoriesPanel({ categories, canAct }: { categories: Category[]; canAct: boolean }) {
  const { call, busy, error } = usePayableApi();
  const [items, setItems] = useState(categories);
  const [adding, setAdding] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => setItems(categories), [categories]);
  const patch = (key: string, change: Partial<Category>) => setItems((prev) => prev.map((c) => (c.key === key ? { ...c, ...change } : c)));
  const retired = items.filter((c) => !c.isActive);

  async function add(label: string, groupKey: string) {
    setNotice(null);
    const done = await call(URL, "POST", { label, groupKey });
    if (!done) return;
    setItems((prev) => [...prev, { key: done.result, label, groupKey, isActive: true }]);
    setAdding(null);
  }
  async function edit(key: string, label: string, groupKey: string) {
    setNotice(null);
    if (!(await call(URL, "PATCH", { key, label, groupKey }))) return;
    patch(key, { label, groupKey });
    setEditing(null);
  }
  async function remove(c: Category) {
    setNotice(null);
    const done = await call(URL, "DELETE", { key: c.key });
    setRemoving(null);
    if (!done) return;
    if (done.result === "retired") {
      patch(c.key, { isActive: false });
      setNotice(`"${c.label}" มีบิลหรือคู่ค้าใช้อยู่ จึงย้ายไปที่ "เลิกใช้แล้ว" บิลเก่ายังอยู่ครบ`);
    } else setItems((prev) => prev.filter((x) => x.key !== c.key));
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-700">แก้ที่นี่แล้วช่องเลือกหมวดทุกหน้าและ AI ใช้ตามทันที เปลี่ยนชื่อหรือย้ายกลุ่มมีผลกับหน้าสรุปของเดือนก่อนๆ ด้วย</p>
      <ErrorText>{error}</ErrorText>
      {notice && <p role="status" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-950">{notice}</p>}
      {CATEGORY_GROUPS.map((group) => (
        <Zone
          key={group.key}
          title={group.label}
          detail={group.separate ? "ไม่บวกรวมในค่าใช้จ่ายของเดือน" : undefined}
          aside={canAct && adding !== group.key && <button className={secondaryBtn} onClick={() => setAdding(group.key)}><Plus size={15} />เพิ่มหมวด</button>}
        >
          <ul className="-my-2 divide-y divide-gray-100">
            {items.filter((c) => c.isActive && c.groupKey === group.key).map((c) => (
              <li key={c.key}>
                {editing === c.key ? (
                  <CategoryForm label={c.label} groupKey={c.groupKey} canMove={c.key !== RENT_CATEGORY} busy={busy} onSave={(label, groupKey) => void edit(c.key, label, groupKey)} onCancel={() => setEditing(null)} />
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span className="min-w-0 text-gray-900">{c.label}{c.key === RENT_CATEGORY && <span className="block text-sm text-gray-600">ใช้ตรวจค่าเช่ากับ POS เปลี่ยนชื่อได้ ลบไม่ได้</span>}</span>
                    {canAct && (removing === c.key ? (
                      <span className="flex gap-2">
                        <button className="rounded-lg bg-red-700 px-3 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50" disabled={busy} onClick={() => void remove(c)}>ยืนยันลบ</button>
                        <button className={secondaryBtn} onClick={() => setRemoving(null)}>ไม่ลบ</button>
                      </span>
                    ) : (
                      <span className="flex gap-1">
                        <button className="rounded-lg p-2 text-gray-600 hover:bg-gray-100" aria-label={`แก้ไข ${c.label}`} onClick={() => setEditing(c.key)}><Pencil size={16} /></button>
                        {c.key !== RENT_CATEGORY && <button className="rounded-lg p-2 text-gray-600 hover:bg-red-50 hover:text-red-700" aria-label={`ลบ ${c.label}`} onClick={() => setRemoving(c.key)}><Trash2 size={16} /></button>}
                      </span>
                    ))}
                  </div>
                )}
              </li>
            ))}
            {adding === group.key && <li><CategoryForm groupKey={group.key} canMove={false} busy={busy} onSave={(label, groupKey) => void add(label, groupKey)} onCancel={() => setAdding(null)} /></li>}
          </ul>
        </Zone>
      ))}
      {retired.length > 0 && (
        <Fold title={`เลิกใช้แล้ว ${retired.length} หมวด`} open>
          <ul className="divide-y divide-gray-100">
            {retired.map((c) => (
              <li key={c.key} className="flex items-center justify-between gap-2 py-2 text-gray-700">
                {c.label}
                {canAct && <button className={secondaryBtn} disabled={busy} onClick={async () => { setNotice(null); if (await call(URL, "PATCH", { key: c.key, restore: true })) patch(c.key, { isActive: true }); }}><RotateCcw size={14} />นำกลับมาใช้</button>}
              </li>
            ))}
          </ul>
        </Fold>
      )}
    </div>
  );
}
