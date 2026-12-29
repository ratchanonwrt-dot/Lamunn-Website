"use client";

import { useEffect, useState } from "react";
import clsx from "clsx";
import { Check, Copy, Send } from "lucide-react";
import AccountingDateInput from "../AccountingDateInput";
import { formatAccountingDate } from "@/lib/accounting/dateFormat";
import { fmtSatang } from "@/lib/accounting/money";
import { dayLabel, type BillTiming, type PayableStatus } from "@/lib/accounting/payables/logic";
import { AdvanceChip, ErrorText, Fold, goBtn, inputCls, LineStatus, StatusChip, TimingChip, usePayableApi, Zone } from "./ui";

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
  timing: BillTiming | null;
  isAdvance: boolean;
  /** รายการข้างในของยอดที่รวมหลายอย่าง โอนเป็นก้อนเดียว */
  details: { id: string; text: string; satang: number }[];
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
      <span className="block text-base font-semibold text-gray-900">{item.payeeName}{item.isAdvance && <AdvanceChip />}</span>
      <span className="block text-sm text-gray-700">{item.purpose}{item.dueDate && ` · ครบกำหนด ${formatAccountingDate(item.dueDate)}`}</span>
      {item.timing?.label && <span className="mt-1 block"><TimingChip timing={item.timing} /></span>}
      {item.note && <span className="block text-sm text-amber-800">{item.note}</span>}
    </span>
  );
}

/** อยู่นอก label ของช่องติ๊ก ไม่งั้นกดกางดูรายการแล้วจะติ๊กไปด้วย */
function Details({ item }: { item: RoundItem }) {
  if (item.details.length === 0) return null;
  return (
    <details className="mt-2 pl-10 text-sm">
      <summary className="cursor-pointer font-medium text-gray-700">รวม {item.details.length} รายการ โอนครั้งเดียว</summary>
      <ul className="mt-1 divide-y divide-gray-200 rounded-lg bg-gray-50 px-3">
        {item.details.map((d) => <li key={d.id} className="flex justify-between gap-4 py-1.5"><span>{d.text}</span><span className="tabular-nums">{fmtSatang(d.satang)}</span></li>)}
      </ul>
    </details>
  );
}

function Amount({ satang }: { satang: number }) {
  return <span className="whitespace-nowrap text-lg font-bold text-gray-900">{fmtSatang(satang)}</span>;
}

function CopyButton({ text, label }: { text: string; label: string }) {
  // เลขบัญชีเป็นตัวปุ่มเอง พนักงานเห็นเลขและคัดลอกได้ในจุดเดียว
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      title="คัดลอกเลขบัญชี"
      className={clsx("inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm font-medium", copied ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-brand-200 bg-brand-50 text-brand-800 hover:bg-brand-100")}
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? <Check size={14} /> : <Copy size={14} />}{copied ? "คัดลอกเลขแล้ว" : label}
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
    <Zone title={`รอบวัน${dayLabel(round.plannedDate)}`} detail="ตั้งโอนในแอปธนาคาร แล้วกลับมาติ๊กทีละรายการ" aside={<p className="text-xl font-bold tabular-nums text-gray-900">{total(round.items)} <span className="text-sm font-medium text-gray-600">บาท</span></p>}>
      <div className="flex items-center gap-3">
        <div className="h-3 flex-1 overflow-hidden rounded-full bg-gray-200" aria-hidden>
          <div className="h-full rounded-full bg-emerald-600" style={{ width: `${round.items.length ? (done / round.items.length) * 100 : 0}%` }} />
        </div>
        <span className="text-sm font-semibold text-gray-800">ตั้งโอนแล้ว {done} จาก {round.items.length}</span>
      </div>
      <ul className="mt-4 space-y-2">
        {round.items.map((item) => (
          <li key={item.id} className={clsx("rounded-xl border p-3", isTicked(item) ? "border-emerald-300 bg-emerald-50" : "border-gray-200 bg-white")}>
            <label className={clsx("flex items-center gap-3", canPay && "cursor-pointer")}>
              <input type="checkbox" className="h-7 w-7 shrink-0 accent-emerald-700" disabled={!canPay} checked={isTicked(item)} onChange={(e) => tick(item, e.target.checked)} />
              <ItemText item={item} />
              <Amount satang={item.netSatang} />
            </label>
            <Details item={item} />
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 pl-10">
              {item.accountNo ? <CopyButton text={item.accountNo.replace(/\D/g, "")} label={item.bank} /> : <span className="text-sm text-amber-800">{item.bank || "บิลไม่มีเลขบัญชี"}</span>}
              {canPay && !isTicked(item) && <button className="rounded px-2 py-1 text-sm text-gray-600 underline hover:text-gray-900" disabled={busy} onClick={() => call(url, "PATCH", { action: "remove", payableId: item.id })}>ยังไม่โอนรอบนี้</button>}
            </div>
          </li>
        ))}
      </ul>
      <div className="mt-3"><ErrorText>{error}</ErrorText></div>
      {canPay && (
        <button className={clsx(goBtn, "w-full py-3")} disabled={busy || done < round.items.length} onClick={() => call(url, "PATCH", { action: "submit" })}>
          {done < round.items.length ? `ติ๊กอีก ${round.items.length - done} รายการ ถึงจะส่งได้` : <><Send size={18} />โอนรอบนี้แล้ว แจ้งกลุ่มบัญชีทาง LINE</>}
        </button>
      )}
    </Zone>
  );
}

