"use client";

import { useState } from "react";
import { CategoryName, CategorySelect } from "./payables/CategoryFields";
import { ErrorText, Field, inputCls, primaryBtn, secondaryBtn, usePayableApi } from "./payables/ui";

export interface PartnerBillingValues {
  nickname: string | null;
  bankName: string | null;
  bankAccountNo: string | null;
  payCategory: string | null;
  payPurpose: string | null;
  storeIds: string[];
}
export interface StoreOption {
  id: string;
  name: string;
  creditTerm: boolean;
}
// ช่องธนาคารพิมพ์เองได้ แต่มีชื่อมาตรฐานให้เลือก จะได้สะกดเหมือนกันทั้งทะเบียน
const BANKS = ["กสิกรไทย", "ไทยพาณิชย์", "กรุงเทพ", "กรุงไทย", "กรุงศรีอยุธยา", "ทหารไทยธนชาต", "ออมสิน", "ยูโอบี", "ซีไอเอ็มบี ไทย", "เกียรตินาคินภัทร", "แลนด์ แอนด์ เฮ้าส์", "ธ.ก.ส."];
const chip = "inline-block rounded-full px-2 py-0.5 text-xs font-medium";

/** ป้ายใต้ชื่อคู่ค้า เห็นได้โดยไม่ต้องเปิดว่ารายไหนตั้งค่าไว้สำหรับตรวจบิลแล้ว */
export function PartnerBillingSummary({ billing, mallStoreIds, stores }: { billing: PartnerBillingValues; mallStoreIds: string[]; stores: StoreOption[] }) {
  const linked = stores.filter((s) => billing.storeIds.includes(s.id) || mallStoreIds.includes(s.id));
  if (!billing.payCategory && !billing.bankAccountNo && !billing.nickname && linked.length === 0) return null;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1.5">
      {billing.nickname && <span className="text-xs text-gray-600">เรียกว่า {billing.nickname}</span>}
      {linked.map((s) => <span key={s.id} className={`${chip} bg-sky-100 text-sky-900`}>{s.name}{mallStoreIds.includes(s.id) && " · เครดิตเทอม"}</span>)}
      {billing.payCategory && <span className={`${chip} bg-brand-100 text-brand-800`}><CategoryName value={billing.payCategory} short /></span>}
      {billing.bankAccountNo && <span className="text-xs tabular-nums text-gray-600">{billing.bankName} {billing.bankAccountNo}</span>}
    </div>
  );
}

export default function PartnerBillingForm({ partnerId, initial, mallStoreIds, stores, onSaved, onCancel }: {
  partnerId: string;
  initial: PartnerBillingValues;
  mallStoreIds: string[];
  stores: StoreOption[];
  onSaved: (billing: PartnerBillingValues) => void;
  onCancel: () => void;
}) {
  const { call, busy, error } = usePayableApi();
  const [form, setForm] = useState(initial);
  const text = (key: "nickname" | "bankName" | "bankAccountNo" | "payPurpose", extra: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <input value={form[key] ?? ""} onChange={(e) => setForm({ ...form, [key]: e.target.value || null })} className={inputCls} {...extra} />
  );
  const auto = stores.filter((s) => mallStoreIds.includes(s.id));
  const choices = stores.filter((s) => !mallStoreIds.includes(s.id));

  return (
    <form
      className="rounded-xl border border-gray-200 bg-white p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await call(`/api/accounting/partners/${partnerId}/billing`, "PUT", form)) onSaved(form);
      }}
    >
      <p className="text-base font-bold text-gray-900">ใช้ตอนตรวจบิล</p>
      <p className="mb-3 text-sm text-gray-700">บิลที่ชื่อหรือเลขผู้เสียภาษีตรงกับรายนี้ ระบบเติมให้เอง และเตือนถ้าเลขบัญชีในบิลไม่ตรง</p>
      <ErrorText>{error}</ErrorText>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="หมวดค่าใช้จ่าย"><CategorySelect value={form.payCategory ?? ""} onChange={(category) => setForm({ ...form, payCategory: category || null })} /></Field>
        <Field label="ชื่อที่เราเรียก (ถ้าบิลพิมพ์ชื่อร้าน)">{text("nickname")}</Field>
        <Field label="ธนาคาร">{text("bankName", { list: "partner-banks" })}</Field>
        <Field label="เลขบัญชี">{text("bankAccountNo", { inputMode: "numeric" })}</Field>
        <Field label="เป็นค่าอะไร (ไม่บังคับ ใช้แทนข้อความที่ AI อ่าน)" wide>{text("payPurpose", { placeholder: "เช่น ค่าเช่าสาขาบางนา" })}</Field>
      </div>
      <datalist id="partner-banks">{BANKS.map((bank) => <option key={bank} value={bank} />)}</datalist>

      <fieldset className="mt-4">
        <legend className="text-sm font-medium text-gray-700">สาขาของเราที่เช่ากับรายนี้</legend>
        {auto.length > 0 && <p className="mt-1 text-sm text-sky-900">เชื่อมจากหน้าวางบิลให้แล้ว: {auto.map((s) => s.name).join(", ")}</p>}
        <div className="mt-2 flex flex-wrap gap-2">
          {choices.map((s) => {
            const on = form.storeIds.includes(s.id);
            return (
              <label key={s.id} className={`cursor-pointer rounded-lg border px-3 py-1.5 text-sm focus-within:ring-2 focus-within:ring-brand-300 ${on ? "border-brand-600 bg-brand-50 font-semibold text-brand-900" : "border-gray-300 bg-white text-gray-700 hover:bg-gray-50"}`}>
                <input type="checkbox" className="sr-only" checked={on} onChange={() => setForm({ ...form, storeIds: on ? form.storeIds.filter((id) => id !== s.id) : [...form.storeIds, s.id] })} />
                {s.name}
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className="mt-4 flex gap-2">
        <button className={primaryBtn} disabled={busy}>บันทึก</button>
        <button type="button" className={secondaryBtn} onClick={onCancel}>ยกเลิก</button>
      </div>
    </form>
  );
}
