"use client";

import { useRef, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import clsx from "clsx";
import { AlertTriangle, Check, FileText, Plus, Search, Upload } from "lucide-react";
import AccountingDateInput from "../AccountingDateInput";
import { formatAccountingDate } from "@/lib/accounting/dateFormat";
import { fmtSatang, toBaht } from "@/lib/accounting/money";
import { PAYABLE_STATUS_LABEL, type PayableStatus } from "@/lib/accounting/payables/logic";
import { dangerBtn, ErrorText, Field, inputCls, primaryBtn, secondaryBtn, usePayableApi } from "./ui";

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

function PayableCard({ row, canApprove, canEdit }: { row: PayableRow; canApprove: boolean; canEdit: boolean }) {
  const { call, busy, error } = usePayableApi();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Form>(() => toForm(row));
  const [remember, setRemember] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const url = `/api/accounting/payables/${row.id}`;
  const act = (body: object) => call(url, "PATCH", body);
  const actionable = canEdit && canApprove;

  async function approve() {
    const done = await act({ action: "approve", rememberPurpose: editing && remember, edit: editing ? form : undefined });
    if (done) setEditing(false);
  }

  return (
    <li className="rounded-xl border border-gray-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-gray-900">{row.purpose || <span className="text-red-700">ยังไม่ระบุว่าเป็นค่าอะไร</span>}</p>
          <p className="mt-0.5 text-sm text-gray-600">{row.payeeName}</p>
          <p className="mt-1 text-xs text-gray-500">
            {[
              row.invoiceNo && `บิล ${row.invoiceNo}`,
              row.invoiceDate && `ลงวันที่ ${formatAccountingDate(row.invoiceDate)}`,
              row.dueDate && `ครบกำหนด ${formatAccountingDate(row.dueDate)}`,
              (row.bankName || row.bankAccountNo) && `${row.bankName ?? ""} ${row.bankAccountNo ?? ""}`.trim(),
              `จาก ${SOURCE_LABEL[row.source] ?? row.source} ${formatAccountingDate(row.createdAt)}`,
              row.approvedByName && `อนุมัติโดย ${row.approvedByName}`,
            ].filter(Boolean).join(" · ")}
          </p>
        </div>
        <div className="text-right">
          <p className="text-lg font-bold text-gray-900">{fmtSatang(row.amountSatang - row.whtSatang)}</p>
          {row.whtSatang > 0 && <p className="text-xs text-gray-500">บิล {fmtSatang(row.amountSatang)} หัก {fmtSatang(row.whtSatang)}</p>}
          <p className="text-xs text-gray-500">{PAYABLE_STATUS_LABEL[row.status]}</p>
        </div>
      </div>

      {row.duplicateOf && row.status === "DUPLICATE" && (
        <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          ชื่อและยอดตรงกับรายการที่เข้ามาเมื่อ {formatAccountingDate(row.duplicateOf.createdAt)} (บิล {row.duplicateOf.invoiceNo ?? "ไม่มีเลขที่"} · {PAYABLE_STATUS_LABEL[row.duplicateOf.status]})
          {row.duplicateOf.inboxId && <> <a className="font-medium underline" href={fileUrl(row.duplicateOf.inboxId)} target="_blank" rel="noreferrer">ดูบิลเดิม</a></>}
        </p>
      )}
      {row.statusNote && <p className="mt-3 text-sm text-gray-600">{row.statusNote}</p>}
      {row.warnings.length > 0 && ["PENDING", "DUPLICATE"].includes(row.status) && (
        <ul className="mt-3 space-y-1 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {row.warnings.map((w) => (
            <li key={w} className="flex gap-2"><AlertTriangle size={15} className="mt-0.5 shrink-0" />{w}</li>
          ))}
        </ul>
      )}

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

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {row.inboxId && (
          <a href={fileUrl(row.inboxId)} target="_blank" rel="noreferrer" className={secondaryBtn}><FileText size={15} />ดูบิล</a>
        )}
        {actionable && !rejecting && (
          <>
            {row.status === "PENDING" && (
              <>
                <button className={primaryBtn} disabled={busy} onClick={approve}><Check size={15} />{editing ? "บันทึกและอนุมัติ" : "อนุมัติ"}</button>
                {editing ? (
                  <>
                    <button className={secondaryBtn} disabled={busy} onClick={async () => { if (await act({ action: "edit", edit: form })) setEditing(false); }}>บันทึก</button>
                    <button className={secondaryBtn} onClick={() => { setForm(toForm(row)); setEditing(false); }}>เลิกแก้</button>
                  </>
                ) : (
                  <button className={secondaryBtn} onClick={() => { setForm(toForm(row)); setEditing(true); }}>แก้ไข</button>
                )}
              </>
            )}
            {row.status === "DUPLICATE" && (
              <button className={primaryBtn} disabled={busy} onClick={() => act({ action: "notDuplicate" })}>ไม่ซ้ำ ให้รออนุมัติ</button>
            )}
            {["PENDING", "DUPLICATE", "APPROVED"].includes(row.status) && (
              <button className={dangerBtn} disabled={busy} onClick={() => setRejecting(true)}>{row.status === "DUPLICATE" ? "ซ้ำจริง ไม่จ่าย" : "ไม่จ่าย"}</button>
            )}
            {row.status === "REJECTED" && (
              <button className={secondaryBtn} disabled={busy} onClick={() => act({ action: "restore" })}>นำกลับมาตรวจ</button>
            )}
          </>
        )}
      </div>
      {error && <div className="mt-3"><ErrorText>{error}</ErrorText></div>}
    </li>
  );
}

