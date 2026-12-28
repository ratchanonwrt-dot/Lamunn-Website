"use client";

import { useCallback, useState } from "react";
import { useServerRefresh } from "../useServerRefresh";

export const inputCls =
  "w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
export const primaryBtn =
  "inline-flex items-center justify-center gap-1.5 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50";
export const secondaryBtn =
  "inline-flex items-center justify-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50";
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
    <p role="alert" className="mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
      {children}
    </p>
  ) : null;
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