function SentRound({ round, canPay }: { round: RoundView; canPay: boolean }) {
  const { call, busy } = usePayableApi();
  const paid = round.items.filter((i) => i.status === "PAID").length;
  return (
    <details className="rounded-xl border border-gray-200 bg-white p-4">
      <summary className="cursor-pointer text-sm text-gray-700">
        <b className="text-base font-semibold text-gray-900">{dayLabel(round.plannedDate)}</b> · {round.items.length} รายการ · {total(round.items)} บาท
        <span className={clsx("ml-2 inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold", paid === round.items.length ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900")}>{paid === round.items.length ? "ยอดตรงครบ" : `ยอดตรง ${paid} จาก ${round.items.length}`}</span>
        {round.lineStatus !== "SENT" && <span className="ml-2 inline-block rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-800">ยังไม่ได้แจ้ง LINE</span>}
      </summary>
      <div className="mt-2 flex flex-wrap gap-x-3 text-xs text-gray-600"><span>ส่งโดย {round.submittedBy}</span><LineStatus status={round.lineStatus} error={round.lineError} busy={busy} onResend={canPay ? () => call(`/api/accounting/payout-rounds/${round.id}`, "PATCH", { action: "notify" }) : undefined} /></div>
      <ul className="mt-2 divide-y divide-gray-100">
        {round.items.map((item) => (
          <li key={item.id} className="flex flex-wrap items-center gap-3 py-2">
            <ItemText item={item} />
            <StatusChip status={item.status} />
            <Amount satang={item.netSatang} />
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
  // มีรอบเปิดอยู่แล้วมักต้องการเติมเข้ารอบเดิม
  const [target, setTarget] = useState(open[0]?.id ?? "new");
  const chosen = approved.filter((i) => !excluded.has(i.id));
  // รอบที่เลือกไว้อาจถูกส่งไปแล้วโดยอีกคน
  const activeTarget = target === "new" || open.some((r) => r.id === target) ? target : "new";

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

  const picker = (
    <>
      <ul className="space-y-2">
        {approved.map((item) => {
          const on = !excluded.has(item.id);
          return (
            <li key={item.id}>
              <label className={clsx("flex items-center gap-3 rounded-xl border p-3", canPay && "cursor-pointer", on ? "border-brand-300 bg-brand-50" : "border-gray-200 bg-white")}>
                <input type="checkbox" className="h-6 w-6 shrink-0 accent-brand-600" disabled={!canPay} checked={on} onChange={() => toggle(item.id)} />
                <ItemText item={item} />
                <Amount satang={item.netSatang} />
              </label>
              <Details item={item} />
            </li>
          );
        })}
      </ul>
      <div className="mt-3"><ErrorText>{error}</ErrorText></div>
      {canPay && (
        <div className="flex flex-wrap items-end gap-3">
          {open.length > 0 && (
            <label className="text-sm text-gray-700">
              <span className="mb-1 block">ใส่ในรอบไหน</span>
              <select value={activeTarget} onChange={(e) => setTarget(e.target.value)} className={clsx(inputCls, "sm:w-auto")}>
                {open.map((r) => <option key={r.id} value={r.id}>รอบวัน{dayLabel(r.plannedDate)}</option>)}
                <option value="new">เปิดรอบใหม่</option>
              </select>
            </label>
          )}
          {activeTarget === "new" && (
            <div className="text-sm text-gray-700">
              <span className="mb-1 block">วันที่โอน</span>
              <AccountingDateInput value={date} onChange={setDate} className={clsx(inputCls, "sm:w-44")} ariaLabel="วันที่ตั้งโอน" />
            </div>
          )}
          <button className={goBtn} disabled={busy || chosen.length === 0} onClick={submit}>
            {activeTarget === "new" ? "เริ่มรอบโอน" : "เพิ่มเข้ารอบ"} {chosen.length} รายการ · {total(chosen)} บาท
          </button>
        </div>
      )}
    </>
  );

  return (
    <div className="space-y-4">
      {open.map((round) => <OpenRound key={round.id} round={round} canPay={canPay} />)}

      {approved.length > 0 && (open.length > 0 ? (
        // มีรอบค้างอยู่ ให้ทำรอบนั้นจบก่อน บิลใหม่จึงพับไว้ ไม่ปนกับรายการที่กำลังติ๊ก
        <details className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3">
          <summary className="cursor-pointer text-base font-semibold text-amber-950">มีบิลใหม่ {approved.length} ใบ ยังไม่อยู่ในรอบ</summary>
          <div className="mt-3">{picker}</div>
        </details>
      ) : (
        <Zone title="บิลที่อนุมัติแล้ว" detail="ติ๊กบิลที่จะโอนรอบนี้ แล้วกดเริ่มรอบโอน">{picker}</Zone>
      ))}

      {sent.length > 0 && (
        <Fold title={`รอบที่ส่งแล้ว ${sent.length} รอบ`} open={sent.some((r) => r.lineStatus !== "SENT")}>
          <div className="space-y-2">{sent.map((round) => <SentRound key={round.id} round={round} canPay={canPay} />)}</div>
        </Fold>
      )}
    </div>
  );
}