function FailedCard({ row, canEdit }: { row: FailedInbox; canEdit: boolean }) {
  const { call, busy, error } = usePayableApi();
  return (
    <li className="rounded-xl border border-gray-200 bg-white p-4">
      <p className="font-semibold text-gray-900">{row.fileName}</p>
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
  tabs, tab, q, rows, failed, canEdit, canApprove,
}: {
  tabs: { key: string; label: string; count: number | null }[];
  tab: string;
  q: string;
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
      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        {tabs.filter((t) => t.count !== null).map((t) => (
          <button
            key={t.key}
            onClick={() => go(t.key, search)}
            aria-current={t.key === tab ? "page" : undefined}
            className={clsx("rounded-lg px-3 py-1.5 text-sm font-medium", t.key === tab ? "bg-brand-600 text-white" : "bg-gray-100 text-gray-700 hover:bg-gray-200")}
          >
            {t.label} ({t.count})
          </button>
        ))}
        <select
          aria-label="ดูรายการย้อนหลัง"
          value={tabs.some((t) => t.key === tab && t.count === null) ? tab : ""}
          onChange={(e) => go(e.target.value, search)}
          className="ml-auto rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-sm text-gray-700"
        >
          <option value="" disabled>ดูย้อนหลัง</option>
          {tabs.filter((t) => t.count === null).map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
        </select>
      </div>

      <div className="mb-4 flex flex-wrap gap-2">
        <form className="flex min-w-[220px] flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); go(tab, search); }}>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="ค้นหาชื่อ ค่าอะไร หรือเลขที่บิล" aria-label="ค้นหา" className={inputCls} />
          <button className={secondaryBtn}><Search size={15} />ค้นหา</button>
        </form>
        {canEdit && (
          <>
            <input ref={fileInput} type="file" multiple hidden accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => e.target.files?.length && void upload(e.target.files)} />
            <button className={primaryBtn} disabled={busy} onClick={() => fileInput.current?.click()}><Upload size={15} />อัปโหลดบิล</button>
            <button className={secondaryBtn} onClick={() => setAdding((v) => !v)}><Plus size={15} />กรอกเอง</button>
          </>
        )}
      </div>

      {message && <p role="status" className="mb-3 text-sm text-gray-700">{message}</p>}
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
          : rows.map((row) => <PayableCard key={row.id} row={row} canApprove={canApprove} canEdit={canEdit} />)}
      </ul>
      {(tab === "failed" ? failed : rows).length === 0 && (
        <p className="rounded-xl border border-dashed border-gray-300 px-4 py-10 text-center text-sm text-gray-500">{tab === "pending" ? "ตรวจครบแล้ว ไม่มีบิลค้าง" : "ไม่มีรายการ"}</p>
      )}
    </div>
  );
}
