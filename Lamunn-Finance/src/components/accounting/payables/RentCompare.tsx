"use client";

import clsx from "clsx";
import { AlertTriangle, Check, ChevronDown } from "lucide-react";
import { fmtSatang } from "@/lib/accounting/money";
import { monthLabel, shiftMonth } from "@/lib/accounting/payables/logic";
import { RENT_KIND_LABEL, type RentCheck, type RentKind } from "@/lib/accounting/payables/rentLogic";
import { inputCls } from "./ui";

const baht = (satang: number | null) => (satang === null ? "คำนวณไม่ได้" : fmtSatang(satang));

export function rentVerdict(rent: RentCheck): string {
  if (rent.state === "unknown") return "เทียบไม่ได้";
  if (rent.state === "match") return rent.kind === "MINIMUM" ? "ตรงกับ Minimum" : "ตรงกับ POS";
  return `บิล${rent.state === "over" ? "มากกว่า" : "น้อยกว่า"} ${fmtSatang(Math.abs(rent.diffSatang!))}`;
}

/** ป้ายบนแถวบิลที่ปนกับบิลอื่น จึงต้องขึ้นต้นว่า "ค่าเช่า" ให้รู้ว่าตัวเลขต่างคือเรื่องอะไร */
export function RentChip({ rent }: { rent: RentCheck }) {
  const color = rent.state === "match" ? "bg-emerald-100 text-emerald-800" : rent.state === "unknown" ? "bg-amber-100 text-amber-900" : "bg-red-100 text-red-800";
  return <span className={clsx("rounded-full px-2.5 py-0.5 text-xs font-semibold", color)}>{rent.diffSatang === null || rent.state === "match" ? `ค่าเช่า${rentVerdict(rent)}` : `ค่าเช่า${rent.state === "over" ? "เกิน" : "ขาด"} ${fmtSatang(Math.abs(rent.diffSatang))}`}</span>;
}

/** แจ้งเตือนบรรทัดเดียวบนบิล กดแล้วค่อยเห็นว่าคำนวณมาอย่างไร บิลอื่นในหน้าเดียวกันจะได้ไม่ถูกเบียด */
export function RentNotice({ rent, open, onToggle }: { rent: RentCheck; open: boolean; onToggle: () => void }) {
  const good = rent.state === "match";
  const text = good ? `ค่าเช่า${rentVerdict(rent)} อนุมัติได้` : rent.state === "unknown" ? "ยังเทียบค่าเช่าไม่ได้ อนุมัติไม่ได้" : `ค่าเช่าไม่ตรง ${rentVerdict(rent)} บาท อนุมัติไม่ได้`;
  return (
    <button type="button" aria-expanded={open} onClick={onToggle} className={clsx("flex w-full items-center gap-3 rounded-xl border px-4 py-3 text-left", good ? "border-emerald-300 bg-emerald-50 text-emerald-900" : rent.state === "unknown" ? "border-amber-400 bg-amber-50 text-amber-950" : "border-red-300 bg-red-50 text-red-900")}>
      {good ? <Check size={20} strokeWidth={3} className="shrink-0" aria-hidden /> : <AlertTriangle size={20} className="shrink-0" aria-hidden />}
      <span className="min-w-0 flex-1 text-base font-bold">{text}</span>
      <span className="flex shrink-0 items-center gap-1 text-sm font-semibold underline underline-offset-4">{open ? "ซ่อน" : "ดูรายละเอียด"}<ChevronDown size={16} className={clsx("transition-transform", open && "rotate-180")} aria-hidden /></span>
    </button>
  );
}

