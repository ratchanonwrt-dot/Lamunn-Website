"use client";

import { useRef, useState } from "react";
import clsx from "clsx";
import { Banknote, CalendarClock, Link2, RefreshCw, Upload, X } from "lucide-react";
import { formatAccountingDate } from "@/lib/accounting/dateFormat";
import { fmtSatang } from "@/lib/accounting/money";
import { prepareStatement } from "./statementPdf";
import { dayLabel } from "@/lib/accounting/payables/logic";
import { ErrorText, Fold, goBtn, inputCls, LineStatus, primaryBtn, secondaryBtn, usePayableApi, Zone } from "./ui";

export interface ReconItem {
  id: string;
  payeeName: string;
  purpose: string;
  netSatang: number;
  plannedDate: string | null;
  note: string | null;
}
export interface OutLine {
  id: string;
  date: string;
  satang: number;
  text: string;
}
export interface StatementView {
  id: string;
  fileName: string;
  status: string;
  periodFrom: string | null;
  periodTo: string | null;
  errorMessage: string | null;
  warnings: string[];
  matched: number;
  lineCount: number;
  lineStatus: string;
  lineError: string | null;
}

const HOW = {
  requeue: { label: "ยังไม่ได้โอน", detail: "เอาไปตั้งโอนใหม่รอบหน้า", Icon: CalendarClock, color: "text-amber-600", on: "border-amber-500 bg-amber-50" },
  pair: { label: "โอนแล้ว แต่ยอดไม่ตรง", detail: "เลือกยอดจาก statement", Icon: Link2, color: "text-brand-600", on: "border-brand-600 bg-brand-50" },
  paid: { label: "จ่ายทางอื่นแล้ว", detail: "เงินสด หรือโอนจากบัญชีอื่น", Icon: Banknote, color: "text-emerald-700", on: "border-emerald-600 bg-emerald-50" },
  cancel: { label: "ไม่ต้องจ่ายแล้ว", detail: "ยกเลิกรายการนี้", Icon: X, color: "text-red-600", on: "border-red-500 bg-red-50" },
} as const;
type How = keyof typeof HOW;

function UnmatchedCard({ item, lines, canResolve }: { item: ReconItem; lines: OutLine[]; canResolve: boolean }) {
  const { call, busy, error } = usePayableApi();
  const [how, setHow] = useState<How | "">("");
  const [lineId, setLineId] = useState("");
  const [note, setNote] = useState("");
  // ยอดใกล้เคียงขึ้นก่อน เพราะสาเหตุที่พบบ่อยคือค่าธรรมเนียมหรือหักภาษีไม่ตรงบิล
  const sorted = [...lines].sort((a, b) => Math.abs(a.satang - item.netSatang) - Math.abs(b.satang - item.netSatang));

  return (
    <li className="rounded-2xl border border-gray-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <div className="min-w-0 flex-1 basis-52">
          <p className="text-lg font-bold text-gray-900">{item.payeeName}</p>
          <p className="text-base text-gray-700">{item.purpose}{item.plannedDate && ` · รอบวัน${dayLabel(item.plannedDate)}`}</p>
          {item.note && <p className="mt-1 text-sm text-red-700">{item.note}</p>}
        </div>
        <p className="whitespace-nowrap text-2xl font-bold text-gray-900">{fmtSatang(item.netSatang)} <span className="text-sm font-medium text-gray-600">บาท</span></p>
      </div>
      {canResolve && (
        <form
          className="mt-3 flex flex-wrap gap-2"
          onSubmit={(e) => { e.preventDefault(); void call(`/api/accounting/payables/${item.id}`, "PATCH", { action: "resolve", how, lineId, note }); }}
        >
          <fieldset className="grid w-full gap-2 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-semibold text-gray-800">รายการนี้เกิดอะไรขึ้น</legend>
            {(Object.keys(HOW) as How[]).map((key) => {
              const { label, detail, Icon, color, on } = HOW[key];
              return (
                <label key={key} className={clsx("flex cursor-pointer items-center gap-3 rounded-xl border-2 px-3 py-2.5 focus-within:ring-2 focus-within:ring-brand-300", how === key ? on : "border-gray-200 hover:bg-gray-50")}>
                  <input type="radio" className="sr-only" name={`how-${item.id}`} checked={how === key} onChange={() => setHow(key)} />
                  <Icon size={22} className={clsx("shrink-0", color)} aria-hidden />
                  <span><span className="block text-base font-semibold text-gray-900">{label}</span><span className="block text-sm text-gray-600">{detail}</span></span>
                </label>
              );
            })}
          </fieldset>
          {how === "pair" && (
            <select required value={lineId} onChange={(e) => setLineId(e.target.value)} aria-label="เงินออกใน statement" className={`${inputCls} sm:max-w-md`}>
              <option value="" disabled>เลือกเงินออกใน statement</option>
              {sorted.map((l) => <option key={l.id} value={l.id}>{formatAccountingDate(l.date)} · {fmtSatang(l.satang)} · {l.text}</option>)}
            </select>
          )}
          {how && how !== "requeue" && <input required value={note} onChange={(e) => setNote(e.target.value)} placeholder={how === "cancel" ? "ยกเลิกเพราะอะไร" : how === "paid" ? "โอนจากไหน วันไหน" : "ยอดต่างเพราะอะไร"} aria-label="หมายเหตุ" className={`${inputCls} sm:max-w-xs`} />}
          {how && <button className={goBtn} disabled={busy}>บันทึก</button>}
        </form>
      )}
      {error && <div className="mt-3"><ErrorText>{error}</ErrorText></div>}
    </li>
  );
}

