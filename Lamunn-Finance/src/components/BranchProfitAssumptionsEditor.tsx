"use client";

import { startTransition, useState } from "react";
import { useRouter } from "next/navigation";
import { useCanEdit } from "@/lib/RoleContext";
import { formatBaht } from "@/lib/format";

export interface AssumptionField {
  settingKey: string;
  label: string;
  value: number;
  kind: "percent" | "baht";
}

/** ชิปสมมติฐานที่ใช้คำนวณ — กดแล้วแก้ตัวเลขได้ (เฉพาะคนที่มีสิทธิ์แก้) เปลี่ยนแล้วกำไรย้อนหลังทุกเดือนคิดใหม่ทันที */
export default function BranchProfitAssumptionsEditor({ fields }: { fields: AssumptionField[] }) {
  const canEdit = useCanEdit("BRANCH_PROFIT");
  return (
    <div className="flex flex-wrap gap-2">
      {fields.map((f) => (
        <AssumptionChip key={f.settingKey} field={f} canEdit={canEdit} />
      ))}
    </div>
  );
}

function AssumptionChip({ field, canEdit }: { field: AssumptionField; canEdit: boolean }) {
  const router = useRouter();
  const [value, setValue] = useState(field.value);
  const [editing, setEditing] = useState(false);
  const toDraft = (v: number) => (field.kind === "percent" ? String(Math.round(v * 10000) / 100) : String(v));
  const [draft, setDraft] = useState(toDraft(field.value));
  const [error, setError] = useState<string | null>(null);

  const display = field.kind === "percent" ? `${(value * 100).toLocaleString("th-TH", { maximumFractionDigits: 2 })}%` : `${formatBaht(value)} บาท`;

  async function save() {
    const n = Number(draft);
    if (!Number.isFinite(n) || n < 0) {
      setError("ตัวเลขไม่ถูกต้อง");
      return;
    }
    const next = field.kind === "percent" ? n / 100 : n;
    const previous = value;
    setValue(next);
    setEditing(false);
    setError(null);
    const res = await fetch("/api/branch-profit/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: field.settingKey, value: next }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setValue(previous);
      setError(data.error ?? "บันทึกไม่สำเร็จ");
      return;
    }
    startTransition(() => router.refresh());
  }

  if (editing) {
    return (
      <span className="flex items-center gap-1 rounded-lg border border-brand-300 bg-white px-2 py-1 text-xs">
        <span className="text-gray-500">{field.label}</span>
        <input
          autoFocus
          type="number"
          step="0.01"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") save();
            if (e.key === "Escape") setEditing(false);
          }}
          className="w-20 rounded border border-gray-200 px-1 py-0.5 text-right outline-none focus:border-brand-400"
        />
        <span className="text-gray-400">{field.kind === "percent" ? "%" : "บาท"}</span>
        <button onClick={save} className="ml-1 font-medium text-brand-700">
          บันทึก
        </button>
      </span>
    );
  }

  return (
    <span className="flex flex-col">
      <button
        type="button"
        disabled={!canEdit}
        onClick={() => {
          setDraft(toDraft(value));
          setEditing(true);
        }}
        className="rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1 text-xs text-gray-600 enabled:hover:border-brand-300 enabled:hover:bg-white"
      >
        {field.label} <span className="font-semibold text-gray-800">{display}</span>
      </button>
      {error && <span className="mt-0.5 text-[11px] text-rose-600">{error}</span>}
    </span>
  );
}
