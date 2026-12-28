"use client";

import { useRef, useState } from "react";
import clsx from "clsx";
import { RefreshCw, Upload } from "lucide-react";
import { formatAccountingDate } from "@/lib/accounting/dateFormat";
import { fmtSatang } from "@/lib/accounting/money";
import { prepareStatement } from "./statementPdf";
import { dangerBtn, ErrorText, inputCls, LineStatus, primaryBtn, secondaryBtn, usePayableApi } from "./ui";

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
  requeue: "ยังไม่ได้โอน ให้ตั้งโอนใหม่รอบหน้า",
  pair: "โอนแล้ว แต่ยอดไม่ตรง ขอเลือกจาก statement",
  paid: "โอนแล้วจากบัญชีอื่น หรือจ่ายเงินสด",
  cancel: "ยกเลิก ไม่ต้องจ่าย",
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
    <li className="rounded-xl border border-red-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-gray-900">{item.purpose}</p>
          <p className="text-sm text-gray-600">{item.payeeName}{item.plannedDate && ` · รอบ ${formatAccountingDate(item.plannedDate)}`}</p>
          {item.note && <p className="mt-1 text-sm text-red-700">{item.note}</p>}
        </div>
        <p className="text-lg font-bold text-gray-900">{fmtSatang(item.netSatang)}</p>
      </div>
      {canResolve && (
        <form
          className="mt-3 flex flex-wrap gap-2"
          onSubmit={(e) => { e.preventDefault(); void call(`/api/accounting/payables/${item.id}`, "PATCH", { action: "resolve", how, lineId, note }); }}
        >
          <fieldset className="grid w-full gap-2 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-medium text-gray-700">ยอดนี้เกิดอะไรขึ้น</legend>
            {Object.entries(HOW).map(([key, label]) => (
              <label key={key} className={clsx("flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm text-gray-800", how === key ? "border-brand-600 bg-brand-50" : "border-gray-200 hover:bg-gray-50")}>
                <input type="radio" name={`how-${item.id}`} checked={how === key} onChange={() => setHow(key as How)} />
                {label}
              </label>
            ))}
          </fieldset>
          {how === "pair" && (
            <select required value={lineId} onChange={(e) => setLineId(e.target.value)} aria-label="เงินออกใน statement" className={`${inputCls} sm:max-w-md`}>
              <option value="" disabled>เลือกเงินออกใน statement</option>
              {sorted.map((l) => <option key={l.id} value={l.id}>{formatAccountingDate(l.date)} · {fmtSatang(l.satang)} · {l.text}</option>)}
            </select>
          )}
          {how && how !== "requeue" && <input required value={note} onChange={(e) => setNote(e.target.value)} placeholder={how === "cancel" ? "ยกเลิกเพราะอะไร" : how === "paid" ? "โอนจากไหน วันไหน" : "ยอดต่างเพราะอะไร"} aria-label="หมายเหตุ" className={`${inputCls} sm:max-w-xs`} />}
          {how && <button className={how === "cancel" ? dangerBtn : primaryBtn} disabled={busy}>บันทึก</button>}
        </form>
      )}
      {error && <div className="mt-3"><ErrorText>{error}</ErrorText></div>}
    </li>
  );
}

function Simple({ title, items }: { title: string; items: ReconItem[] }) {
  if (items.length === 0) return null;
  return (
    <details className="rounded-xl border border-gray-200 bg-white p-4">
      <summary className="cursor-pointer text-sm font-semibold text-gray-900">{title} ({items.length})</summary>
      <ul className="mt-2 divide-y divide-gray-100">
        {items.map((i) => (
          <li key={i.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
            <span className="min-w-0"><span className="text-gray-900">{i.purpose}</span><br /><span className="text-xs text-gray-500">{i.payeeName}{i.plannedDate && ` · รอบ ${formatAccountingDate(i.plannedDate)}`}</span>{i.note && <><br /><span className="text-xs text-amber-800">{i.note}</span></>}</span>
            <span className="font-semibold text-gray-900">{fmtSatang(i.netSatang)}</span>
          </li>
        ))}
      </ul>
    </details>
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
        <div className="flex flex-wrap gap-2">
          <input ref={fileInput} type="file" hidden accept=".pdf,.jpg,.jpeg,.png,.xlsx,.csv,.txt" onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])} />
          <button className={primaryBtn} disabled={busy || reading} onClick={() => fileInput.current?.click()}><Upload size={15} />อัปโหลด statement</button>
          <button className={secondaryBtn} disabled={busy} onClick={async () => report(await call("/api/accounting/payout-statements", "PATCH"))}><RefreshCw size={15} />เทียบยอดใหม่อีกครั้ง</button>
        </div>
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
      {message && <p role="status" className="text-sm text-gray-700">{message}</p>}
      <ErrorText>{error}</ErrorText>

      <section>
        <h2 className="mb-2 font-semibold text-gray-900">รายการไม่สำเร็จ ค้างอยู่ {unmatched.length} รายการ</h2>
        {unmatched.length === 0 ? (
          <p className="rounded-xl border border-dashed border-gray-300 px-4 py-8 text-center text-sm text-gray-500">{waiting.length > 0 ? `มี ${waiting.length} รายการที่ตั้งโอนแล้ว รออัปโหลด statement` : "ไม่มียอดค้าง"}</p>
        ) : (
          <ul className="space-y-3">{unmatched.map((i) => <UnmatchedCard key={i.id} item={i} lines={lines} canResolve={canResolve} />)}</ul>
        )}
      </section>

      <Simple title="ยอดตรงแล้ว แต่ควรดูผู้รับอีกครั้ง" items={check} />
      <Simple title="ตั้งโอนแล้ว รอ statement ที่ครอบคลุมวันโอน" items={waiting} />

      {lines.length > 0 && (
        <details className="rounded-xl border border-gray-200 bg-white p-4">
          <summary className="cursor-pointer text-sm font-semibold text-gray-900">เงินออกที่ไม่อยู่ในรอบตั้งโอนใดเลย ({lines.length})</summary>
          <ul className="mt-2 divide-y divide-gray-100">
            {lines.map((l) => (
              <li key={l.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm">
                <span className="min-w-0 text-gray-600">{formatAccountingDate(l.date)} · {l.text}</span>
                <span className="font-semibold text-gray-900">{fmtSatang(l.satang)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      {statements.length > 0 && (
        <section>
          <h2 className="mb-2 pt-2 font-semibold text-gray-900">statement ที่อัปโหลด</h2>
          <ul className="divide-y divide-gray-100 rounded-xl border border-gray-200 bg-white px-4">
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
        </section>
      )}
    </div>
  );
}
