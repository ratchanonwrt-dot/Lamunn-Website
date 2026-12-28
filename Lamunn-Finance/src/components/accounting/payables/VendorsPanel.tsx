"use client";

import { useState } from "react";
import clsx from "clsx";
import { Pencil, Plus, Search } from "lucide-react";
import { categoryLabel, categoryShort } from "@/lib/accounting/payables/categories";
import { CategorySelect } from "./CategoryFields";
import { dangerBtn, ErrorText, Field, inputCls, primaryBtn, secondaryBtn, usePayableApi, Zone } from "./ui";

export interface VendorRow {
  id: string;
  name: string;
  companyName: string;
  address: string;
  bankName: string | null;
  bankAccountNo: string | null;
  category: string | null;
  purpose: string | null;
}
const blank = { name: "", companyName: "", address: "", bankName: "", bankAccountNo: "", category: "", purpose: "" };
type Form = typeof blank;
const URL = "/api/accounting/payables/vendors";
// ช่องธนาคารพิมพ์เองได้ แต่มีชื่อมาตรฐานให้เลือก จะได้สะกดเหมือนกันทั้งสมุด
const BANKS = ["กสิกรไทย", "ไทยพาณิชย์", "กรุงเทพ", "กรุงไทย", "กรุงศรีอยุธยา", "ทหารไทยธนชาต", "ออมสิน", "ยูโอบี", "ซีไอเอ็มบี ไทย", "เกียรตินาคินภัทร", "แลนด์ แอนด์ เฮ้าส์", "ธ.ก.ส."];

function VendorForm({ initial, id, onDone }: { initial: Form; id?: string; onDone: () => void }) {
  const { call, busy, error } = usePayableApi();
  const [form, setForm] = useState(initial);
  const [deleting, setDeleting] = useState(false);
  const text = (key: keyof Form, extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <input value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} className={inputCls} {...extra} />
  );
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (await call(URL, id ? "PUT" : "POST", { ...form, id })) onDone();
      }}
    >
      <ErrorText>{error}</ErrorText>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="ชื่อคู่ค้า (ชื่อที่เราเรียก)">{text("name", { required: true, autoFocus: true })}</Field>
        <Field label="ชื่อบริษัท (ตามที่พิมพ์ในบิล)">{text("companyName", { placeholder: "เว้นไว้ถ้าเป็นชื่อเดียวกัน" })}</Field>
        <Field label="ธนาคาร">{text("bankName", { list: "vendor-banks" })}</Field>
        <Field label="เลขบัญชี">{text("bankAccountNo", { inputMode: "numeric" })}</Field>
        <Field label="หมวดค่าใช้จ่าย"><CategorySelect value={form.category} onChange={(category) => setForm({ ...form, category })} /></Field>
        <Field label="เป็นค่าอะไร (ไม่บังคับ ใช้แทนข้อความที่ AI อ่าน)">{text("purpose", { placeholder: "เช่น ค่าเช่าสาขาบางนา" })}</Field>
        <Field label="ที่อยู่ (ใส่เมื่อชื่อเดียวกันมีหลายสาขา)" wide>{text("address")}</Field>
      </div>
      <datalist id="vendor-banks">{BANKS.map((bank) => <option key={bank} value={bank} />)}</datalist>
      <div className="mt-4 flex flex-wrap gap-2">
        <button className={primaryBtn} disabled={busy}>{id ? "บันทึก" : "เพิ่มคู่ค้า"}</button>
        <button type="button" className={secondaryBtn} onClick={onDone}>ยกเลิก</button>
        {id && (
          <button type="button" className={clsx(dangerBtn, "ml-auto")} disabled={busy} onClick={() => (deleting ? void call(URL, "DELETE", { id }) : setDeleting(true))}>
            {deleting ? "ยืนยันลบคู่ค้า" : "ลบ"}
          </button>
        )}
      </div>
    </form>
  );
}

export default function VendorsPanel({ vendors, canAct }: { vendors: VendorRow[]; canAct: boolean }) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  const shown = vendors.filter((v) => !needle || [v.name, v.companyName, v.bankAccountNo, v.purpose, categoryLabel(v.category)].some((t) => t?.toLowerCase().includes(needle)));

  return (
    <div className="space-y-4">
      {adding && <Zone title="เพิ่มคู่ค้า"><VendorForm initial={blank} onDone={() => setAdding(false)} /></Zone>}
      <Zone
        title={`คู่ค้าทั้งหมด ${vendors.length} ราย`}
        detail="บิลที่ชื่อตรงกับคู่ค้า ระบบเลือกหมวดและเติมเลขบัญชีให้เอง และเตือนถ้าเลขบัญชีในบิลไม่ตรงกับที่นี่"
        aside={canAct && !adding && <button className={primaryBtn} onClick={() => setAdding(true)}><Plus size={16} />เพิ่มคู่ค้า</button>}
      >
        <div className="relative">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ค้นหาชื่อ เลขบัญชี หรือหมวด" aria-label="ค้นหาคู่ค้า" className={clsx(inputCls, "pl-9")} />
        </div>
        {shown.length === 0 ? (
          <p className="py-10 text-center text-sm text-gray-600">{vendors.length ? "ไม่พบคู่ค้าที่ค้นหา" : "ยังไม่มีคู่ค้า เพิ่มเองได้ที่นี่ หรือกดจำคู่ค้าตอนอนุมัติบิล"}</p>
        ) : (
          <ul className="mt-3 divide-y divide-gray-100">
            {shown.map((v) => (
              <li key={v.id} className="py-3">
                {editing === v.id ? (
                  <VendorForm
                    id={v.id}
                    initial={{ ...v, bankName: v.bankName ?? "", bankAccountNo: v.bankAccountNo ?? "", category: v.category ?? "", purpose: v.purpose ?? "" }}
                    onDone={() => setEditing(null)}
                  />
                ) : (
                  <div className="grid items-center gap-x-4 gap-y-1 sm:grid-cols-[minmax(0,5fr)_minmax(0,4fr)_minmax(0,4fr)_auto]">
                    <div className="min-w-0">
                      <p className="font-semibold text-gray-900">{v.name}</p>
                      {v.companyName !== v.name && <p className="text-sm text-gray-700">{v.companyName}</p>}
                      {v.address && <p className="text-sm text-gray-600">{v.address}</p>}
                    </div>
                    <p className="text-sm text-gray-900">{v.bankAccountNo ? <>{v.bankName} <span className="whitespace-nowrap tabular-nums">{v.bankAccountNo}</span></> : <span className="text-amber-800">ยังไม่มีเลขบัญชี</span>}</p>
                    <div className="min-w-0 text-sm">
                      <span className={clsx("inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold", v.category ? "bg-brand-100 text-brand-800" : "bg-amber-100 text-amber-900")}>{categoryShort(v.category)}</span>
                      {v.purpose && <p className="mt-0.5 text-gray-700">{v.purpose}</p>}
                    </div>
                    {canAct && <button className={clsx(secondaryBtn, "justify-self-start")} onClick={() => setEditing(v.id)}><Pencil size={14} />แก้ไข</button>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Zone>
    </div>
  );
}
