"use client";

import { useRef, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import clsx from "clsx";
import { AlertTriangle, ArrowLeft, CalendarDays, Check, ChevronDown, ChevronLeft, ChevronRight, Copy, ExternalLink, FileText, FileX2, HandCoins, History, Inbox, LayoutGrid, Pencil, Plus, Search, Upload, X } from "lucide-react";
import AccountingDateInput from "../AccountingDateInput";
import { formatAccountingDate } from "@/lib/accounting/dateFormat";
import { fmtSatang, toBaht } from "@/lib/accounting/money";
import { addDays, dayLabel, dayName, LOCKED_FILE, monthLabel, parseBaht, payoutWeek, type BillTiming, type PayableStatus } from "@/lib/accounting/payables/logic";
import { blankItem, CategoryName, CategorySelect, ItemsEditor, itemsTotal, type ItemForm } from "./CategoryFields";
import { isRentExtra, RENT_CATEGORY, RENT_KIND_LABEL, type RentCheck, type RentKind } from "@/lib/accounting/payables/rentLogic";
import RentCompare, { RentChip, RentNotice } from "./RentCompare";
import { AdvanceChip, dangerBtn, dangerSolidBtn, ErrorText, Field, goBtn, inputCls, primaryBtn, secondaryBtn, StatusChip, TimingChip, usePayableApi, Zone } from "./ui";

export interface PayableRow {
  id: string;
  source: string;
  sender: string | null;
  inboxId: string | null;
  isImage: boolean;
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
  category: string | null;
  isAdvance: boolean;
  items: { id: string; description: string; category: string; satang: number; rentExtra: boolean }[];
  vendorKnown: boolean;
  warnings: string[];
  status: PayableStatus;
  statusNote: string | null;
  rentNote: string | null;
  /** มีเฉพาะบิลค่าเช่าที่รอตรวจ */
  rent: RentCheck | null;
  rentKind: RentKind;
  rentExpectedSatang: number | null;
  canUndoPaid: boolean;
  approvedByName: string | null;
  createdAt: string;
  payoutDate: string | null;
  timing: BillTiming | null;
  duplicate: {
    sameInvoice: boolean;
    /** เลขที่เดียวกับบิลที่ยังมีผลอยู่ — เซิร์ฟเวอร์ไม่ให้พนักงานปล่อย จึงไม่โชว์ปุ่มที่กดแล้วไม่ผ่าน */
    locked: boolean;
    original: { bankAccountNo: string | null; amountSatang: number; invoiceNo: string | null; invoiceDate: string | null; createdAt: string; status: PayableStatus; inboxId: string | null };
    arrivals: { date: string; source: string; sender: string | null }[];
  } | null;
}
export interface FailedInbox {
  id: string;
  source: string;
  fileName: string;
  mimeType: string; // ว่าง = ไฟล์ใหญ่เกินหรือเปิดไม่ได้ ระบบไม่ได้เก็บไว้
  sender: string | null;
  subject: string | null;
  errorMessage: string | null;
  createdAt: string;
}
export interface DayCount {
  pending: number;
  problem: number;
  done: number;
}

const SOURCE_LABEL: Record<string, string> = { LINE: "LINE", EMAIL: "อีเมล", UPLOAD: "อัปโหลด", MANUAL: "กรอกเอง" };
/** หั่นไฟล์ส่งทีละ 3 MB เพราะ Vercel รับคำขอได้ไม่เกิน 4.5 MB แล้วสั่ง AI อ่านเมื่อส่งครบ */
const PART_BYTES = 3 * 1024 * 1024;
async function sendBill(file: File): Promise<{ error?: string; created: { duplicate: boolean }[] }> {
  const request = async (url: string, body?: FormData) => {
    const res = await fetch(url, { method: "POST", body }).catch(() => null);
    const json = await res?.json().catch(() => null);
    return res?.ok ? json : { error: json?.error ?? "อัปโหลดไม่สำเร็จ" };
  };
  if (file.size > 20 * 1024 * 1024) return { error: "ไฟล์ใหญ่เกิน 20 MB", created: [] };
  const uploadId = crypto.randomUUID();
  const total = Math.max(1, Math.ceil(file.size / PART_BYTES));
  let stored: { error?: string; id?: string; isNew?: boolean } = {};
  for (let position = 0; position < total; position++) {
    const body = new FormData();
    body.append("file", file.slice(position * PART_BYTES, (position + 1) * PART_BYTES));
    for (const [key, value] of Object.entries({ uploadId, position, total, name: file.name })) body.append(key, String(value));
    stored = await request("/api/accounting/payables/upload", body);
    if (stored.error) return { error: stored.error, created: [] };
  }
  const read = await request(fileUrl(stored.id!));
  return read.error && !stored.isNew ? { error: "ไฟล์นี้เคยอัปโหลดแล้ว", created: [] } : read;
}
const fileUrl = (id: string) => `/api/accounting/payables/inbox/${id}`;
const plain = (satang: number) => (satang ? toBaht(satang).toFixed(2) : "");
const bigSecondary = clsx(secondaryBtn, "py-2.5");

const blankForm = {
  payeeName: "", amount: "", whtAmount: "", purpose: "", invoiceNo: "", dueDate: "", bankName: "", bankAccountNo: "", payeeAddress: "", category: "",
};
type TextForm = typeof blankForm;
/** items ว่าง = ทั้งบิลเป็นหมวดเดียว */
type Form = TextForm & { items: ItemForm[] };
const newBill: Form = { ...blankForm, items: [] };
const newAdvance: Form = { ...blankForm, purpose: "คืนเงินสำรองจ่าย", items: [blankItem] };
const toItemForm = (i: PayableRow["items"][number]): ItemForm => ({ description: i.description, category: i.category, amount: plain(i.satang), rentExtra: i.rentExtra });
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
  category: row.category ?? "",
  items: row.items.map(toItemForm),
});

