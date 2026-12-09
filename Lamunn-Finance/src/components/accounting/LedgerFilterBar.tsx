"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Download, Loader2 } from "lucide-react";
import AccountCombobox from "./AccountCombobox";
import type { ReportPeriodMode } from "@/lib/accounting/reportPeriod";

interface AccountOption {
  id: string;
  code: string;
  nameTh: string;
}

/** ตัวกรองของหน้าบัญชีแยกประเภท — เลือกบัญชี + เลื่อนเดือน
 *
 * ไม่ใช้ MonthFilterBar ร่วมกับหน้าอื่น เพราะตัวนั้นต่อ "?year=..." เข้ากับ basePath ตรง ๆ
 * ซึ่งจะทำ URL พังเมื่อมี accountId ติดอยู่แล้ว — ที่นี่ประกอบ query string เองทั้งชุด
 * ทำให้เปลี่ยนเดือนแล้วยังอยู่ที่บัญชีเดิม และเปลี่ยนบัญชีแล้วยังอยู่เดือนเดิม
 *
 * วิ่งผ่าน useTransition เพื่อโชว์ว่ากำลังโหลด — แถบโหลดกลางของเว็บจับเฉพาะคลิกลิงก์ ไม่จับ router.push */
export default function LedgerFilterBar({
  accounts,
  accountId,
  year,
  month,
  mode,
  from,
  to,
}: {
  accounts: AccountOption[];
  accountId: string;
  year: number;
  month: number;
  mode: ReportPeriodMode;
  from: string;
  to: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function periodQuery() {
    const qs = new URLSearchParams();
    if (mode === "all") qs.set("scope", "all");
    else if (mode === "range") { qs.set("scope", "range"); qs.set("from", from); qs.set("to", to); }
    else { qs.set("year", String(year)); qs.set("month", String(month)); }
    return qs;
  }

  function go(nextAccountId: string) {
    const qs = periodQuery();
    if (nextAccountId) qs.set("accountId", nextAccountId);
    startTransition(() => router.push(`/accounting/ledger?${qs}`));
  }

  const exportUrl = (selectedAccountId?: string) => {
    const qs = periodQuery();
    if (selectedAccountId) qs.set("accountId", selectedAccountId);
    return `/api/accounting/ledger/export?${qs}`;
  };

  return (
    <div aria-busy={pending} className={`mb-4 flex flex-wrap items-end gap-3 rounded-xl border border-gray-200 bg-white p-4 transition-opacity ${pending ? "opacity-70" : ""}`}>
      <div className="w-full sm:w-96">
        <p className="mb-1 text-xs text-gray-500">เลือกบัญชี</p>
        <AccountCombobox
          accounts={accounts}
          value={accountId}
          placeholder="— พิมพ์รหัสหรือชื่อบัญชีเพื่อค้นหา —"
          onChange={go}
        />
      </div>

      {accountId && (
        <>
          <a
            href={exportUrl(accountId)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-700"
          >
            <Download size={15} aria-hidden="true" /> Excel บัญชีนี้
          </a>
          <button
            type="button"
            onClick={() => go("")}
            className="rounded-lg px-2.5 py-2 text-sm text-gray-500 underline hover:text-gray-700"
          >
            ดูทุกบัญชี
          </button>
        </>
      )}

      <a
        href={exportUrl()}
        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700 hover:bg-emerald-100"
      >
        <Download size={15} aria-hidden="true" /> Excel ทุกบัญชี
      </a>

      {pending && (
        <span className="flex items-center gap-1.5 py-2 text-sm text-brand-700">
          <Loader2 size={14} className="animate-spin" /> กำลังโหลด...
        </span>
      )}
    </div>
  );
}
