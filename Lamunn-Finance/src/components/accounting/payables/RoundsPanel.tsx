"use client";

import { useEffect, useState } from "react";
import clsx from "clsx";
import { Send } from "lucide-react";
import AccountingDateInput from "../AccountingDateInput";
import { formatAccountingDate } from "@/lib/accounting/dateFormat";
import { fmtSatang } from "@/lib/accounting/money";
import { PAYABLE_STATUS_LABEL, type PayableStatus } from "@/lib/accounting/payables/logic";
import { ErrorText, inputCls, LineStatus, primaryBtn, secondaryBtn, usePayableApi } from "./ui";

export interface RoundItem {
  id: string;
  payeeName: string;
  purpose: string;
  bank: string;
  accountNo: string | null;
  netSatang: number;
  dueDate: string | null;
  approvedByName: string | null;
  status: PayableStatus;
  tickedBy: string | null;
  note: string | null;
}
export interface RoundView {
  id: string;
  plannedDate: string;
  status: string;
  submittedBy: string | null;
  lineStatus: string;
  lineError: string | null;
  items: RoundItem[];
}

const total = (items: RoundItem[]) => fmtSatang(items.reduce((sum, i) => sum + i.netSatang, 0));

function ItemText({ item }: { item: RoundItem }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block font-medium text-gray-900">{item.purpose}</span>
      <span className="block text-xs text-gray-500">
        {[item.payeeName, item.bank, item.dueDate && `ครบกำหนด ${formatAccountingDate(item.dueDate)}`, item.approvedByName && `อนุมัติโดย ${item.approvedByName}`].filter(Boolean).join(" · ")}
      </span>
      {item.note && <span className="block text-xs text-amber-800">{item.note}</span>}
    </span>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="rounded border border-gray-300 px-2 py-1 text-xs text-gray-700 hover:bg-gray-50"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? "คัดลอกแล้ว" : label}
    </button>
  );
}

function OpenRound({ round, canPay }: { round: RoundView; canPay: boolean }) {
  const { call, busy, error } = usePayableApi();
  const url = `/api/accounting/payout-rounds/${round.id}`;
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  // ข้อมูลจริงจากเซิร์ฟเวอร์มาถึงแล้ว ทิ้งค่าที่เดาไว้ก่อนหน้า (กรณีอีกคนติ๊กพร้อมกัน)
  useEffect(() => setTicked({}), [round]);
  const isTicked = (item: RoundItem) => ticked[item.id] ?? item.tickedBy !== null;
  const done = round.items.filter(isTicked).length;

  async function tick(item: RoundItem, value: boolean) {
    setTicked((current) => ({ ...current, [item.id]: value }));
    const ok = await call(url, "PATCH", { action: "tick", payableId: item.id, ticked: value });
    if (!ok) setTicked((current) => ({ ...current, [item.id]: !value }));
  }

  return (
    <section className="rounded-xl border border-gray-200 bg-white p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold text-gray-900">รอบวันที่ {formatAccountingDate(round.plannedDate)}</h2>
        <p className="text-sm text-gray-600">ติ๊กแล้ว {done}/{round.items.length} · รวม {total(round.items)} บาท</p>
      </div>
      <ul className="mt-3 divide-y divide-gray-100">
        {round.items.map((item) => (
          <li key={item.id} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
            <label className={clsx("flex min-w-0 flex-1 items-center gap-3", canPay && "cursor-pointer")}>
              <input type="checkbox" className="h-5 w-5 shrink-0" disabled={!canPay} checked={isTicked(item)} onChange={(e) => tick(item, e.target.checked)} />
              <ItemText item={item} />
            </label>
            {canPay && item.accountNo && <CopyButton text={item.accountNo.replace(/\D/g, "")} label="คัดลอกเลขบัญชี" />}
            <span className="font-semibold text-gray-900">{fmtSatang(item.netSatang)}</span>
            {canPay && <button className="rounded px-2 py-1 text-xs text-gray-500 hover:bg-gray-100" disabled={busy} onClick={() => call(url, "PATCH", { action: "remove", payableId: item.id })}>เอาออกจากรอบ</button>}
          </li>
        ))}
      </ul>
      <div className="mt-3"><ErrorText>{error}</ErrorText></div>
      {canPay && (
        <div className="flex flex-wrap items-center gap-3">
          <button className={primaryBtn} disabled={busy || done < round.items.length} onClick={() => call(url, "PATCH", { action: "submit" })}>
            <Send size={15} />โอนรอบนี้แล้ว
          </button>
          <span className="text-xs text-gray-500">{done < round.items.length ? `ติ๊กอีก ${round.items.length - done} รายการจึงจะส่งได้` : "ระบบจะส่งรายการทั้งหมดให้เจ้าของทาง LINE"}</span>
        </div>
      )}
    </section>
  );
}