function ItemList({ items }: { items: ReconItem[] }) {
  return (
    <ul className="divide-y divide-gray-100">
      {items.map((i) => (
        <li key={i.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
          <span className="min-w-0">
            <span className="block font-semibold text-gray-900">{i.payeeName}</span>
            <span className="block text-gray-700">{i.purpose}{i.plannedDate && ` · รอบวัน${dayLabel(i.plannedDate)}`}</span>
            {i.note && <span className="block text-amber-800">{i.note}</span>}
          </span>
          <span className="font-bold text-gray-900">{fmtSatang(i.netSatang)}</span>
        </li>
      ))}
    </ul>
  );
}

export default function ReconciliationPanel({
  unmatched, check, waiting, lines, statements, canResolve,
}: {
  unmatched: ReconItem[];
  check: ReconItem[];
  waiting: ReconItem[];
  lines: OutLine[];
  statements: StatementView[];
  canResolve: boolean;
}) {
  const { call, busy, error, setError } = usePayableApi();
  const [reading, setReading] = useState(false);
  const [locked, setLocked] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<string | null>(null);

  const report = (r: { paid: number; unmatched: number; lineError?: string | null } | null) =>
    setMessage(r && `ตรงกันเพิ่ม ${r.paid} รายการ ไม่พบยอดโอน ${r.unmatched} รายการ${r.lineError ? ` (แจ้ง LINE ไม่สำเร็จ: ${r.lineError})` : ""}`);

  async function upload(file: File) {
    setReading(true);
    setError(null);
    setMessage("กำลังอ่าน statement ใช้เวลาไม่เกิน 1 นาที อย่าเพิ่งปิดหน้านี้");
    try {
      const prepared = await prepareStatement(file, password);
      if (prepared.kind === "password") {
        setLocked(file);
        setMessage(null);
        if (prepared.wrong) setError("รหัสเปิดไฟล์ไม่ถูกต้อง");
        return;
      }
      setLocked(null);
      setPassword("");
      const body = new FormData();
      body.append("file", prepared.file);
      report(await call("/api/accounting/payout-statements", "POST", body));
    } catch (e) {
      setMessage(null);
      setError(e instanceof Error ? e.message : "เปิดไฟล์นี้ไม่ได้");
    } finally {
      setReading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  return (
    <div className="space-y-4">
      {canResolve && (
        <Zone title="อัปโหลด statement" detail="ไฟล์จากธนาคาร PDF, Excel, CSV หรือรูป ระบบจะเทียบยอดให้ทันที">
          <input ref={fileInput} type="file" hidden accept=".pdf,.jpg,.jpeg,.png,.xlsx,.csv,.txt" onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])} />
          <button
            type="button"
            disabled={busy || reading}
            onClick={() => fileInput.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); if (e.dataTransfer.files[0]) void upload(e.dataTransfer.files[0]); }}
            className="flex w-full flex-col items-center gap-2 rounded-xl border-2 border-dashed border-brand-300 bg-brand-50 px-4 py-6 text-brand-800 transition-colors hover:bg-brand-100 disabled:opacity-60"
          >
            <Upload size={26} aria-hidden />
            <span className="text-base font-semibold">{reading ? "กำลังอ่านไฟล์…" : "กดเพื่อเลือกไฟล์ หรือลากไฟล์มาวาง"}</span>
          </button>
        </Zone>
      )}
      {locked && (
        <form className="rounded-xl border border-gray-200 bg-white p-4" onSubmit={(e) => { e.preventDefault(); void upload(locked); }}>
          <p className="text-sm font-medium text-gray-900">ไฟล์ {locked.name} ติดรหัส</p>
          <p className="mt-1 text-sm text-gray-500">ใส่รหัสเปิดไฟล์ที่ธนาคารกำหนด รหัสใช้เปิดไฟล์ในเครื่องนี้เท่านั้น ระบบไม่เก็บไว้</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <input autoFocus required type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} aria-label="รหัสเปิดไฟล์" className={`${inputCls} sm:max-w-xs`} />
            <button className={primaryBtn} disabled={busy || reading}>เปิดไฟล์</button>
            <button type="button" className={secondaryBtn} onClick={() => { setLocked(null); setPassword(""); setError(null); }}>ยกเลิก</button>
          </div>
        </form>
      )}
      {message && <p role="status" className="rounded-lg bg-brand-50 px-3 py-2 text-sm font-medium text-brand-800">{message}</p>}
      <ErrorText>{error}</ErrorText>

      {unmatched.length > 0 && (
        <section>
          <h2 className="mb-2 flex items-center gap-2 text-lg font-bold text-gray-900">รายการไม่สำเร็จ <span className="rounded-full bg-red-600 px-2.5 text-sm leading-6 text-white">{unmatched.length}</span></h2>
          <ul className="space-y-3">{unmatched.map((i) => <UnmatchedCard key={i.id} item={i} lines={lines} canResolve={canResolve} />)}</ul>
        </section>
      )}

      {check.length > 0 && (
        <details className="rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3">
          <summary className="cursor-pointer text-base font-semibold text-amber-950">ยอดตรงแล้ว แต่ควรดูผู้รับอีกครั้ง {check.length} รายการ</summary>
          <div className="mt-2 rounded-lg bg-white px-3"><ItemList items={check} /></div>
        </details>
      )}
      <div className="grid items-start gap-3 lg:grid-cols-2">
      {waiting.length > 0 && <Fold title={`ตั้งโอนแล้ว รอเช็คกับ statement ${waiting.length} รายการ`}><ItemList items={waiting} /></Fold>}
      {lines.length > 0 && (
        <Fold title={`เงินออกจากบัญชีที่ไม่ได้อยู่ในรอบโอน ${lines.length} รายการ`}>
          <ul className="divide-y divide-gray-100">
            {lines.map((l) => (
              <li key={l.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
                <span className="min-w-0 text-gray-700">{formatAccountingDate(l.date)} · {l.text}</span>
                <span className="font-bold text-gray-900">{fmtSatang(l.satang)}</span>
              </li>
            ))}
          </ul>
        </Fold>
      )}
      {statements.length > 0 && (
        // ไฟล์ล่าสุดที่อ่านไม่ผ่านหรือแจ้ง LINE ไม่ได้ต้องเห็นทันที ไม่ให้ซ่อนอยู่ในกล่องพับ
        <Fold title={`statement ที่อัปโหลดแล้ว ${statements.length} ไฟล์`} open={statements[0].status !== "DONE" || statements[0].lineStatus !== "SENT"}>
          <ul className="divide-y divide-gray-100">
            {statements.map((s) => (
              <li key={s.id} className="py-3 text-sm">
                <p className="font-medium text-gray-900">{s.fileName}</p>
                {s.status === "DONE" ? (
                  <>
                    <p className="text-xs text-gray-500">{formatAccountingDate(s.periodFrom)} ถึง {formatAccountingDate(s.periodTo)} · เงินออก {s.lineCount} รายการ · ตรงกับรอบโอน {s.matched}</p>
                    {s.warnings.map((w) => <p key={w} className="text-xs text-amber-800">{w}</p>)}
                    <LineStatus status={s.lineStatus} error={s.lineError} busy={busy} onResend={canResolve ? () => call(`/api/accounting/payout-statements/${s.id}`, "PATCH", { action: "notify" }) : undefined} />
                  </>
                ) : (
                  <p className="flex flex-wrap items-center gap-2 text-xs text-red-700">
                    {s.errorMessage ?? "ยังตรวจไม่เสร็จ"}
                    {canResolve && <button className="rounded border border-gray-300 px-2 py-0.5 text-gray-700 hover:bg-gray-50 disabled:opacity-50" disabled={busy} onClick={async () => report(await call(`/api/accounting/payout-statements/${s.id}`, "PATCH", { action: "retry" }))}>ตรวจอีกครั้ง</button>}
                  </p>
                )}
              </li>
            ))}
          </ul>
          {canResolve && <button className={clsx(secondaryBtn, "mt-2")} disabled={busy} onClick={async () => report(await call("/api/accounting/payout-statements", "PATCH"))}><RefreshCw size={15} />เทียบยอดใหม่อีกครั้ง</button>}
        </Fold>
      )}
      </div>
    </div>
  );
}
