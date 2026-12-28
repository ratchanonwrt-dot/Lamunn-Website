"use client";

import { useRef, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import clsx from "clsx";
import { AlertTriangle, ArrowLeft, Check, FileText, History, Pencil, Plus, Search, Upload, X } from "lucide-react";
import AccountingDateInput from "../AccountingDateInput";
import { formatAccountingDate } from "@/lib/accounting/dateFormat";
import { fmtSatang, toBaht } from "@/lib/accounting/money";
import { PAYABLE_STATUS_LABEL, type PayableStatus } from "@/lib/accounting/payables/logic";
import { dangerBtn, ErrorText, Field, goBtn, inputCls, primaryBtn, secondaryBtn, StatusChip, usePayableApi } from "./ui";

export interface PayableRow {
  id: string;
  source: string;
  inboxId: string | null;
  payeeName: string;
  amountSatang: number;
  whtSatang: number;
  invoiceNo: string | null;
  invoiceDate: string | null;
  dueDate: string | null;
  payeeAddress: string | null;
  bankName: string | null;
  bankAccountNo: string | null;
  purpose: string;
  warnings: string[];
  status: PayableStatus;
  statusNote: string | null;
  approvedByName: string | null;
  createdAt: string;
  duplicateOf: { invoiceNo: string | null; createdAt: string; status: PayableStatus; inboxId: string | null } | null;
}
export interface FailedInbox {
  id: string;
  source: string;
  fileName: string;
  sender: string | null;
  subject: string | null;
  errorMessage: string | null;
  createdAt: string;
}

const SOURCE_LABEL: Record<string, string> = { LINE: "LINE", EMAIL: "อีเมล", UPLOAD: "อัปโหลด", MANUAL: "กรอกเอง" };
const fileUrl = (id: string) => `/api/accounting/payables/inbox/${id}`;
const plain = (satang: number) => (satang ? toBaht(satang).toFixed(2) : "");

const blankForm = {
  payeeName: "", amount: "", whtAmount: "", purpose: "", invoiceNo: "", dueDate: "", bankName: "", bankAccountNo: "", payeeAddress: "",
};
type Form = typeof blankForm;
const toForm = (row: PayableRow): Form => ({
  payeeName: row.payeeName,
  amount: plain(row.amountSatang),
  whtAmount: plain(row.whtSatang),
  purpose: row.purpose,
  invoiceNo: row.invoiceNo ?? "",
  dueDate: row.dueDate ?? "",
  bankName: row.bankName ?? "",
  bankAccountNo: row.bankAccountNo ?? "",
  payeeAddress: row.payeeAddress ?? "",
});

function BillFields({ form, setForm }: { form: Form; setForm: (form: Form) => void }) {
  const text = (key: keyof Form, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <input value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} className={inputCls} {...extra} />
  );
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Field label="ชื่อผู้รับเงิน" wide>{text("payeeName", { required: true })}</Field>
      <Field label="เป็นค่าอะไร (เจ้าของเห็นข้อความนี้ใน LINE)" wide>{text("purpose", { required: true })}</Field>
      <Field label="ยอดตามบิล (บาท)">{text("amount", { required: true, inputMode: "decimal" })}</Field>
      <Field label="หักภาษี ณ ที่จ่าย (บาท)">{text("whtAmount", { inputMode: "decimal", placeholder: "0.00" })}</Field>
      <Field label="เลขที่บิล">{text("invoiceNo")}</Field>
      <Field label="ครบกำหนด">
        <AccountingDateInput value={form.dueDate} onChange={(dueDate) => setForm({ ...form, dueDate })} className={inputCls} />
      </Field>
      <Field label="ธนาคาร">{text("bankName")}</Field>
      <Field label="เลขบัญชี">{text("bankAccountNo")}</Field>
      <Field label="ที่อยู่ / สถานที่ในบิล" wide>{text("payeeAddress")}</Field>
    </div>
  );
}

