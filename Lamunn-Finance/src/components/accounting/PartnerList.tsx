"use client";

import { useEffect, useMemo, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import clsx from "clsx";
import { ChevronDown, Search, X } from "lucide-react";
import { useServerRefresh } from "./useServerRefresh";
import PartnerBillingForm, { PartnerBillingSummary, type PartnerBillingValues, type StoreOption } from "./PartnerBillingForm";
import PartnerBranchManager, { type PartnerBranchItem } from "./PartnerBranchManager";
import { partnerAccountForType } from "@/lib/accounting/partnerAccounts";
import { groupPartners, PARTNER_KINDS, type PartnerCompany, type PartnerKind } from "@/lib/accounting/partnerGroups";
import type { Category } from "@/lib/accounting/payables/categories";

export interface PartnerListItem {
  id: string;
  name: string;
  type: "DEBTOR" | "CREDITOR";
  phone: string | null;
  taxId: string | null;
  branchTag: string | null;
  address: string | null;
  note: string | null;
  isActive: boolean;
  usedCount: number;
  branches: PartnerBranchItem[];
  billing: PartnerBillingValues;
  /** สาขาเครดิตเทอมที่เชื่อมให้เองจากหน้าวางบิล */
  mallStoreIds: string[];
}

type Company = PartnerCompany<PartnerListItem>;
type Panel = { id: string; view: "edit" | "billing" | "branches" };

// สีประจำหมวด ใช้ซ้ำทั้งการ์ดด้านบนและหัวกลุ่ม ให้จำหมวดจากสีได้
const KIND_STYLE: Record<PartnerKind, { dot: string; card: string }> = {
  space: { dot: "bg-sky-500", card: "border-sky-500 bg-sky-50" },
  supply: { dot: "bg-emerald-500", card: "border-emerald-500 bg-emerald-50" },
  company: { dot: "bg-brand-500", card: "border-brand-500 bg-brand-50" },
  fuel: { dot: "bg-amber-500", card: "border-amber-500 bg-amber-50" },
  official: { dot: "bg-violet-500", card: "border-violet-500 bg-violet-50" },
  person: { dot: "bg-rose-400", card: "border-rose-400 bg-rose-50" },
  customer: { dot: "bg-gray-500", card: "border-gray-500 bg-gray-100" },
};
const PREVIEW = 6;
const usedOf = (c: Company) => c.rows.reduce((sum, p) => sum + p.usedCount, 0);
const branchName = (tag: string) => (/^\d+$/.test(tag.trim()) ? `สาขา ${tag.trim()}` : tag);

/** รายชื่อคู่ค้าแยกหมวด หนึ่งบริษัทหนึ่งแถว กดแถวเพื่อดูสาขา ที่อยู่ และปุ่มแก้ไข
 *
 * ค้นหาและแยกหมวดฝั่งเบราว์เซอร์ล้วน — คู่ค้ามีหลักร้อยราย โหลดมาทั้งหมดครั้งเดียวแล้วกรองในหน่วยความจำ
 * เร็วกว่าและไม่ต้องยิงเซิร์ฟเวอร์ทุกตัวอักษรที่พิมพ์
 *
 * แก้/ปิดใช้/ลบ แล้วแถวเปลี่ยนบนจอทันทีที่ API ตอบ (แก้สำเนาในหน่วยความจำก่อน)
 * ส่วน router.refresh() วิ่งเบื้องหลังเพื่อ sync ข้อมูลจากเซิร์ฟเวอร์ตามมา — ไม่ต้องรอหน้าโหลดซ้ำ */
export default function PartnerList({ partners, canEdit, canEditBilling, stores, categories }: { partners: PartnerListItem[]; canEdit: boolean; canEditBilling: boolean; stores: StoreOption[]; categories: Category[] }) {
  const [items, setItems] = useState(partners);
  const [query, setQuery] = useState("");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const pathname = usePathname();
  const group = useSearchParams().get("group");
  const selected = PARTNER_KINDS.find((k) => k.key === group)?.key ?? null;

  useEffect(() => {
    setItems(partners);
  }, [partners]);

  // ข้อมูลอยู่ในเบราว์เซอร์ครบแล้ว เปลี่ยนแค่ที่อยู่หน้าเว็บ (กดย้อนกลับ/บุ๊กมาร์กได้) ไม่ต้องโหลดจากเซิร์ฟเวอร์ใหม่
  const select = (kind: PartnerKind | null) => {
    window.history.pushState(null, "", kind ? `${pathname}?group=${kind}` : pathname);
    setOpenKey(null);
  };
  const patch = (id: string, changes: Partial<PartnerListItem>) =>
    setItems((prev) => prev.map((p) => (p.id === id ? { ...p, ...changes } : p)));
  const remove = (id: string) => setItems((prev) => prev.filter((p) => p.id !== id));

  const companies = useMemo(() => {
    const groupOf = new Map(categories.map((c) => [c.key, c.groupKey]));
    return groupPartners(
      items,
      (p) => ({ id: p.id, name: p.name, type: p.type, taxId: p.taxId, branchTag: p.branchTag, payCategory: p.billing.payCategory, hasStores: p.billing.storeIds.length + p.mallStoreIds.length > 0 }),
      (key) => groupOf.get(key)
    );
  }, [items, categories]);

  const q = query.trim().toLowerCase();
  // จัดกลุ่มก่อนแล้วค่อยกรองแถวข้างใน ค้นเลขสาขาจึงเหลือเฉพาะสาขานั้น โดยบริษัทไม่ย้ายหมวด
  const found = useMemo(() => {
    if (!q) return companies;
    const hit = (p: PartnerListItem) =>
      [p.name, p.billing.nickname, p.billing.bankAccountNo, p.taxId, p.phone, p.branchTag, p.note, p.address, ...p.branches.flatMap((branch) => [branch.branchTag, branch.address])]
        .some((f) => (f ?? "").toLowerCase().includes(q));
    return companies.map((c) => ({ ...c, rows: c.rows.filter(hit) })).filter((c) => c.rows.length > 0);
  }, [companies, q]);

  const shown = PARTNER_KINDS.map((k) => ({ ...k, companies: found.filter((c) => c.kind === k.key) })).filter((k) => (selected ? k.key === selected : true) && k.companies.length > 0);
  const card = (kind: PartnerKind | null, label: string, count: number) => (
    <button
      key={kind ?? "all"}
      type="button"
      aria-pressed={selected === kind}
      onClick={() => select(kind)}
      className={clsx(
        "rounded-xl border-2 px-3.5 py-2.5 text-left transition",
        selected === kind ? (kind ? KIND_STYLE[kind].card : "border-gray-900 bg-white") : "border-gray-200 bg-white hover:border-gray-300 hover:bg-gray-50"
      )}
    >
      <span className="flex items-center gap-2 text-sm font-medium text-gray-800">
        {kind && <span className={clsx("h-2.5 w-2.5 shrink-0 rounded-full", KIND_STYLE[kind].dot)} />}
        {label}
      </span>
      <span className="mt-0.5 block text-xl font-bold tabular-nums text-gray-900">{count} <span className="text-xs font-normal text-gray-600">ราย</span></span>
    </button>
  );

  if (items.length === 0)
    return (
      <div className="rounded-xl border border-dashed border-gray-300 bg-white px-6 py-10 text-center">
        <p className="text-sm font-medium text-gray-700">ยังไม่มีคู่ค้า</p>
        <p className="mt-1 text-sm text-gray-500">เพิ่มทีละคน หรือนำเข้าจาก Excel ด้านบน</p>
      </div>
    );

  return (
    <div>
      <div className="relative mb-4 w-full sm:max-w-xl">
        <Search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="ค้นหาคู่ค้า"
          placeholder="ค้นหาชื่อ / เลขผู้เสียภาษี / สาขา / เบอร์โทร / หมายเหตุ"
          className="w-full rounded-xl border border-gray-300 bg-white py-2.5 pl-10 pr-10 text-sm text-gray-900"
        />
        {query && (
          <button type="button" onClick={() => setQuery("")} aria-label="ล้างคำค้น" className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1.5 text-gray-500 hover:bg-gray-100">
            <X size={15} />
          </button>
        )}
      </div>

      <div className="mb-5 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        {card(null, "ทั้งหมด", found.length)}
        {PARTNER_KINDS.map((k) => card(k.key, k.label, found.filter((c) => c.kind === k.key).length))}
      </div>

      {shown.length === 0 && (
        <div className="rounded-xl border border-dashed border-gray-300 bg-white px-6 py-10 text-center text-sm text-gray-600">
          <p>{q ? <>ไม่พบ &ldquo;{query}&rdquo;{selected && " ในหมวดนี้"}</> : "ยังไม่มีคู่ค้าในหมวดนี้"}</p>
          {selected && found.length > 0 && (
            <button type="button" onClick={() => select(null)} className="mt-2 font-medium text-brand-700 hover:underline">{q ? `ดูที่พบในหมวดอื่น ${found.length} ราย` : "ดูทุกหมวด"}</button>
          )}
        </div>
      )}

      <div className="space-y-5">
        {shown.map((group) => {
          // หน้ารวมโชว์แค่รายที่ใช้บ่อย ไม่งั้นต้องเลื่อนผ่านหลายร้อยแถวกว่าจะถึงหมวดถัดไป
          const preview = !selected && !q && group.companies.length > PREVIEW;
          const list = preview ? [...group.companies].sort((a, b) => usedOf(b) - usedOf(a)).slice(0, PREVIEW) : group.companies;
          const account = partnerAccountForType(group.key === "customer" ? "DEBTOR" : "CREDITOR");
          return (
            <section key={group.key} className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-gray-200 bg-gray-50 px-4 py-3">
                <h2 className="flex items-center gap-2.5 text-base font-bold text-gray-900">
                  <span className={clsx("h-3 w-3 rounded-full", KIND_STYLE[group.key].dot)} />
                  {group.label}
                  <span className="text-sm font-normal text-gray-600">{group.companies.length} ราย{preview && " · แสดงรายที่ใช้บ่อย"}</span>
                </h2>
                <span className="text-xs text-gray-600">บัญชี {account.code} {account.nameTh}</span>
              </div>
              <ul className="divide-y divide-gray-100">
                {list.map((company) => (
                  <CompanyRow
                    key={company.key}
                    company={company}
                    query={q}
                    stores={stores}
                    open={openKey === company.key}
                    onToggle={() => {
                      setOpenKey((current) => (current === company.key ? null : company.key));
                      setPanel(null);
                    }}
                  >
                    {company.rows.map((p) => (
                      <PartnerDetail
                        key={p.id}
                        partner={p}
                        stores={stores}
                        canEdit={canEdit}
                        canEditBilling={canEditBilling}
                        view={panel?.id === p.id ? panel.view : null}
                        onView={(view) => setPanel(view ? { id: p.id, view } : null)}
                        onPatch={(changes) => patch(p.id, changes)}
                        onRemoved={() => remove(p.id)}
                      />
                    ))}
                  </CompanyRow>
                ))}
              </ul>
              {preview && (
                <button type="button" onClick={() => select(group.key)} className="w-full border-t border-gray-100 px-4 py-3 text-sm font-medium text-brand-700 hover:bg-gray-50">
                  ดูทั้งหมด {group.companies.length} ราย
                </button>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

function CompanyRow({ company, query, stores, open, onToggle, children }: { company: Company; query: string; stores: StoreOption[]; open: boolean; onToggle: () => void; children: React.ReactNode }) {
  const { rows } = company;
  const [first] = rows;
  const many = rows.length > 1;
  const used = usedOf(company);
  // แถวรวมหลายสาขาโชว์เฉพาะของที่เป็นของทั้งบริษัท เลขบัญชีและชื่อเรียกดูรายสาขาข้างใน
  const billing: PartnerBillingValues = many
    ? { nickname: null, bankName: null, bankAccountNo: null, payPurpose: null, payCategory: rows.find((p) => p.billing.payCategory)?.billing.payCategory ?? null, storeIds: rows.flatMap((p) => p.billing.storeIds) }
    : first.billing;
  return (
    <li className={clsx(open && "bg-gray-50")}>
      <button type="button" aria-expanded={open} onClick={onToggle} className={clsx("flex w-full items-center gap-4 px-4 py-3 text-left hover:bg-gray-50", rows.every((p) => !p.isActive) && "opacity-60")}>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-gray-900">
            <Highlight text={first.name} query={query} />
            {rows.every((p) => !p.isActive) && <span className="ml-2 text-xs font-normal text-gray-600">(ปิดใช้งาน)</span>}
          </span>
          <PartnerBillingSummary billing={billing} mallStoreIds={rows.flatMap((p) => p.mallStoreIds)} stores={stores} />
        </span>
        {many ? (
          <span className="shrink-0 rounded-full bg-gray-200 px-2.5 py-0.5 text-xs font-semibold text-gray-800">{rows.length} {rows.every((p) => p.branchTag) ? "สาขา" : "รายการ"}</span>
        ) : (
          first.branchTag && <span className="hidden max-w-48 shrink-0 truncate text-xs text-gray-600 sm:block">{branchName(first.branchTag)}</span>
        )}
        <span className="hidden w-24 shrink-0 text-right text-xs tabular-nums text-gray-600 sm:block">{used ? `ใช้ ${used} ครั้ง` : "ยังไม่เคยใช้"}</span>
        <ChevronDown size={17} className={clsx("shrink-0 text-gray-500 transition-transform", open && "rotate-180")} />
      </button>
      {open && <div className="space-y-2.5 px-4 pb-4">{children}</div>}
    </li>
  );
}

function PartnerDetail({ partner: p, stores, canEdit, canEditBilling, view, onView, onPatch, onRemoved }: {
  partner: PartnerListItem;
  stores: StoreOption[];
  canEdit: boolean;
  canEditBilling: boolean;
  view: Panel["view"] | null;
  onView: (view: Panel["view"] | null) => void;
  onPatch: (changes: Partial<PartnerListItem>) => void;
  onRemoved: () => void;
}) {
  const facts: [string, string | null][] = [
    ["เลขผู้เสียภาษี", p.taxId],
    ["เบอร์โทร", p.phone],
    ["ที่อยู่", p.address],
    ["หมายเหตุ", p.note],
  ];
  const filled = facts.filter(([, value]) => value);
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4">
      {view === "edit" ? (
        <PartnerEditForm
          partner={p}
          onSaved={(changes) => {
            onPatch(changes);
            onView(null);
          }}
          onCancel={() => onView(null)}
        />
      ) : (
        <>
          <p className="text-sm font-semibold text-gray-900">
            {p.branchTag ? branchName(p.branchTag) : "ไม่ได้ระบุสาขา"}
            <span className="ml-2 font-normal text-gray-600">{p.name}</span>
            {!p.isActive && <span className="ml-2 text-xs font-normal text-gray-600">(ปิดใช้งาน)</span>}
          </p>
          <PartnerBillingSummary billing={p.billing} mallStoreIds={p.mallStoreIds} stores={stores} />
          {filled.length > 0 && (
            <dl className="mt-2 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[7.5rem_1fr]">
              {filled.map(([label, value]) => (
                <div key={label} className="contents">
                  <dt className="text-gray-600">{label}</dt>
                  <dd className="break-words text-gray-900">{value}</dd>
                </div>
              ))}
            </dl>
          )}
          {canEdit && <RowActions partner={p} view={view} onView={onView} canEditBilling={canEditBilling} onToggled={(isActive) => onPatch({ isActive })} onRemoved={onRemoved} />}
        </>
      )}
      {view === "billing" && (
        <div className="mt-3">
          <PartnerBillingForm
            partnerId={p.id}
            initial={p.billing}
            mallStoreIds={p.mallStoreIds}
            stores={stores}
            onSaved={(billing) => {
              onPatch({ billing });
              onView(null);
            }}
            onCancel={() => onView(null)}
          />
        </div>
      )}
      {view === "branches" && (
        <div className="mt-3">
          <PartnerBranchManager partnerId={p.id} partnerName={p.name} initialBranches={p.branches} />
        </div>
      )}
    </div>
  );
}

/** เน้นส่วนที่ตรงกับคำค้นให้เห็นง่ายเวลากวาดตาหารายชื่อ */
function Highlight({ text, query }: { text: string; query: string }) {
  if (!query) return <>{text}</>;
  const i = text.toLowerCase().indexOf(query);
  if (i === -1) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <mark className="rounded bg-amber-200 px-0.5">{text.slice(i, i + query.length)}</mark>
      {text.slice(i + query.length)}
    </>
  );
}

function RowActions({ partner, view, onView, canEditBilling, onToggled, onRemoved }: {
  partner: PartnerListItem;
  view: Panel["view"] | null;
  onView: (view: Panel["view"] | null) => void;
  canEditBilling: boolean;
  onToggled: (isActive: boolean) => void;
  onRemoved: () => void;
}) {
  const { refresh } = useServerRefresh();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggleActive() {
    setBusy(true);
    setError(null);
    const next = !partner.isActive;
    const res = await fetch(`/api/accounting/partners/${partner.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: next }),
    });
    setBusy(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? "ทำรายการไม่สำเร็จ");
      return;
    }
    onToggled(next);
    refresh();
  }

  async function remove() {
    if (!confirm(`ลบคู่ค้า "${partner.name}" ทิ้ง?`)) return;
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/accounting/partners/${partner.id}`, { method: "DELETE" });
    setBusy(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? "ลบไม่สำเร็จ");
      return;
    }
    onRemoved();
    refresh();
  }

  const button = "rounded-lg border px-3 py-1.5 text-sm font-medium disabled:opacity-50";
  const plain = "border-gray-300 bg-white text-gray-800 hover:bg-gray-50";
  const pressed = "border-brand-600 bg-brand-50 text-brand-900";
  const toggle = (next: Panel["view"]) => onView(view === next ? null : next);
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <button type="button" onClick={() => onView("edit")} className={clsx(button, plain)}>แก้ไขข้อมูล</button>
      {canEditBilling && (
        <button type="button" aria-expanded={view === "billing"} onClick={() => toggle("billing")} className={clsx(button, view === "billing" ? pressed : plain)}>หมวดและเลขบัญชี</button>
      )}
      <button type="button" aria-expanded={view === "branches"} onClick={() => toggle("branches")} className={clsx(button, view === "branches" ? pressed : plain)}>
        ที่อยู่ตามสาขา ({partner.branches.length})
      </button>
      <span className="ml-auto flex gap-1">
        <button type="button" disabled={busy} onClick={toggleActive} className="rounded-lg px-2.5 py-1.5 text-sm text-gray-600 hover:bg-gray-100 disabled:opacity-50">
          {partner.isActive ? "ปิดใช้งาน" : "เปิดใช้งาน"}
        </button>
        <button type="button" disabled={busy} onClick={remove} className="rounded-lg px-2.5 py-1.5 text-sm text-rose-700 hover:bg-rose-50 disabled:opacity-50">ลบ</button>
      </span>
      {error && <p role="alert" className="w-full text-sm text-rose-700">{error}</p>}
    </div>
  );
}

function PartnerEditForm({
  partner,
  onSaved,
  onCancel,
}: {
  partner: PartnerListItem;
  onSaved: (changes: Partial<PartnerListItem>) => void;
  onCancel: () => void;
}) {
  const { refresh } = useServerRefresh();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: partner.name,
    type: partner.type,
    phone: partner.phone ?? "",
    taxId: partner.taxId ?? "",
    branchTag: partner.branchTag ?? "",
    address: partner.address ?? "",
    note: partner.note ?? "",
  });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await fetch(`/api/accounting/partners/${partner.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(form),
    });
    setBusy(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? "บันทึกไม่สำเร็จ");
      return;
    }
    // แสดงค่าที่กรอกทันที (ช่องว่างเก็บเป็น null เหมือนที่ API ทำ) — เซิร์ฟเวอร์จะ sync ค่าจริงตามมา
    onSaved({
      name: form.name.trim(),
      type: form.type,
      phone: form.phone.trim() || null,
      taxId: form.taxId.trim() || null,
      branchTag: form.branchTag.trim() || null,
      address: form.address.trim() || null,
      note: form.note.trim() || null,
    });
    refresh();
  }

  const field = "mt-1 w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-900";
  const label = "text-xs text-gray-500";

  return (
    <form onSubmit={save}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className={`${label} lg:col-span-2`}>
          ชื่อ
          <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={field} />
        </label>
        <label className={label}>
          ประเภท
          <select
            value={form.type}
            onChange={(e) => setForm({ ...form, type: e.target.value as PartnerListItem["type"] })}
            className={field}
          >
            <option value="CREDITOR">เจ้าหนี้ / ซัพพลายเออร์</option>
            <option value="DEBTOR">ลูกหนี้</option>
          </select>
          <span className="mt-1 block text-[11px] font-medium text-brand-700">
            ผูกบัญชี {partnerAccountForType(form.type).code} {partnerAccountForType(form.type).nameTh}
          </span>
        </label>
        <label className={label}>
          เลขประจำตัวผู้เสียภาษี
          <input value={form.taxId} onChange={(e) => setForm({ ...form, taxId: e.target.value })} maxLength={13} className={field} />
        </label>
        <label className={label}>
          เบอร์โทร
          <input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={field} />
        </label>
        <label className={label}>
          สาขา / สำนักงานใหญ่
          <input
            value={form.branchTag}
            onChange={(e) => setForm({ ...form, branchTag: e.target.value })}
            placeholder="เช่น สำนักงานใหญ่ หรือ 00001"
            className={field}
          />
        </label>
        <label className={`${label} lg:col-span-2`}>
          ที่อยู่
          <input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className={field} />
        </label>
        <label className={`${label} lg:col-span-4`}>
          หมายเหตุ
          <input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} className={field} />
        </label>
      </div>

      {error && <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}

      <div className="mt-3 flex gap-2">
        <button type="submit" disabled={busy} className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50">
          {busy ? "กำลังบันทึก..." : "บันทึก"}
        </button>
        <button type="button" onClick={onCancel} className="rounded-lg border border-gray-200 px-4 py-2 text-sm text-gray-600 hover:bg-gray-50">
          ยกเลิก
        </button>
      </div>
    </form>
  );
}