/** คำถามเดียวของส่วนนี้: บิลห้างกับยอดที่เราคำนวณต่างกันเท่าไร จึงวางสองยอดคู่กันและส่วนต่างตัวใหญ่ */
export default function RentCompare({ rent, branches, canAct, busy, onTarget, onKind }: {
  rent: RentCheck;
  branches: { id: string; name: string }[];
  canAct: boolean;
  busy: boolean;
  onTarget: (target: { branchId: string; month: string }) => void;
  onKind: (kind: RentKind) => void;
}) {
  const good = rent.state === "match";
  const percent = rent.expectedSatang && rent.diffSatang !== null ? Math.abs((rent.diffSatang / rent.expectedSatang) * 100).toFixed(1) : null;
  // ย้อนหลังหนึ่งปีจากเดือนถัดไปของบิล พอสำหรับบิลที่มาช้าและบิลที่เก็บล่วงหน้า
  const months = Array.from({ length: 14 }, (_, i) => shiftMonth(rent.month, 2 - i));
  return (
    <section className={clsx("rounded-xl border p-4", good ? "border-emerald-300 bg-emerald-50" : rent.state === "unknown" ? "border-amber-400 bg-amber-50" : "border-red-300 bg-red-50")}>
      <p className={clsx("flex items-center gap-2 text-lg font-bold", good ? "text-emerald-900" : rent.state === "unknown" ? "text-amber-950" : "text-red-900")}>
        {good ? <Check size={20} strokeWidth={3} aria-hidden /> : <AlertTriangle size={20} aria-hidden />}
        {rentVerdict(rent)}{!good && rent.diffSatang !== null && " บาท"}{!good && percent && <span className="text-sm font-semibold">({percent}%)</span>}
      </p>
      <dl className="mt-3 grid grid-cols-2 gap-2 text-gray-900">
        {[["ค่าเช่าในบิล", rent.billSatang], [rent.kind === "FULL" ? "คำนวณจาก POS" : `${RENT_KIND_LABEL[rent.kind]} ที่ควรเก็บ`, rent.expectedSatang]].map(([label, satang]) => (
          <div key={label} className="rounded-lg bg-white px-3 py-2">
            <dt className="text-sm text-gray-600">{label}</dt>
            <dd className="text-lg font-bold tabular-nums">{baht(satang as number | null)}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <label className="text-sm text-gray-700">สาขา{rent.guessed.includes("branch") && " (ระบบเดาให้ ดูอีกที)"}
          <select className={clsx(inputCls, "mt-1")} disabled={!canAct || busy} value={rent.branchId ?? ""} onChange={(e) => onTarget({ branchId: e.target.value, month: rent.month })}>
            <option value="" disabled>เลือกสาขา</option>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
        </label>
        <label className="text-sm text-gray-700">ค่าเช่าเดือน{rent.guessed.includes("month") && " (ระบบเดาให้ ดูอีกที)"}
          <select className={clsx(inputCls, "mt-1")} disabled={!canAct || busy || !rent.branchId} value={rent.month} onChange={(e) => onTarget({ branchId: rent.branchId!, month: e.target.value })}>
            {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
          </select>
        </label>
      </div>
      <fieldset className="mt-3">
        <legend className="text-sm text-gray-700">บิลนี้เก็บค่าอะไร</legend>
        <div className="mt-1 flex flex-wrap gap-2">
          {(Object.keys(RENT_KIND_LABEL) as RentKind[]).map((kind) => (
            <button key={kind} type="button" aria-pressed={rent.kind === kind} disabled={!canAct || busy || (kind !== "FULL" && rent.kindBlocked !== null)} onClick={() => rent.kind !== kind && onKind(kind)} className={clsx("rounded-lg border px-4 py-2 text-sm font-semibold disabled:opacity-50", rent.kind === kind ? "border-brand-600 bg-brand-600 text-white" : "border-gray-300 bg-white text-gray-700 hover:bg-gray-50")}>{RENT_KIND_LABEL[kind]}</button>
          ))}
        </div>
        {rent.kindBlocked && <p className="mt-1 text-sm text-gray-700">เลือก Minimum หรือส่วนเกินไม่ได้: {rent.kindBlocked}</p>}
      </fieldset>
      {rent.hints.length > 0 && <ul className="mt-3 space-y-1 text-sm font-medium text-gray-900">{rent.hints.map((h) => <li key={h}>{h}</li>)}</ul>}
      {rent.basis.length > 0 && (
        <details className="mt-3 text-sm" open={!good}>
          <summary className="cursor-pointer font-medium text-gray-700">ยอดนี้คิดมาจากอะไร</summary>
          <dl className="mt-1 divide-y divide-gray-200 rounded-lg bg-white px-3">
            {rent.basis.map((b) => <div key={b.label} className="flex justify-between gap-4 py-1.5"><dt className="text-gray-700">{b.label}</dt><dd className="tabular-nums text-gray-900">{fmtSatang(b.satang)}</dd></div>)}
          </dl>
        </details>
      )}
    </section>
  );
}
