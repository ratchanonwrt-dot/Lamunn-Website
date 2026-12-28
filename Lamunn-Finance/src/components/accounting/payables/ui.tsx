"use client";

import { useCallback, useState } from "react";
import clsx from "clsx";
import { PAYABLE_STATUS_LABEL, type BillTiming, type PayableStatus } from "@/lib/accounting/payables/logic";
import { useServerRefresh } from "../useServerRefresh";

export const inputCls =
  "w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
export const primaryBtn =
  "inline-flex items-center justify-center gap-1.5 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50";
export const secondaryBtn =
  "inline-flex items-center justify-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50";
/** ปุ่มเขียว = ขั้นนี้เสร็จ งานไปต่อ ใช้ความหมายเดียวกันทั้งสามหน้า */
export const goBtn =
  "inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-5 py-2.5 text-base font-semibold text-white hover:bg-emerald-800 disabled:bg-gray-200 disabled:text-gray-500";
// แยกจาก dangerBtn เพราะซ้อนสีทับกันแล้วพื้นขาวชนะ ตัวหนังสือขาวจะมองไม่เห็น
export const dangerSolidBtn =
  "inline-flex items-center justify-center gap-1.5 rounded-lg bg-red-700 px-5 py-2.5 text-base font-semibold text-white hover:bg-red-800 disabled:bg-gray-200 disabled:text-gray-500";
export const dangerBtn =
  "inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-2 text-sm text-red-700 hover:bg-red-50 disabled:opacity-50";

/** เรียก API แล้วรีเฟรชหน้า + บอกเมนูซ้ายให้นับงานค้างใหม่ คืนผลลัพธ์ หรือ null เมื่อไม่สำเร็จ */
export function usePayableApi() {
  const { refresh, refreshing } = useServerRefresh();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const call = useCallback(
    async (url: string, method: string, body?: unknown): Promise<any | null> => {
      setBusy(true);
      setError(null);
      try {
        const isForm = body instanceof FormData;
        const res = await fetch(url, {
          method,
          headers: body && !isForm ? { "Content-Type": "application/json" } : undefined,
          body: isForm ? body : body ? JSON.stringify(body) : undefined,
        });
        const json = await res.json().catch(() => null);
        if (!res.ok) {
          setError(json?.error === "unauthorized" ? "กรุณาเข้าสู่ระบบใหม่ หรือไม่มีสิทธิ์" : json?.error ?? "ทำรายการไม่สำเร็จ กรุณาลองใหม่");
          return null;
        }
        return json;
      } catch {
        setError("เชื่อมต่อระบบไม่ได้ กรุณาลองใหม่");
        return null;
      } finally {
        setBusy(false);
        refresh();
        window.dispatchEvent(new Event("payables-changed"));
      }
    },
    [refresh]
  );
  return { call, busy: busy || refreshing, error, setError };
}

export function ErrorText({ children }: { children: string | null }) {
  return children ? (
    <p role="alert" className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
      {children}
    </p>
  ) : null;
}

const STATUS_COLOR: Record<PayableStatus, string> = {
  PENDING: "bg-amber-100 text-amber-900",
  DUPLICATE: "bg-red-100 text-red-800",
  APPROVED: "bg-brand-100 text-brand-800",
  IN_ROUND: "bg-brand-100 text-brand-800",
  SENT: "bg-amber-100 text-amber-900",
  PAID: "bg-emerald-100 text-emerald-800",
  UNMATCHED: "bg-red-100 text-red-800",
  REJECTED: "bg-gray-200 text-gray-700",
};

export function StatusChip({ status }: { status: PayableStatus }) {
  return <span className={clsx("inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold", STATUS_COLOR[status])}>{PAYABLE_STATUS_LABEL[status]}</span>;
}

export const AdvanceChip = () => <span className="ml-2 inline-block rounded-full bg-violet-100 px-2.5 py-0.5 text-xs font-semibold text-violet-900">กรรมการสำรองจ่าย</span>;

/** เตือนเฉพาะบิลที่เสี่ยงจ่ายไม่ทัน บิลปกติไม่ต้องมีป้าย จะได้เห็นใบที่ต้องรีบทันที */
export function TimingChip({ timing }: { timing: BillTiming }) {
  if (!timing.label) return null;
  return <span className={clsx("inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold", timing.level === "late" ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-900")}>{timing.label}</span>;
}

/** ป้ายใหญ่บนสุดของแต่ละหน้า ตอบคำถามแรกที่คนเปิดเข้ามา: วันนี้มีอะไร */
export function Hero({ eyebrow, title, notes, children }: { eyebrow: string; title: string; notes: (string | false | null)[]; children?: React.ReactNode }) {
  return (
    <section className="mb-4 grid gap-x-8 gap-y-4 rounded-2xl bg-brand-700 p-5 text-white sm:p-6 lg:grid-cols-2">
      <div>
        <p className="text-sm font-medium text-brand-100">{eyebrow}</p>
        <p className="mt-1 text-2xl font-bold leading-tight sm:text-3xl">{title}</p>
        <ul className="mt-2 space-y-0.5 text-sm text-brand-50">{notes.filter(Boolean).map((n) => <li key={String(n)}>{n}</li>)}</ul>
      </div>
      {children && <div className="min-w-0 self-center rounded-xl bg-white/10 px-4 py-2.5">{children}</div>}
    </section>
  );
}

/** หนึ่งโซน = หนึ่งเรื่อง หัวข้ออยู่ในแถบบนที่มีเส้นคั่น ให้เห็นขอบเขตชัดว่าอะไรอยู่กับอะไร */
export function Zone({ title, detail, aside, children }: { title: string; detail?: React.ReactNode; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-gray-200 bg-white shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 px-4 py-3 sm:px-5">
        <div><h2 className="text-lg font-bold text-gray-900">{title}</h2>{detail && <p className="text-sm text-gray-600">{detail}</p>}</div>
        {aside && <div className="flex flex-wrap items-center gap-2">{aside}</div>}
      </div>
      <div className="p-4 sm:p-5">{children}</div>
    </section>
  );
}

/** กล่องพับสำหรับของที่นานๆ ใช้ที ไม่ให้แย่งสายตาจากงานที่ต้องทำ */
export function Fold({ title, open, children }: { title: React.ReactNode; open?: boolean; children: React.ReactNode }) {
  return (
    <details open={open} className="rounded-2xl border border-gray-200 bg-white px-4 py-3">
      <summary className="cursor-pointer text-sm font-medium text-gray-700">{title}</summary>
      <div className="mt-3">{children}</div>
    </details>
  );
}

export function Field({ label, children, wide }: { label: string; children: React.ReactNode; wide?: boolean }) {
  return (
    <label className={wide ? "block sm:col-span-2" : "block"}>
      <span className="mb-1 block text-xs font-medium text-gray-500">{label}</span>
      {children}
    </label>
  );
}

export function LineStatus({ status, error, onResend, busy }: { status: string; error: string | null; onResend?: () => void; busy: boolean }) {
  if (status === "SENT") return <span className="text-xs text-emerald-700">แจ้งเจ้าของทาง LINE แล้ว</span>;
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-xs text-red-700">
      ยังไม่ได้แจ้ง LINE{error ? `: ${error}` : ""}
      {onResend && (
        <button type="button" onClick={onResend} disabled={busy} className="rounded border border-gray-300 px-2 py-0.5 text-gray-700 hover:bg-gray-50 disabled:opacity-50">
          ส่งอีกครั้ง
        </button>
      )}
    </span>
  );
}