function BillFields({ form, setForm }: { form: Form; setForm: (form: Form) => void }) {
  const text = (key: keyof TextForm, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <input value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} className={inputCls} {...extra} />
  );
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="ชื่อผู้รับเงิน" wide>{text("payeeName", { required: true, list: "payable-vendors" })}</Field>
      <Field label="เป็นค่าอะไร (ข้อความนี้ขึ้นใน LINE)" wide>{text("purpose", { required: true })}</Field>
      <Field label="ยอดตามบิล (บาท)">{text("amount", { required: true, inputMode: "decimal" })}</Field>
      <Field label="หักภาษี ณ ที่จ่าย (บาท)">{text("whtAmount", { inputMode: "decimal", placeholder: "0.00" })}</Field>
      <Field label="เลขที่บิล">{text("invoiceNo")}</Field>
      <Field label="ครบกำหนด">
        <AccountingDateInput value={form.dueDate} onChange={(dueDate) => setForm({ ...form, dueDate })} className={inputCls} />
      </Field>
      <Field label="ธนาคาร">{text("bankName")}</Field>
      <Field label="เลขบัญชี">{text("bankAccountNo")}</Field>
      <Field label="ที่อยู่ / สถานที่ในบิล" wide>{text("payeeAddress")}</Field>
      <div className="sm:col-span-2">
        <div className="mb-1 flex items-center justify-between gap-2 text-xs font-medium text-gray-500">
          หมวดค่าใช้จ่าย
          <button type="button" className="text-sm font-semibold text-brand-700 underline" onClick={() => setForm({ ...form, items: form.items.length ? [] : [{ description: form.purpose, category: form.category, amount: form.amount }, blankItem] })}>{form.items.length ? "รวมเป็นหมวดเดียว" : "บิลนี้มีหลายหมวด แยกรายการ"}</button>
        </div>
        {form.items.length ? <ItemsEditor items={form.items} onChange={(items) => setForm({ ...form, items })} target={parseBaht(form.amount)} /> : <CategorySelect value={form.category} onChange={(category) => setForm({ ...form, category })} />}
      </div>
    </div>
  );
}

/** กรรมการสำรองจ่าย: ใส่กี่รายการก็ได้ ยอดโอนคือผลรวม */
function AdvanceFields({ form, setForm }: { form: Form; setForm: (form: Form) => void }) {
  const text = (key: keyof TextForm, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <input value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} className={inputCls} {...extra} />
  );
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="ชื่อกรรมการที่สำรองจ่าย">{text("payeeName", { required: true, list: "payable-vendors" })}</Field>
        <Field label="ข้อความที่ขึ้นใน LINE">{text("purpose", { required: true })}</Field>
        <Field label="ธนาคาร">{text("bankName")}</Field>
        <Field label="เลขบัญชี (เว้นไว้ได้ถ้ามีในสมุดคู่ค้า)">{text("bankAccountNo")}</Field>
      </div>
      <div>
        <p className="mb-1 text-xs font-medium text-gray-500">รายการที่จ่ายไปก่อน</p>
        <ItemsEditor items={form.items} onChange={(items) => setForm({ ...form, items })} />
      </div>
    </div>
  );
}

function BillPreview({ row }: { row: PayableRow }) {
  if (!row.inboxId) return <p className="flex h-full min-h-32 items-center justify-center rounded-xl border border-dashed border-gray-300 p-4 text-center text-sm text-gray-600">รายการนี้พิมพ์เอง ไม่มีไฟล์บิล</p>;
  const url = fileUrl(row.inboxId);
  return (
    <div className="flex h-full flex-col gap-2">
      <div className={clsx("overflow-hidden rounded-xl border border-gray-200 bg-gray-100", !row.isImage && "hidden sm:block")}>
        {row.isImage ? (
          // ใช้ img ธรรมดา: ไฟล์ส่วนตัวจาก API ที่ต้องล็อกอิน ผ่านตัวย่อรูปของ Next ไม่ได้
          <img src={url} alt={`บิลของ ${row.payeeName}`} className="max-h-[26rem] w-full object-contain" />
        ) : (
          <iframe src={`${url}#toolbar=0&view=FitH`} title={`บิลของ ${row.payeeName}`} className="h-[26rem] w-full" />
        )}
      </div>
      <a href={url} target="_blank" rel="noreferrer" className={clsx(secondaryBtn, "self-start")}><ExternalLink size={15} />เปิดบิลเต็มจอ</a>
    </div>
  );
}