/** วันครบกำหนดเป็นสิ่งเดียวที่บอกความเร่งด่วน จึงให้สีตามเวลาที่เหลือ */
function DueChip({ due, today }: { due: string; today: string }) {
  const days = Math.round((Date.parse(due) - Date.parse(today)) / 86400e3);
  const [color, label] =
    days < 0 ? ["bg-red-100 text-red-800", "เลยกำหนด"] : days <= 3 ? ["bg-amber-100 text-amber-900", "ใกล้ครบกำหนด"] : ["bg-gray-100 text-gray-700", "ครบกำหนด"];
  return <span className={clsx("inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold", color)}>{label} {formatAccountingDate(due)}</span>;
}

function PayableCard({ row, today, canApprove, canEdit }: { row: PayableRow; today: string; canApprove: boolean; canEdit: boolean }) {
  const { call, busy, error } = usePayableApi();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Form>(() => toForm(row));
  const [remember, setRemember] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const url = `/api/accounting/payables/${row.id}`;
  const act = (body: object) => call(url, "PATCH", body);
  const actionable = canEdit && canApprove;
  const waiting = row.status === "PENDING" || row.status === "DUPLICATE";
  const problem = row.status === "DUPLICATE" || (row.status === "PENDING" && row.warnings.length > 0);

  async function approve() {
    const done = await act({ action: "approve", rememberPurpose: editing && remember, edit: editing ? form : undefined });
    if (done) setEditing(false);
  }

  return (
    <li className={clsx("rounded-xl border border-l-8 bg-white p-4", problem ? "border-red-200 border-l-red-500" : row.status === "PENDING" ? "border-amber-200 border-l-amber-400" : "border-gray-200 border-l-gray-300")}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-52">
          <p className="text-lg font-bold text-gray-900">{row.payeeName}</p>
          <p className="text-base text-gray-700">{row.purpose || <span className="font-medium text-red-700">ยังไม่ระบุว่าเป็นค่าอะไร กดแก้ไขเพื่อใส่</span>}</p>
        </div>
        <div className="sm:text-right">
          <p className="whitespace-nowrap text-2xl font-bold text-gray-900">{fmtSatang(row.amountSatang - row.whtSatang)} <span className="text-sm font-medium text-gray-600">บาท</span></p>
          {row.whtSatang > 0 && <p className="text-xs text-gray-600">ยอดบิล {fmtSatang(row.amountSatang)} หักภาษี {fmtSatang(row.whtSatang)}</p>}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-gray-700">
        {!waiting && <StatusChip status={row.status} />}
        {row.dueDate && (waiting ? <DueChip due={row.dueDate} today={today} /> : <span>ครบกำหนด {formatAccountingDate(row.dueDate)}</span>)}
        {(row.bankName || row.bankAccountNo) && <span>โอนเข้า {row.bankName} {row.bankAccountNo}</span>}
      </div>

      {row.duplicateOf && row.status === "DUPLICATE" && (
        <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-900">
          <b>ชื่อและยอดเหมือนบิลที่เคยเข้ามา</b> เมื่อ {formatAccountingDate(row.duplicateOf.createdAt)} (บิล {row.duplicateOf.invoiceNo ?? "ไม่มีเลขที่"} · {PAYABLE_STATUS_LABEL[row.duplicateOf.status]})
          {row.duplicateOf.inboxId && <> <a className="font-semibold underline" href={fileUrl(row.duplicateOf.inboxId)} target="_blank" rel="noreferrer">เปิดบิลเดิมมาเทียบ</a></>}
        </p>
      )}
      {row.warnings.length > 0 && waiting && (
        <ul className="mt-3 space-y-1 rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-900">
          {row.warnings.map((w) => (
            <li key={w} className="flex gap-2"><AlertTriangle size={16} className="mt-0.5 shrink-0 text-red-600" />{w}</li>
          ))}
        </ul>
      )}
      {row.statusNote && <p className="mt-2 text-sm text-gray-700">หมายเหตุ: {row.statusNote}</p>}

      {editing && (
        <div className="mt-4 border-t border-gray-100 pt-4">
          <BillFields form={form} setForm={setForm} />
          {canApprove && (
            <label className="mt-3 flex items-center gap-2 text-sm text-gray-700">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
              จำไว้: ชื่อและที่อยู่นี้คือ “{form.purpose || "…"}” ทุกครั้ง
            </label>
          )}
        </div>
      )}
      {rejecting && (
        <form className="mt-4 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void act({ action: "reject", note }); }}>
          <input autoFocus required value={note} onChange={(e) => setNote(e.target.value)} placeholder="เหตุผลที่ไม่จ่าย" aria-label="เหตุผลที่ไม่จ่าย" className={clsx(inputCls, "sm:max-w-sm")} />
          <button className={dangerBtn} disabled={busy}>ยืนยันไม่จ่าย</button>
          <button type="button" className={secondaryBtn} onClick={() => setRejecting(false)}>ยกเลิก</button>
        </form>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {row.inboxId && (
          <a href={fileUrl(row.inboxId)} target="_blank" rel="noreferrer" className={clsx(secondaryBtn, "border-brand-300 py-2.5 font-semibold text-brand-700")}><FileText size={16} />ดูบิล</a>
        )}
        {actionable && !rejecting && (
          <>
            {row.status === "PENDING" && (
              <>
                <button className={goBtn} disabled={busy} onClick={approve}><Check size={18} strokeWidth={3} />{editing ? "บันทึกและอนุมัติ" : "อนุมัติ"}</button>
                {editing ? (
                  <>
                    <button className={clsx(secondaryBtn, "py-2.5")} disabled={busy} onClick={async () => { if (await act({ action: "edit", edit: form })) setEditing(false); }}>บันทึกไว้ก่อน</button>
                    <button className={clsx(secondaryBtn, "py-2.5")} onClick={() => { setForm(toForm(row)); setEditing(false); }}>เลิกแก้</button>
                  </>
                ) : (
                  <button className={clsx(secondaryBtn, "py-2.5")} onClick={() => { setForm(toForm(row)); setEditing(true); }}><Pencil size={15} />แก้ไข</button>
                )}
              </>
            )}
            {row.status === "DUPLICATE" && (
              <button className={goBtn} disabled={busy} onClick={() => act({ action: "notDuplicate" })}>ไม่ซ้ำ เป็นบิลใหม่</button>
            )}
            {["PENDING", "DUPLICATE", "APPROVED"].includes(row.status) && !editing && (
              <button className={clsx(dangerBtn, "py-2.5")} disabled={busy} onClick={() => setRejecting(true)}><X size={16} />{row.status === "DUPLICATE" ? "ซ้ำ ไม่ต้องจ่าย" : "ไม่จ่าย"}</button>
            )}
            {row.status === "REJECTED" && (
              <button className={secondaryBtn} disabled={busy} onClick={() => act({ action: "restore" })}>นำกลับมาตรวจ</button>
            )}
          </>
        )}
      </div>
      <details className="mt-3 text-sm text-gray-600">
        <summary className="cursor-pointer">รายละเอียด</summary>
        <p className="mt-1">
          {[
            `เลขที่บิล ${row.invoiceNo ?? "ไม่มี"}`,
            row.invoiceDate && `ลงวันที่ ${formatAccountingDate(row.invoiceDate)}`,
            row.payeeAddress && `ที่อยู่ ${row.payeeAddress}`,
            `เข้ามาทาง ${SOURCE_LABEL[row.source] ?? row.source} เมื่อ ${formatAccountingDate(row.createdAt)}`,
            row.approvedByName && `อนุมัติโดย ${row.approvedByName}`,
          ].filter(Boolean).join(" · ")}
        </p>
      </details>
      {error && <div className="mt-3"><ErrorText>{error}</ErrorText></div>}
    </li>
  );
}

function FailedCard({ row, canEdit }: { row: FailedInbox; canEdit: boolean }) {
  const { call, busy, error } = usePayableApi();
  return (
    <li className="rounded-xl border border-l-8 border-red-200 border-l-red-500 bg-white p-4">
      <p className="text-lg font-bold text-gray-900">{row.fileName}</p>
      <p className="mt-1 text-xs text-gray-500">{[`จาก ${SOURCE_LABEL[row.source]}`, row.subject, formatAccountingDate(row.createdAt)].filter(Boolean).join(" · ")}</p>
      <p className="mt-2 text-sm text-red-700">{error ?? row.errorMessage}</p>
      <div className="mt-3 flex gap-2">
        <a href={fileUrl(row.id)} target="_blank" rel="noreferrer" className={secondaryBtn}><FileText size={15} />ดูไฟล์</a>
        {canEdit && <button className={primaryBtn} disabled={busy} onClick={() => call(fileUrl(row.id), "POST")}>{busy ? "กำลังอ่าน…" : "ให้ AI อ่านอีกครั้ง"}</button>}
      </div>
    </li>
  );
}

export default function PayablesPanel({
  tabs, tab, q, today, rows, failed, canEdit, canApprove,
}: {
  tabs: { key: string; label: string; count: number | null }[];
  tab: string;
  q: string;
  today: string;
  rows: PayableRow[];
  failed: FailedInbox[];
  canEdit: boolean;
  canApprove: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [loading, startTransition] = useTransition();
  const [search, setSearch] = useState(q);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState<Form>(blankForm);
  const [message, setMessage] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const { call, busy, error, setError } = usePayableApi();

  const history = tabs.filter((t) => t.count === null);
  const inHistory = history.some((t) => t.key === tab);
  // แท็บที่ไม่มีงานไม่ต้องโชว์ ยกเว้นแท็บที่เปิดอยู่ ไม่งั้นพอจัดการใบสุดท้ายเสร็จจะไม่รู้ว่าตัวเองอยู่ตรงไหน
  const shown = inHistory ? history : tabs.filter((t) => t.count !== null && (t.key === "pending" || t.key === tab || t.count > 0));
  const showSearch = inHistory || q !== "" || rows.length > 8;

  const go = (nextTab: string, nextQ: string) => {
    const params = new URLSearchParams({ tab: nextTab });
    if (nextQ.trim()) params.set("q", nextQ.trim());
    startTransition(() => router.push(`${pathname}?${params}`));
  };

  async function upload(files: FileList) {
    setMessage(null);
    let added = 0;
    let duplicates = 0;
    const problems: string[] = [];
    // ทีละไฟล์: แต่ละไฟล์รอ AI หลายวินาที ส่งพร้อมกันหมดจะชนเพดานเวลาและโควตา
    for (const [index, file] of Array.from(files).entries()) {
      setMessage(`AI กำลังอ่านไฟล์ ${index + 1}/${files.length}: ${file.name}`);
      const body = new FormData();
      body.append("file", file);
      const res = await fetch("/api/accounting/payables/upload", { method: "POST", body }).catch(() => null);
      const json = await res?.json().catch(() => null);
      if (!res?.ok) problems.push(`${file.name}: ${json?.error ?? "อัปโหลดไม่สำเร็จ"}`);
      else if (json.created.length === 0) problems.push(`${file.name}: AI ไม่พบบิลที่ต้องจ่ายในไฟล์นี้`);
      else for (const item of json.created) item.duplicate ? (duplicates += 1) : (added += 1);
    }
    if (fileInput.current) fileInput.current.value = "";
    setMessage(added || duplicates ? `เพิ่ม ${added} รายการ${duplicates ? ` และสงสัยซ้ำ ${duplicates} รายการ` : ""}` : null);
    setError(problems.length ? problems.join(" / ") : null);
    router.refresh();
    window.dispatchEvent(new Event("payables-changed"));
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {inHistory && <button className={secondaryBtn} onClick={() => go("pending", "")}><ArrowLeft size={15} />กลับไปตรวจบิล</button>}
        {(inHistory || shown.length > 1) && shown.map((t) => {
          const active = t.key === tab;
          const alarm = t.key === "duplicate" || t.key === "failed";
          return (
            <button
              key={t.key}
              onClick={() => go(t.key, inHistory ? search : "")}
              aria-current={active ? "page" : undefined}
              className={clsx(
                "rounded-full border px-4 py-1.5 text-sm font-semibold",
                alarm
                  ? active ? "border-red-600 bg-red-600 text-white" : "border-red-300 bg-red-50 text-red-800 hover:bg-red-100"
                  : t.key === "pending"
                    ? active ? "border-amber-400 bg-amber-300 text-amber-950" : "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
                    : active ? "border-brand-600 bg-brand-600 text-white" : "border-gray-300 bg-white text-gray-700 hover:bg-gray-50"
              )}
            >
              {t.label}{t.count !== null && ` ${t.count}`}
            </button>
          );
        })}
        {!inHistory && (
          <div className="ml-auto flex flex-wrap gap-2">
            {canEdit && (
              <>
                <input ref={fileInput} type="file" multiple hidden accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => e.target.files?.length && void upload(e.target.files)} />
                <button className={secondaryBtn} disabled={busy} onClick={() => fileInput.current?.click()}><Upload size={15} />เพิ่มจากไฟล์</button>
                <button className={secondaryBtn} onClick={() => setAdding((v) => !v)}><Plus size={15} />พิมพ์เอง</button>
              </>
            )}
            <button className={secondaryBtn} onClick={() => go("all", "")}><History size={15} />ดูย้อนหลัง</button>
          </div>
        )}
      </div>

      {showSearch && (
        <form className="mb-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); go(tab, search); }}>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="ค้นหาชื่อ ค่าอะไร หรือเลขที่บิล" aria-label="ค้นหา" className={inputCls} />
          <button className={clsx(secondaryBtn, "shrink-0")}><Search size={15} />ค้นหา</button>
        </form>
      )}

      {message && <p role="status" className="mb-3 rounded-lg bg-brand-50 px-3 py-2 text-sm font-medium text-brand-800">{message}</p>}
      <ErrorText>{error}</ErrorText>

      {adding && (
        <form
          className="mb-4 rounded-xl border border-gray-200 bg-white p-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const created = await call("/api/accounting/payables", "POST", form);
            if (!created) return;
            setForm(blankForm);
            setAdding(false);
            setMessage(created.duplicate ? "ชื่อและยอดซ้ำกับรายการเดิม จึงอยู่ในแท็บ “สงสัยซ้ำ”" : "เพิ่มรายการแล้ว");
          }}
        >
          <BillFields form={form} setForm={setForm} />
          <div className="mt-4 flex gap-2">
            <button className={primaryBtn} disabled={busy}>เพิ่มรายการ</button>
            <button type="button" className={secondaryBtn} onClick={() => setAdding(false)}>ยกเลิก</button>
          </div>
        </form>
      )}

      <ul className={clsx("space-y-3 transition-opacity", loading && "opacity-50")}>
        {tab === "failed"
          ? failed.map((row) => <FailedCard key={row.id} row={row} canEdit={canEdit} />)
          : rows.map((row) => <PayableCard key={row.id} row={row} today={today} canApprove={canApprove} canEdit={canEdit} />)}
      </ul>
      {(tab === "failed" ? failed : rows).length === 0 && (
        <p className="rounded-xl border border-dashed border-gray-300 px-4 py-10 text-center text-sm text-gray-500">{q ? "ไม่พบรายการที่ค้นหา" : tab === "pending" ? "ไม่มีบิลรอตรวจ" : "ไม่มีรายการ"}</p>
      )}
    </div>
  );
}