function SentRound({ round, canPay }: { round: RoundView; canPay: boolean }) {
  const { call, busy } = usePayableApi();
  const paid = round.items.filter((i) => i.status === "PAID").length;
  return (
    <details className="rounded-xl border border-gray-200 bg-white p-4">
      <summary className="cursor-pointer text-sm">
        <b className="font-semibold text-gray-900">รอบวันที่ {formatAccountingDate(round.plannedDate)}</b>
        <span className="text-gray-600"> · {round.items.length} รายการ รวม {total(round.items)} บาท · ยืนยันกับ statement แล้ว {paid} · ส่งโดย {round.submittedBy}</span>
      </summary>
      <div className="mt-2"><LineStatus status={round.lineStatus} error={round.lineError} busy={busy} onResend={canPay ? () => call(`/api/accounting/payout-rounds/${round.id}`, "PATCH", { action: "notify" }) : undefined} /></div>
      <ul className="mt-2 divide-y divide-gray-100">
        {round.items.map((item) => (
          <li key={item.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
            <ItemText item={item} />
            <span className={clsx("text-xs", item.status === "UNMATCHED" ? "text-red-700" : item.status === "PAID" ? "text-emerald-700" : "text-gray-500")}>{PAYABLE_STATUS_LABEL[item.status]}</span>
            <span className="font-semibold text-gray-900">{fmtSatang(item.netSatang)}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

export default function RoundsPanel({ approved, open, sent, defaultDate, canPay }: { approved: RoundItem[]; open: RoundView[]; sent: RoundView[]; defaultDate: string; canPay: boolean }) {
  const { call, busy, error } = usePayableApi();
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [date, setDate] = useState(defaultDate);
  const [target, setTarget] = useState("new");
  const chosen = approved.filter((i) => !excluded.has(i.id));
  // รอบที่เลือกไว้อาจถูกส่งไปแล้วโดยอีกคน
  const activeTarget = open.some((r) => r.id === target) ? target : "new";

  function toggle(id: string) {
    setExcluded((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }
  function submit() {
    const ids = chosen.map((i) => i.id);
    if (activeTarget === "new") void call("/api/accounting/payout-rounds", "POST", { plannedDate: date, ids });
    else void call(`/api/accounting/payout-rounds/${activeTarget}`, "PATCH", { action: "add", ids });
  }

  return (
    <div className="space-y-4">
      {open.map((round) => <OpenRound key={round.id} round={round} canPay={canPay} />)}

      <section className="rounded-xl border border-gray-200 bg-white p-4">
        <h2 className="font-semibold text-gray-900">อนุมัติแล้ว รอเข้ารอบ ({approved.length})</h2>
        {approved.length === 0 ? (
          <p className="mt-2 text-sm text-gray-500">ยังไม่มีรายการที่อนุมัติใหม่</p>
        ) : (
          <>
            <ul className="mt-3 divide-y divide-gray-100">
              {approved.map((item) => (
                <li key={item.id}>
                  <label className="flex cursor-pointer items-center gap-3 py-2.5 text-sm">
                    <input type="checkbox" className="h-4 w-4 shrink-0" disabled={!canPay} checked={!excluded.has(item.id)} onChange={() => toggle(item.id)} />
                    <ItemText item={item} />
                    <span className="font-semibold text-gray-900">{fmtSatang(item.netSatang)}</span>
                  </label>
                </li>
              ))}
            </ul>
            <div className="mt-3"><ErrorText>{error}</ErrorText></div>
            {canPay && (
              <div className="flex flex-wrap items-center gap-2">
                {open.length > 0 && (
                  <select value={activeTarget} onChange={(e) => setTarget(e.target.value)} aria-label="ใส่ในรอบ" className={clsx(inputCls, "sm:w-auto")}>
                    <option value="new">เปิดรอบใหม่</option>
                    {open.map((r) => <option key={r.id} value={r.id}>รอบวันที่ {formatAccountingDate(r.plannedDate)}</option>)}
                  </select>
                )}
                {activeTarget === "new" && <AccountingDateInput value={date} onChange={setDate} className={clsx(inputCls, "sm:w-44")} ariaLabel="วันที่ตั้งโอน" />}
                <button className={secondaryBtn} disabled={busy || chosen.length === 0} onClick={submit}>
                  {activeTarget === "new" ? "เปิดรอบ" : "เพิ่มเข้ารอบ"} {chosen.length} รายการ ({total(chosen)} บาท)
                </button>
              </div>
            )}
          </>
        )}
      </section>

      {sent.length > 0 && (
        <section className="space-y-2">
          <h2 className="pt-2 font-semibold text-gray-900">รอบที่ส่งแล้ว</h2>
          {sent.map((round) => <SentRound key={round.id} round={round} canPay={canPay} />)}
        </section>
      )}
    </div>
  );
}