function Facts({ row }: { row: PayableRow }) {
  const facts: [string, React.ReactNode][] = [
    ["ยอดที่ต้องโอน", <b key="net" className="text-xl text-gray-900">{fmtSatang(row.amountSatang - row.whtSatang)} บาท</b>],
    ...(row.whtSatang > 0 ? ([["ยอดบิล / หักภาษี", `${fmtSatang(row.amountSatang)} / ${fmtSatang(row.whtSatang)}`]] as [string, string][]) : []),
    ["โอนเข้าบัญชี", [row.bankName, row.bankAccountNo].filter(Boolean).join(" ") || <span className="text-amber-800">บิลไม่มีเลขบัญชี</span>],
    ["เลขที่บิล", row.invoiceNo ?? "ไม่มี"],
    ["ครบกำหนด", row.dueDate ? formatAccountingDate(row.dueDate) : "ไม่ระบุ"],
    ...(row.payoutDate ? ([["รอบโอน", dayLabel(row.payoutDate)]] as [string, string][]) : []),
    ["เข้ามาทาง", [SOURCE_LABEL[row.source] ?? row.source, row.sender, formatAccountingDate(row.createdAt)].filter(Boolean).join(" · ")],
    ...(row.payeeAddress ? ([["ที่อยู่ในบิล", row.payeeAddress]] as [string, string][]) : []),
    ...(row.rentExpectedSatang !== null ? ([[row.rentKind === "FULL" ? "ค่าเช่าที่คำนวณจาก POS" : `${RENT_KIND_LABEL[row.rentKind]} ที่คำนวณได้`, fmtSatang(row.rentExpectedSatang)]] as [string, string][]) : []),
    ...(row.approvedByName ? ([[row.canUndoPaid ? "บันทึกว่าจ่ายแล้วโดย" : "อนุมัติโดย", row.approvedByName]] as [string, string][]) : []),
  ];
  return (
    <dl className="divide-y divide-gray-100 text-sm">
      {facts.map(([label, value]) => (
        <div key={label} className="flex items-baseline justify-between gap-4 py-2">
          <dt className="shrink-0 text-gray-600">{label}</dt>
          <dd className="min-w-0 break-words text-right font-medium text-gray-900">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** วางบิลใหม่กับบิลเดิมคู่กัน และไฮไลต์ช่องที่ต่าง เพราะคำถามเดียวของคนตรวจคือ "ใบเดียวกันไหม" */
function DuplicateCompare({ row }: { row: PayableRow }) {
  const { original, arrivals, sameInvoice } = row.duplicate!;
  const lines: [string, string, string][] = [
    ["เลขที่บิล", row.invoiceNo ?? "ไม่มี", original.invoiceNo ?? "ไม่มี"],
    ["วันที่ในบิล", formatAccountingDate(row.invoiceDate), formatAccountingDate(original.invoiceDate)],
    ["ยอดบิล", fmtSatang(row.amountSatang), fmtSatang(original.amountSatang)],
    ["โอนเข้า", row.bankAccountNo ?? "ไม่มี", original.bankAccountNo ?? "ไม่มี"],
    ["เข้าระบบ", formatAccountingDate(row.createdAt), formatAccountingDate(original.createdAt)],
  ];
  return (
    <div className="rounded-xl border border-red-200 bg-red-50 p-4">
      <p className="flex items-center gap-2 text-base font-bold text-red-900"><Copy size={18} aria-hidden />{sameInvoice ? "เลขที่บิลเดียวกับที่เคยรับไว้" : "ชื่อและยอดเหมือนบิลที่เคยรับไว้"}</p>
      <table className="mt-3 w-full overflow-hidden rounded-lg bg-white text-sm">
        <thead><tr className="text-left text-gray-600"><th className="px-3 py-2 font-medium" /><th className="px-3 py-2 font-semibold">ใบนี้</th><th className="px-3 py-2 font-semibold">ใบเดิม</th></tr></thead>
        <tbody>
          {lines.map(([label, mine, theirs]) => (
            <tr key={label} className="border-t border-gray-100">
              <th className="px-3 py-2 text-left font-normal text-gray-600">{label}</th>
              <td className={clsx("px-3 py-2 font-medium", mine !== theirs ? "bg-amber-50 text-amber-950" : "text-gray-900")}>{mine}</td>
              <td className="px-3 py-2 text-gray-900">{theirs}</td>
            </tr>
          ))}
          <tr className="border-t border-gray-100"><th className="px-3 py-2 text-left font-normal text-gray-600">สถานะ</th><td className="px-3 py-2"><StatusChip status={row.status} /></td><td className="px-3 py-2"><StatusChip status={original.status} /></td></tr>
        </tbody>
      </table>
      <p className="mt-3 text-sm font-semibold text-red-900">ส่งมาแล้ว {arrivals.length} ครั้ง</p>
      <ul className="mt-1 text-sm text-red-900">
        {arrivals.map((a, i) => <li key={i}>ครั้งที่ {i + 1}: {formatAccountingDate(a.date)} ทาง{SOURCE_LABEL[a.source] ?? a.source}{a.sender && ` จาก ${a.sender}`}</li>)}
      </ul>
      {original.inboxId && <a className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-red-900 underline" href={fileUrl(original.inboxId)} target="_blank" rel="noreferrer">เปิดใบเดิม<ExternalLink size={13} /></a>}
    </div>
  );
}

/** เลือกหมวดแล้วบันทึกทันที แก้ได้แม้โอนไปแล้ว เพราะไม่กระทบยอดเงิน */
function CategoryPicker({ row, canAct, value, onPick, busy }: { row: PayableRow; canAct: boolean; value: string; onPick: (category: string, itemId?: string) => void; busy: boolean }) {
  if (row.items.length > 0) {
    return (
      <div>
        <p className="mb-1.5 text-sm font-semibold text-gray-900">รวม {row.items.length} รายการ โอนครั้งเดียว</p>
        <ul className="divide-y divide-gray-200 rounded-xl border border-gray-200">
          {row.items.map((item) => (
            <li key={item.id} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1.5 px-3 py-2.5 text-sm">
              <span className="text-gray-900">{item.description}</span>
              <b className="font-semibold tabular-nums text-gray-900">{fmtSatang(item.satang)}</b>
              <span className="col-span-2 text-gray-700">{canAct ? <CategorySelect required value={item.category} disabled={busy} onChange={(c) => onPick(c, item.id)} label={`หมวดของ ${item.description}`} /> : <CategoryName value={item.category} />}</span>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  return (
    <div className={clsx("rounded-xl border p-3", value ? "border-gray-200" : "border-amber-400 bg-amber-50")}>
      <p className="mb-1.5 text-sm font-semibold text-gray-900">หมวดค่าใช้จ่าย</p>
      {canAct ? <CategorySelect required value={value} disabled={busy} onChange={(c) => onPick(c)} /> : <p className="text-sm text-gray-700"><CategoryName value={value} /></p>}
    </div>
  );
}

function PayableItem({ row, open, onToggle, canAct, branches }: { row: PayableRow; open: boolean; onToggle: () => void; canAct: boolean; branches: { id: string; name: string }[] }) {
  const waiting = row.status === "PENDING" || row.status === "DUPLICATE";
  const problem = row.status === "DUPLICATE" || row.rent?.state === "over" || row.rent?.state === "under" || (row.status === "PENDING" && (row.warnings.length > 0 || row.timing?.level === "late"));
  return (
    <li className={clsx("overflow-hidden rounded-2xl border bg-white", open ? "border-brand-300 shadow-card" : "border-gray-200")}>
      <button type="button" onClick={onToggle} aria-expanded={open} className={clsx("flex w-full items-center gap-3 px-4 py-3.5 text-left sm:gap-4", open ? "bg-brand-50" : "hover:bg-gray-50")}>
        <span aria-hidden className={clsx("h-10 w-1.5 shrink-0 rounded-full", problem ? "bg-red-500" : row.status === "PENDING" ? "bg-amber-400" : row.status === "PAID" ? "bg-emerald-500" : "bg-gray-300")} />
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold text-gray-900">{row.payeeName}{row.isAdvance && <AdvanceChip />}</span>
          <span className="block text-sm text-gray-700">{row.purpose || <span className="font-medium text-red-700">ยังไม่ระบุว่าเป็นค่าอะไร</span>}</span>
          <span className="mt-1 flex flex-wrap gap-1.5 empty:hidden">
            {row.rent && <RentChip rent={row.rent} />}
            {row.rent?.branchName && <span className="rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-semibold text-gray-700">{row.rent.branchName} {monthLabel(row.rent.month)}{row.rent.kind !== "FULL" && ` · ${RENT_KIND_LABEL[row.rent.kind]}`}</span>}
            {row.status !== "DUPLICATE" && !row.rent && <span className={clsx("rounded-full px-2.5 py-0.5 text-xs font-semibold", row.category || row.items.length ? "bg-gray-100 text-gray-700" : "bg-amber-100 text-amber-900")}>{row.items.length ? `${row.items.length} รายการย่อย` : <CategoryName value={row.category} short />}</span>}
            {(!waiting || row.status === "DUPLICATE") && <StatusChip status={row.status} />}
            {row.duplicate && row.duplicate.arrivals.length > 1 && <span className="rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-800">ส่งมา {row.duplicate.arrivals.length} ครั้ง</span>}
            {row.timing && <TimingChip timing={row.timing} />}
            {waiting && row.warnings.length > 0 && <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-800"><AlertTriangle size={12} />มีคำเตือน</span>}
          </span>
        </span>
        <span className="shrink-0 text-right text-lg font-bold tabular-nums text-gray-900">{fmtSatang(row.amountSatang - row.whtSatang)}</span>
        <ChevronDown size={20} className={clsx("shrink-0 text-gray-500 transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open && <PayableDetail row={row} waiting={waiting} canAct={canAct} branches={branches} />}
    </li>
  );
}

function PayableDetail({ row, waiting, canAct, branches }: { row: PayableRow; waiting: boolean; canAct: boolean; branches: { id: string; name: string }[] }) {
  const { call, busy, error } = usePayableApi();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Form>(() => toForm(row));
  const [category, setCategory] = useState(row.category ?? "");
  // บิลมีคำเตือน (เช่น เลขบัญชีเปลี่ยน) ต้องให้คนตั้งใจติ๊กเอง ไม่จำให้โดยอัตโนมัติ
  const [remember, setRemember] = useState(!row.vendorKnown && row.warnings.length === 0);
  const [rememberPurpose, setRememberPurpose] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const [showRent, setShowRent] = useState(false);
  const [rentNote, setRentNote] = useState("");
  const [confirmPaid, setConfirmPaid] = useState(false);
  // กำลังแก้เป็นค่าเช่าอยู่ก็ต้องบันทึกให้ระบบเทียบก่อน ยังอนุมัติทันทีไม่ได้
  const rentForm = editing && (form.items.length ? form.items.some((i) => i.category === RENT_CATEGORY) : form.category === RENT_CATEGORY);
  const act = (body: object) => call(`/api/accounting/payables/${row.id}`, "PATCH", body);

  async function approve() {
    const done = await act({ action: "approve", remember: !row.vendorKnown && remember, rememberPurpose: editing && rememberPurpose, rentNote, edit: editing ? form : undefined });
    if (done) setEditing(false);
  }
  async function pickCategory(next: string, itemId?: string) {
    const before = category;
    if (!itemId) setCategory(next);
    if (!(await act({ action: "category", category: next, itemId })) && !itemId) setCategory(before);
  }
  const complete = editing ? (form.items.length ? itemsTotal(form.items) === parseBaht(form.amount) && form.items.every((i) => i.category) : Boolean(form.category)) : row.items.length ? row.items.every((i) => i.category) : Boolean(category);
  const needsRentNote = Boolean(row.rent && row.rent.state !== "match");
  const ready = complete && (!needsRentNote || Boolean(rentNote.trim()));
  const approveLabel = editing ? "บันทึกและอนุมัติ" : "อนุมัติ";
  const blocked = complete ? "เขียนเหตุผลก่อนอนุมัติ" : editing && form.items.length && itemsTotal(form.items) !== parseBaht(form.amount) ? "รายการย่อยยังรวมไม่เท่ายอดบิล" : "เลือกหมวดก่อนอนุมัติ";

  return (
    <div className="grid gap-5 border-t border-gray-200 p-4 lg:grid-cols-2">
      {row.rent && !editing && (
        <div className="space-y-2 lg:col-span-2">
          <RentNotice rent={row.rent} open={showRent} onToggle={() => setShowRent(!showRent)} />
          {showRent && <RentCompare rent={row.rent} branches={branches} canAct={canAct} busy={busy} extras={row.items.filter(isRentExtra).map(toItemForm)} onExtras={(items) => void act({ action: "rentExtras", items })} onTarget={(target) => void act({ action: "rent", ...target })} onKind={(kind) => void act({ action: "rentKind", kind })} />}
        </div>
      )}
      <BillPreview row={row} />
      <div className="flex min-w-0 flex-col gap-4">
        {row.duplicate && row.status === "DUPLICATE" && <DuplicateCompare row={row} />}
        {waiting && row.warnings.length > 0 && (
          <ul className="space-y-1 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-900">
            {row.warnings.map((w) => <li key={w} className="flex gap-2"><AlertTriangle size={16} className="mt-0.5 shrink-0 text-red-600" />{w}</li>)}
          </ul>
        )}
        {editing ? (
          <>
            <BillFields form={form} setForm={setForm} />
            <label className="flex items-center gap-2 text-sm text-gray-700">
              <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={rememberPurpose} onChange={(e) => setRememberPurpose(e.target.checked)} />
              จำข้อความไว้ด้วย: ชื่อและที่อยู่นี้คือ “{form.purpose || "…"}” ทุกครั้ง
            </label>
          </>
        ) : (
          // บิลซ้ำมีตารางเทียบแล้ว โชว์ซ้ำอีกชุดจะดันปุ่มตัดสินใจตกจอ
          row.status !== "DUPLICATE" && <Facts row={row} />
        )}
        {!editing && row.status !== "DUPLICATE" && row.status !== "REJECTED" && <CategoryPicker row={row} canAct={canAct} value={category} onPick={pickCategory} busy={busy} />}
        {canAct && row.status === "PENDING" && !row.vendorKnown && !rejecting && (
          <label className="flex items-start gap-2 text-sm text-gray-700">
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-600" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            จำเป็นคู่ค้า ครั้งหน้าใส่หมวดและเลขบัญชีให้เอง
          </label>
        )}
        {row.rentNote && <p className="text-sm text-gray-700">เหตุผลที่ค่าเช่าไม่ตรง: {row.rentNote}</p>}
        {canAct && needsRentNote && !editing && !rejecting && !confirmPaid && (
          <Field label={row.rent!.state === "unknown" ? "เทียบค่าเช่าไม่ได้ อนุมัติเพราะอะไร" : "ค่าเช่าไม่ตรงเพราะอะไร"}><input value={rentNote} maxLength={500} onChange={(e) => setRentNote(e.target.value)} placeholder="เช่น เช็คกับห้างแล้ว ยอดขายปรับย้อนหลัง" className={inputCls} /></Field>
        )}
        {row.statusNote && <p className="text-sm text-gray-700">หมายเหตุ: {row.statusNote}</p>}

        {canAct && rejecting && (
          <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void act({ action: "reject", note }); }}>
            <input autoFocus required value={note} onChange={(e) => setNote(e.target.value)} placeholder="เหตุผลที่ไม่จ่าย" aria-label="เหตุผลที่ไม่จ่าย" className={inputCls} />
            <button className={clsx(dangerBtn, "py-2.5")} disabled={busy}>ยืนยันไม่จ่าย</button>
            <button type="button" className={bigSecondary} onClick={() => setRejecting(false)}>ยกเลิก</button>
          </form>
        )}
        {canAct && confirmPaid && (
          <div className="rounded-xl border border-sky-300 bg-sky-50 p-4">
            <p className="text-base font-bold text-gray-900">จ่ายบิลนี้ไปแล้ว {fmtSatang(row.amountSatang - row.whtSatang)} บาท ใช่ไหม</p>
            <p className="mt-1 text-sm text-gray-700">บิลจะไม่เข้ารอบตั้งโอน ระบบจะไม่โอนซ้ำ{row.rent && row.rent.state !== "match" && " ค่าเช่าใบนี้ยังไม่ตรงกับ POS"}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button className={goBtn} disabled={busy} onClick={async () => { if (await act({ action: "paid", remember: !row.vendorKnown && remember })) setConfirmPaid(false); }}><Check size={18} strokeWidth={3} />ใช่ จ่ายแล้ว</button>
              <button className={bigSecondary} onClick={() => setConfirmPaid(false)}>ยกเลิก</button>
            </div>
          </div>
        )}
        {canAct && !rejecting && !confirmPaid && (
          <div className="flex flex-wrap gap-2">
            {row.status === "PENDING" && !(editing && (row.rent || rentForm)) && (
              <button className={clsx(goBtn, "flex-1")} disabled={busy || !ready} onClick={approve}>{ready ? <><Check size={18} strokeWidth={3} />{approveLabel}</> : blocked}</button>
            )}
            {row.status === "PENDING" && !editing && <button className={bigSecondary} disabled={busy || !complete} onClick={() => setConfirmPaid(true)}><HandCoins size={16} />จ่ายแล้ว</button>}
            {row.status === "PENDING" && !editing && <button className={bigSecondary} onClick={() => { setForm(toForm(row)); setEditing(true); }}><Pencil size={15} />แก้ไข</button>}
            {editing && (
              <>
                <button className={bigSecondary} disabled={busy} onClick={async () => { if (await act({ action: "edit", edit: form })) setEditing(false); }}>{row.rent || rentForm ? "บันทึก แล้วเทียบค่าเช่า" : "บันทึกไว้ก่อน"}</button>
                <button className={bigSecondary} onClick={() => setEditing(false)}>เลิกแก้</button>
              </>
            )}
            {row.status === "DUPLICATE" && (
              <>
                <button className={clsx(dangerSolidBtn, "flex-1")} disabled={busy} onClick={() => act({ action: "reject", note: "บิลซ้ำ" })}><X size={18} />ซ้ำ ไม่จ่าย</button>
                {!row.duplicate?.locked && <button className={bigSecondary} disabled={busy} onClick={() => act({ action: "notDuplicate" })}>ไม่ซ้ำ เป็นบิลใหม่</button>}
              </>
            )}
            {["PENDING", "APPROVED"].includes(row.status) && !editing && <button className={clsx(dangerBtn, "py-2.5")} disabled={busy} onClick={() => setRejecting(true)}><X size={16} />ไม่จ่าย</button>}
            {row.status === "REJECTED" && <button className={bigSecondary} disabled={busy} onClick={() => act({ action: "restore" })}>นำกลับมาตรวจ</button>}
            {row.canUndoPaid && <button className={bigSecondary} disabled={busy} onClick={() => act({ action: "restore" })}>กดผิด ยังไม่ได้จ่าย</button>}
          </div>
        )}
        {row.status === "DUPLICATE" && row.duplicate?.locked && <p className="text-sm text-gray-700">เลขที่บิลเดียวกันจ่ายซ้ำไม่ได้ ถ้าจำเป็นให้เจ้าของเป็นคนปล่อย</p>}
        <ErrorText>{error}</ErrorText>
      </div>
    </div>
  );
}

function FailedCard({ row, canEdit }: { row: FailedInbox; canEdit: boolean }) {
  const { call, busy, error } = usePayableApi();
  const [password, setPassword] = useState("");
  const locked = row.errorMessage?.startsWith(LOCKED_FILE);
  return (
    <li className="flex flex-wrap items-center gap-4 rounded-2xl border border-gray-200 bg-white px-4 py-3.5">
      <span aria-hidden className="h-10 w-1.5 shrink-0 rounded-full bg-gray-500" />
      <div className="min-w-0 flex-1 basis-60">
        <p className="break-words text-base font-semibold text-gray-900">{row.fileName}</p>
        <p className="text-sm text-gray-600">{[SOURCE_LABEL[row.source], row.sender, row.subject, formatAccountingDate(row.createdAt)].filter(Boolean).join(" · ")}</p>
        <p className="mt-1 text-sm font-medium text-red-700">{error ?? row.errorMessage}</p>
        {canEdit && locked && (
          <form className="mt-2 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); void call(fileUrl(row.id), "POST", { password }); }}>
            <input aria-label="รหัสเปิดไฟล์" placeholder="รหัสเปิดไฟล์" required maxLength={127} autoComplete="off" className={clsx(inputCls, "max-w-56")} value={password} onChange={(e) => setPassword(e.target.value)} />
            <button className={primaryBtn} disabled={busy}>{busy ? "กำลังอ่าน…" : "เปิดไฟล์ให้ AI อ่าน"}</button>
          </form>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {row.mimeType && <a href={fileUrl(row.id)} target="_blank" rel="noreferrer" className={secondaryBtn}><FileText size={15} />ดูไฟล์</a>}
        {canEdit && row.mimeType && <button className={locked ? secondaryBtn : primaryBtn} disabled={busy} onClick={() => call(fileUrl(row.id), "POST")}>{busy ? "กำลังอ่าน…" : "ให้ AI อ่านอีกครั้ง"}</button>}
        {canEdit && <button className={secondaryBtn} disabled={busy} onClick={() => call(fileUrl(row.id), "PATCH")}>พิมพ์เองแล้ว</button>}
      </div>
    </li>
  );
}

const TILES = [
  { key: "pending", label: "รอตรวจ", hint: "ตรวจแล้วกดอนุมัติ", Icon: Inbox, on: "border-amber-400 bg-amber-50 ring-1 ring-amber-400", icon: "bg-amber-100 text-amber-700" },
  { key: "duplicate", label: "สงสัยซ้ำ", hint: "เทียบกับใบเดิม", Icon: Copy, on: "border-red-400 bg-red-50 ring-1 ring-red-400", icon: "bg-red-100 text-red-700" },
  { key: "failed", label: "อ่านไม่สำเร็จ", hint: "เปิดไฟล์แล้วพิมพ์เอง", Icon: FileX2, on: "border-gray-500 bg-gray-100 ring-1 ring-gray-500", icon: "bg-gray-200 text-gray-700" },
] as const;

function WeekStrip({ date, today, days, onPick }: { date: string; today: string; days: Record<string, DayCount>; onPick: (day: string) => void }) {
  return (
    <div className="mt-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <button className={secondaryBtn} onClick={() => onPick(addDays(date, -7))}><ChevronLeft size={16} /><span className="hidden sm:inline">สัปดาห์ก่อน</span></button>
        <button className={clsx(secondaryBtn, date === today && "invisible")} onClick={() => onPick(today)}>กลับมาวันนี้</button>
        <button className={secondaryBtn} onClick={() => onPick(addDays(date, 7))}><span className="hidden sm:inline">สัปดาห์หน้า</span><ChevronRight size={16} /></button>
      </div>
      <div className="grid gap-3 lg:grid-cols-[4fr_3fr]">
        {payoutWeek(date).map((group) => (
          <div key={group.payout} className="rounded-xl bg-gray-50 p-2.5">
            <p className="mb-2 px-1 text-sm font-semibold text-gray-800">โอน{dayLabel(group.payout)}</p>
            <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${group.days.length}, minmax(0, 1fr))` }}>
              {group.days.map((day) => {
                const count = days[day] ?? { pending: 0, problem: 0, done: 0 };
                const total = count.pending + count.problem + count.done;
                return (
                  <button
                    key={day}
                    onClick={() => onPick(day)}
                    aria-current={day === date ? "date" : undefined}
                    aria-label={`${dayLabel(day)} ${total} ใบ`}
                    className={clsx("rounded-lg border px-1 py-2 text-center transition-colors", day === date ? "border-brand-600 bg-brand-600 text-white" : "border-gray-200 bg-white text-gray-800 hover:border-brand-300")}
                  >
                    <span className={clsx("block truncate text-xs", day === date ? "text-brand-100" : "text-gray-600")}>{day === today ? "วันนี้" : dayName(day)}</span>
                    <span className="block text-lg font-bold leading-tight">{Number(day.slice(8))}</span>
                    <span className={clsx("mt-0.5 block text-xs", total === 0 && (day === date ? "text-brand-200" : "text-gray-500"))}>{total ? `${total} ใบ` : "–"}</span>
                    <span className="mt-1 flex h-1.5 justify-center gap-1" aria-hidden>
                      {count.pending > 0 && <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />}
                      {count.problem > 0 && <span className="h-1.5 w-1.5 rounded-full bg-red-500" />}
                      {count.done > 0 && <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-600">
        {[["bg-amber-400", "รอตรวจ"], ["bg-red-500", "ซ้ำหรืออ่านไม่สำเร็จ"], ["bg-emerald-500", "ตรวจแล้ว"]].map(([color, label]) => (
          <span key={label} className="inline-flex items-center gap-1.5"><span className={clsx("h-2 w-2 rounded-full", color)} />{label}</span>
        ))}
      </p>
    </div>
  );
}

const DAY_GROUPS: { title: string; match: (status: PayableStatus) => boolean }[] = [
  { title: "รอตรวจ", match: (s) => s === "PENDING" },
  { title: "สงสัยซ้ำ", match: (s) => s === "DUPLICATE" },
  { title: "ตรวจแล้ว", match: (s) => s !== "PENDING" && s !== "DUPLICATE" },
];

export default function PayablesPanel({
  view, tab, date, today, q, counts, history, days, rows, branches, failed, vendorNames, canEdit, canApprove,
}: {
  view: "status" | "day" | "history";
  tab: string;
  date: string;
  today: string;
  q: string;
  counts: Record<string, number>;
  history: { key: string; label: string }[];
  days: Record<string, DayCount>;
  rows: PayableRow[];
  branches: { id: string; name: string }[];
  failed: FailedInbox[];
  vendorNames: string[];
  canEdit: boolean;
  canApprove: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [loading, startTransition] = useTransition();
  const [search, setSearch] = useState(q);
  const [adding, setAdding] = useState<"bill" | "advance" | null>(null);
  const [form, setForm] = useState<Form>(newBill);
  const startAdding = (kind: "bill" | "advance") => { setForm(kind === "bill" ? newBill : newAdvance); setAdding(kind); };
  const [message, setMessage] = useState<string | null>(null);
  // ยังไม่เลือกเอง = เปิดใบแรกให้ พออนุมัติเสร็จใบถัดไปจะเปิดต่อทันที ไม่ต้องกดเปิดทีละใบ
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const fileInput = useRef<HTMLInputElement>(null);
  const { call, busy, error, setError } = usePayableApi();

  const firstWaiting = view === "history" ? undefined : rows.find((r) => r.status === "PENDING" || r.status === "DUPLICATE")?.id;
  const openId = picked === null ? null : rows.some((r) => r.id === picked) ? picked : firstWaiting;

  const go = (params: Record<string, string>) => {
    const clean = Object.entries(params).filter(([, value]) => value.trim());
    startTransition(() => router.push(`${pathname}?${new URLSearchParams(clean)}`));
  };

  async function upload(files: FileList) {
    setMessage(null);
    let added = 0;
    let duplicates = 0;
    const problems: string[] = [];
    // ทีละไฟล์: แต่ละไฟล์รอ AI หลายวินาที ส่งพร้อมกันหมดจะชนเพดานเวลาและโควตา
    for (const [index, file] of Array.from(files).entries()) {
      setMessage(`AI กำลังอ่านไฟล์ ${index + 1}/${files.length}: ${file.name}`);
      const json = await sendBill(file);
      if (json.error) problems.push(`${file.name}: ${json.error}`);
      else if (json.created.length === 0) problems.push(`${file.name}: AI ไม่พบบิลที่ต้องจ่ายในไฟล์นี้`);
      else for (const item of json.created) item.duplicate ? (duplicates += 1) : (added += 1);
    }
    if (fileInput.current) fileInput.current.value = "";
    setMessage(added || duplicates ? `เพิ่ม ${added} รายการ${duplicates ? ` และสงสัยซ้ำ ${duplicates} รายการ` : ""}` : null);
    setError(problems.length ? problems.join(" / ") : null);
    router.refresh();
    window.dispatchEvent(new Event("payables-changed"));
  }

  const item = (row: PayableRow) => (
    <PayableItem key={row.id} row={row} open={row.id === openId} onToggle={() => setPicked(row.id === openId ? null : row.id)} canAct={canEdit && canApprove} branches={branches} />
  );
  const empty = (text: string) => <p className="rounded-2xl border border-dashed border-gray-300 px-4 py-10 text-center text-sm text-gray-600">{text}</p>;
  const tile = TILES.find((t) => t.key === tab);

  return (
    <div className="space-y-4">
      <datalist id="payable-vendors">{vendorNames.map((name) => <option key={name} value={name} />)}</datalist>
      <Zone
        title={view === "history" ? "ประวัติบิล" : "เลือกดูบิล"}
        aside={
          view === "history" ? (
            <button className={secondaryBtn} onClick={() => go({})}><ArrowLeft size={15} />กลับไปตรวจบิล</button>
          ) : (
            <>
              {canEdit && (
                <>
                  <input ref={fileInput} type="file" multiple hidden accept=".pdf,.jpg,.jpeg,.png" onChange={(e) => e.target.files?.length && void upload(e.target.files)} />
                  <button className={secondaryBtn} disabled={busy} onClick={() => fileInput.current?.click()}><Upload size={15} />เพิ่มไฟล์</button>
                  <button className={secondaryBtn} onClick={() => startAdding("bill")}><Plus size={15} />พิมพ์เอง</button>
                  <button className={secondaryBtn} onClick={() => startAdding("advance")}><HandCoins size={15} />กรรมการสำรองจ่าย</button>
                </>
              )}
              <button className={secondaryBtn} onClick={() => go({ tab: "all" })}><History size={15} />ประวัติ</button>
            </>
          )
        }
      >
        {view === "history" ? (
          <>
            <div className="flex flex-wrap gap-2">
              {history.map((h) => (
                <button key={h.key} aria-current={h.key === tab ? "page" : undefined} onClick={() => go({ tab: h.key, q: search })} className={clsx("rounded-full border px-4 py-1.5 text-sm font-semibold", h.key === tab ? "border-brand-600 bg-brand-600 text-white" : "border-gray-300 bg-white text-gray-700 hover:bg-gray-50")}>{h.label}</button>
              ))}
            </div>
            <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); go({ tab, q: search }); }}>
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="ค้นหาชื่อ ค่าอะไร หรือเลขที่บิล" aria-label="ค้นหา" className={inputCls} />
              <button className={clsx(secondaryBtn, "shrink-0")}><Search size={15} />ค้นหา</button>
            </form>
          </>
        ) : (
          <>
            <div role="group" aria-label="วิธีดูบิล" className="inline-flex rounded-xl bg-gray-100 p-1">
              {([["status", "ตามสถานะ", LayoutGrid], ["day", "รายวัน", CalendarDays]] as const).map(([key, label, Icon]) => (
                <button key={key} aria-pressed={view === key} onClick={() => go(key === "day" ? { view: "day" } : {})} className={clsx("inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold", view === key ? "bg-white text-brand-800 shadow-card" : "text-gray-600 hover:text-gray-900")}>
                  <Icon size={16} />{label}
                </button>
              ))}
            </div>
            {view === "day" ? (
              <WeekStrip date={date} today={today} days={days} onPick={(day) => go({ view: "day", date: day })} />
            ) : (
              <div className="mt-4 grid grid-cols-3 gap-2 sm:gap-3">
                {TILES.map(({ key, label, hint, Icon, on, icon }) => (
                  <button key={key} aria-current={key === tab ? "page" : undefined} onClick={() => go({ tab: key })} className={clsx("flex flex-col gap-2 rounded-xl border p-3 text-left transition-colors sm:flex-row sm:items-center sm:gap-4 sm:p-4", key === tab ? on : "border-gray-200 bg-white hover:bg-gray-50")}>
                    <span className={clsx("hidden h-11 w-11 shrink-0 items-center justify-center rounded-xl sm:flex", icon)}><Icon size={22} aria-hidden /></span>
                    <span className="min-w-0">
                      <span className="block text-2xl font-bold leading-none text-gray-900">{counts[key]}</span>
                      <span className="mt-1 block text-sm font-semibold text-gray-800">{label}</span>
                      <span className="hidden text-xs text-gray-600 sm:block">{hint}</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </Zone>

      {message && <p role="status" className="rounded-xl bg-brand-50 px-4 py-3 text-sm font-medium text-brand-800">{message}</p>}
      <ErrorText>{error}</ErrorText>

      {adding && (
        <Zone title={adding === "bill" ? "เพิ่มบิลเอง" : "กรรมการสำรองจ่าย"} detail={adding === "advance" && "ใส่ทุกรายการที่จ่ายไปก่อนพร้อมหมวด ตอนตั้งโอนจะรวมเป็นยอดเดียว"}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const created = await call("/api/accounting/payables", "POST", adding === "advance" ? { ...form, isAdvance: true, amount: plain(itemsTotal(form.items)) } : form);
              if (!created) return;
              setAdding(null);
              setMessage(created.duplicate ? "บิลนี้ซ้ำกับรายการเดิม จึงอยู่ใน “สงสัยซ้ำ”" : "เพิ่มรายการแล้ว");
            }}
          >
            {adding === "bill" ? <BillFields form={form} setForm={setForm} /> : <AdvanceFields form={form} setForm={setForm} />}
            <div className="mt-4 flex gap-2">
              <button className={primaryBtn} disabled={busy}>เพิ่มรายการ</button>
              <button type="button" className={secondaryBtn} onClick={() => setAdding(null)}>ยกเลิก</button>
            </div>
          </form>
        </Zone>
      )}

      <div className={clsx("space-y-5 transition-opacity", loading && "opacity-50")}>
        {view === "day" ? (
          <>
            <h2 className="text-lg font-bold text-gray-900">บิลที่เข้ามาวัน{dayLabel(date)}</h2>
            {DAY_GROUPS.map(({ title, match }) => {
              const group = rows.filter((r) => match(r.status));
              return group.length > 0 && (
                <section key={title}>
                  <h3 className="mb-2 text-sm font-semibold text-gray-700">{title} {group.length} ใบ</h3>
                  <ul className="space-y-2">{group.map(item)}</ul>
                </section>
              );
            })}
            {failed.length > 0 && (
              <section>
                <h3 className="mb-2 text-sm font-semibold text-gray-700">อ่านไม่สำเร็จ {failed.length} ไฟล์</h3>
                <ul className="space-y-2">{failed.map((row) => <FailedCard key={row.id} row={row} canEdit={canEdit} />)}</ul>
              </section>
            )}
            {rows.length + failed.length === 0 && empty("ไม่มีบิลเข้ามาในวันที่เลือก")}
          </>
        ) : (
          <section>
            <h2 className="mb-2 text-lg font-bold text-gray-900">{tile?.label ?? history.find((h) => h.key === tab)?.label}</h2>
            {(tab === "failed" ? failed : rows).length === 0
              ? empty(q ? "ไม่พบรายการที่ค้นหา" : tab === "pending" ? "ตรวจครบแล้ว ไม่มีบิลค้าง" : "ไม่มีรายการ")
              : <ul className="space-y-2">{tab === "failed" ? failed.map((row) => <FailedCard key={row.id} row={row} canEdit={canEdit} />) : rows.map(item)}</ul>}
          </section>
        )}
      </div>
    </div>
  );
}
