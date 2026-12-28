import { Suspense } from "react";
import { prisma } from "@lamunn/db-finance";
import { requireSectionPage } from "@/lib/permissions";
import MonthFilterBar from "@/components/MonthFilterBar";
import BranchOverheadManager from "@/components/BranchOverheadManager";
import BranchProfitAssumptionsEditor, { type AssumptionField } from "@/components/BranchProfitAssumptionsEditor";
import { formatBaht, formatPercent, thaiMonthLabel } from "@/lib/format";
import { ChevronDown, Store, TrendingDown, TrendingUp, Wallet, Factory } from "lucide-react";
import { BRANCH_PROFIT_SETTING_KEYS } from "@/lib/branchProfitCalc";
import { loadBranchProfitYear, type BranchProfitMonth, type BranchProfitRow } from "@/lib/branchProfitData";

export const dynamic = "force-dynamic";

const SHORT_MONTHS = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];

const baht0 = (n: number) => formatBaht(Math.round(n));

function ProfitText({ value, className = "" }: { value: number; className?: string }) {
  return <span className={`${value >= 0 ? "text-emerald-600" : "text-rose-600"} ${className}`}>{baht0(value)}</span>;
}

export default async function BranchProfitPage({ searchParams }: { searchParams: { year?: string; month?: string } }) {
  await requireSectionPage("BRANCH_PROFIT");
  const now = new Date();
  const year = Number(searchParams.year) || now.getUTCFullYear();
  const month = Math.min(12, Math.max(1, Number(searchParams.month) || now.getUTCMonth() + 1));

  return (
    <div>
      <h1 className="mb-4 text-2xl font-bold text-gray-800">กำไร/ขาดทุนรายสาขา</h1>
      <MonthFilterBar basePath="/branch-profit" year={year} month={month} />
      <Suspense fallback={<div className="mt-3 h-64 animate-pulse rounded-xl border border-gray-200 bg-white" />}>
        <BranchProfitData year={year} month={month} now={now} />
      </Suspense>
    </div>
  );
}

async function BranchProfitData({ year, month, now }: { year: number; month: number; now: Date }) {
  const nowYear = now.getUTCFullYear();
  const nowMonth = now.getUTCMonth() + 1;
  // ตารางสรุปทั้งปีแสดงถึงเดือนปัจจุบัน (ปีก่อน ๆ ครบ 12 เดือน) — และต้องครอบเดือนที่เลือกเสมอ
  const lastMonth = Math.max(month, year < nowYear ? 12 : year === nowYear ? nowMonth : month);

  const [data, overheadItems] = await Promise.all([
    loadBranchProfitYear(year, lastMonth),
    prisma.branchOverheadItem.findMany({ where: { year, month }, orderBy: { createdAt: "asc" }, select: { id: true, name: true, amount: true, note: true } }),
  ]);
  const current = data.months[month - 1];
  const a = data.assumptions;
  const isCurrentMonth = year === nowYear && month === nowMonth;

  const fields: AssumptionField[] = [
    { settingKey: BRANCH_PROFIT_SETTING_KEYS.grabGp, label: "GP Grab", value: a.grabGp, kind: "percent" },
    { settingKey: BRANCH_PROFIT_SETTING_KEYS.linemanGp, label: "GP Lineman", value: a.linemanGp, kind: "percent" },
    { settingKey: BRANCH_PROFIT_SETTING_KEYS.shopeeGp, label: "GP Shopee", value: a.shopeeGp, kind: "percent" },
    { settingKey: BRANCH_PROFIT_SETTING_KEYS.setPrice, label: "ราคาต่อชุด", value: a.setPrice, kind: "baht" },
    { settingKey: BRANCH_PROFIT_SETTING_KEYS.setCost, label: "ต้นทุนวัตถุดิบ/ชุด", value: a.setCost, kind: "baht" },
    { settingKey: BRANCH_PROFIT_SETTING_KEYS.staffCostMonthly, label: "ค่าพนักงาน/สาขา/เดือน", value: a.staffCostMonthly, kind: "baht" },
    { settingKey: BRANCH_PROFIT_SETTING_KEYS.internetCostMonthly, label: "ค่าเน็ต+โทร/สาขา/เดือน", value: a.internetCostMonthly, kind: "baht" },
  ];

  return (
    <div className="space-y-5">
      <MonthSummary m={current} isCurrentMonth={isCurrentMonth} />

      <ProfitBars m={current} />

      {current.centralKitchen && <CentralKitchenBox r={current.centralKitchen} />}

      <CostBreakdown m={current} />

      <Collapsible
        title="ค่า Operate ส่วนกลาง"
        badge={`${baht0(current.overheadTotal)} บาท · เฉลี่ย ${baht0(current.overheadShare)}/สาขา`}
        tone={current.overheadTotal > 0 ? "fuchsia" : "amber"}
        defaultOpen={current.overheadTotal === 0}
      >
        <BranchOverheadManager key={`${year}-${month}`} year={year} month={month} items={overheadItems} auto={current.overheadAuto} branchCount={current.rows.length} />
      </Collapsible>

      <Collapsible title="รายละเอียดค่าใช้จ่ายรายสาขา" badge={`${current.rows.length} สาขา`} tone="slate">
        <MonthTable m={current} />
      </Collapsible>

      <YearTable months={data.months} year={year} />

      <Collapsible title="สมมติฐานการคำนวณ" badge="กดแก้ได้ มีผลย้อนหลังทุกเดือน" tone="slate">
        <BranchProfitAssumptionsEditor fields={fields} />
        <ul className="mt-3 space-y-1 text-xs text-gray-500">
          <li>• ค่าเช่า = หน้าร้าน×GP + Grab/Lineman×GP Delivery เทียบ Minimum (สูตรเดียวกับหน้าค่าเช่า)</li>
          <li>• ค่าเช่าคงที่/Minimum ค่าพนักงาน ค่าเน็ต+โทร คิดตามวันที่มียอดขายจริง</li>
          <li>• ค่า Operate ส่วนกลาง แบ่งเท่ากันทุกวัน แล้วแต่ละวันหารตามจำนวนสาขาที่เปิดวันนั้น</li>
          <li>• VAT {formatPercent(a.vatRate)} ถอดจากยอดรวม VAT — VAT ขายหักออก, VAT ค่าเช่า+GP ได้คืน</li>
        </ul>
      </Collapsible>
    </div>
  );
}

const TONES = {
  slate: "bg-slate-100 text-slate-600",
  fuchsia: "bg-fuchsia-100 text-fuchsia-700",
  amber: "bg-amber-100 text-amber-700",
} as const;

/** กล่องพับได้ — ส่วนที่ไม่ต้องดูทุกครั้ง (ตารางตัวเลขละเอียด / ตั้งค่า) พับไว้ ให้หน้าแรกเห็นแค่ภาพรวมที่อ่านง่าย */
function Collapsible({
  title,
  badge,
  tone,
  defaultOpen = false,
  children,
}: {
  title: string;
  badge?: string;
  tone: keyof typeof TONES;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  return (
    <details open={defaultOpen} className="group rounded-2xl border border-gray-200 bg-white shadow-sm">
      <summary className="flex cursor-pointer list-none items-center gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden">
        <span className="font-semibold text-gray-800">{title}</span>
        {badge && <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${TONES[tone]}`}>{badge}</span>}
        <ChevronDown className="ml-auto h-5 w-5 text-gray-400 transition-transform group-open:rotate-180" />
      </summary>
      <div className="border-t border-gray-100 p-4">{children}</div>
    </details>
  );
}

function MonthSummary({ m, isCurrentMonth }: { m: BranchProfitMonth; isCurrentMonth: boolean }) {
  const totalSales = m.rows.reduce((s, r) => s + r.totalSales, 0);
  const totalProfit = m.rows.reduce((s, r) => s + r.profit, 0);
  const profitable = m.rows.filter((r) => r.profit >= 0).length;
  const losing = m.rows.length - profitable;
  const positive = totalProfit >= 0;

  const Card = ({ icon: Icon, label, value, sub, className }: { icon: typeof Wallet; label: string; value: string; sub?: string; className: string }) => (
    <div className={`relative overflow-hidden rounded-2xl p-5 text-white shadow-md ${className}`}>
      <Icon className="absolute -right-3 -top-3 h-20 w-20 opacity-20" />
      <p className="text-sm font-medium opacity-90">{label}</p>
      <p className="mt-1 text-3xl font-bold tracking-tight">{value}</p>
      {sub && <p className="mt-1 text-xs opacity-90">{sub}</p>}
    </div>
  );

  return (
    <div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card icon={Wallet} label="ยอดขายรวม" value={baht0(totalSales)} sub={`${m.rows.length} สาขาที่เปิดขาย`} className="bg-gradient-to-br from-sky-500 to-indigo-600" />
        <Card
          icon={positive ? TrendingUp : TrendingDown}
          label="กำไรสุทธิรวม"
          value={baht0(totalProfit)}
          sub={totalSales > 0 ? `${formatPercent(totalProfit / totalSales)} ของยอดขาย` : undefined}
          className={positive ? "bg-gradient-to-br from-emerald-500 to-teal-600" : "bg-gradient-to-br from-rose-500 to-red-600"}
        />
        <Card icon={Store} label="สาขากำไร" value={`${profitable}`} sub="สาขา" className="bg-gradient-to-br from-emerald-400 to-green-500" />
        <Card icon={Store} label="สาขาขาดทุน" value={`${losing}`} sub="สาขา" className={losing > 0 ? "bg-gradient-to-br from-rose-400 to-pink-500" : "bg-gradient-to-br from-gray-300 to-gray-400"} />
      </div>
      {isCurrentMonth && (
        <p className="mt-2 inline-block rounded-full bg-amber-50 px-3 py-1 text-xs text-amber-700">เดือนนี้ยังไม่จบ — ตัวเลขคิดถึงวันล่าสุดที่มียอด</p>
      )}
    </div>
  );
}

const COST_PARTS: { key: "rent" | "deliveryGp" | "materialCost" | "staffCost" | "internetCost" | "overhead"; label: string; color: string }[] = [
  { key: "materialCost", label: "วัตถุดิบ", color: "bg-amber-400" },
  { key: "rent", label: "ค่าเช่า", color: "bg-orange-500" },
  { key: "deliveryGp", label: "GP Delivery", color: "bg-sky-400" },
  { key: "staffCost", label: "พนักงาน", color: "bg-violet-400" },
  { key: "overhead", label: "Operate กลาง", color: "bg-fuchsia-400" },
  { key: "internetCost", label: "เน็ต+โทร", color: "bg-slate-400" },
];

/** "ยอดขาย 100 บาท ไปไหนบ้าง" — แท่งเดียวแบ่งสีตามหมวดค่าใช้จ่าย ส่วนที่เหลือคือกำไร เข้าใจได้ในแวบเดียว */
function CostBreakdown({ m }: { m: BranchProfitMonth }) {
  const sales = m.rows.reduce((s, r) => s + r.totalSales, 0);
  if (sales <= 0) return null;
  const sum = (k: keyof BranchProfitRow) => m.rows.reduce((s, r) => s + (r[k] as number), 0);
  const vatNet = sum("outputVat") - sum("inputVat");
  const profit = sum("profit");
  const parts = [
    ...COST_PARTS.map((p) => ({ label: p.label, color: p.color, value: sum(p.key) })),
    { label: "VAT สุทธิ", color: "bg-gray-400", value: vatNet },
    { label: "กำไร", color: "bg-emerald-500", value: Math.max(0, profit) },
  ].filter((p) => p.value > 0);

  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
      <p className="mb-3 font-semibold text-gray-800">ยอดขาย 100 บาท ไปไหนบ้าง</p>
      <div className="flex h-8 w-full overflow-hidden rounded-full">
        {parts.map((p) => (
          <div key={p.label} className={`${p.color} h-full`} style={{ width: `${(p.value / sales) * 100}%` }} title={`${p.label} ${baht0(p.value)}`} />
        ))}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4 lg:grid-cols-8">
        {parts.map((p) => (
          <div key={p.label} className="flex items-start gap-2">
            <span className={`mt-1 h-3 w-3 shrink-0 rounded-full ${p.color}`} />
            <div>
              <p className="text-xs text-gray-500">{p.label}</p>
              <p className={`text-sm font-bold ${p.label === "กำไร" ? "text-emerald-600" : "text-gray-800"}`}>{((p.value / sales) * 100).toFixed(1)}</p>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** ครัวกลาง (Factory) แยกกรอบไว้ — ไม่นับเป็นสาขากำไร/ขาดทุน ไม่อยู่ในยอดรวม และไม่รับค่า Operate ส่วนกลาง
 * แสดงตัวเลขด้วยสูตรเดียวกับสาขาเพื่อให้ยังเห็นยอดขายและต้นทุนของครัวกลางเอง */
function CentralKitchenBox({ r }: { r: BranchProfitRow }) {
  const items = COLS.filter((c) => c.key !== "overhead").map((c) => (c.key === "staffCost" ? { ...c, label: "พนักงานผลิต + Office" } : c));
  return (
    <section className="rounded-2xl border border-indigo-100 bg-gradient-to-b from-indigo-50 to-white p-5 shadow-sm">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-100 text-indigo-600">
          <Factory className="h-5 w-5" />
        </span>
        <div>
          <h2 className="font-semibold text-gray-900">ครัวกลาง — {r.branchName}</h2>
          <p className="text-xs text-gray-500">ไม่นับเป็นสาขากำไร/ขาดทุน ไม่รวมในยอดสรุป — ค่าคนใช้เงินเดือนพนักงานผลิต + Office ไม่มีค่าพนักงานสาขา/ค่าขนส่ง</p>
        </div>
        <span className="ml-auto rounded-full bg-indigo-100 px-3 py-1 text-xs font-semibold text-indigo-700">{r.daysWithSales} วันที่มียอด</span>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <div className="rounded-xl bg-white p-3 shadow-sm">
          <p className="text-xs text-gray-500">ยอดขาย</p>
          <p className="text-lg font-bold text-gray-900">{baht0(r.totalSales)}</p>
        </div>
        {items.map((c) => (
          <div key={c.key} className="rounded-xl bg-white p-3 shadow-sm">
            <p className="text-xs text-gray-500">{c.label}</p>
            <p className={`text-lg font-bold ${c.sign === "+" ? "text-emerald-600" : "text-gray-700"}`}>
              {c.sign}
              {baht0(r[c.key] as number)}
            </p>
          </div>
        ))}
        <div className="rounded-xl bg-white p-3 shadow-sm">
          <p className="text-xs text-gray-500">คงเหลือ</p>
          <p className="text-lg font-bold text-indigo-700">{baht0(r.profit)}</p>
        </div>
      </div>
    </section>
  );
}

const COLS: { key: keyof BranchProfitRow; label: string; sign: "+" | "-" }[] = [
  { key: "rent", label: "ค่าเช่า", sign: "-" },
  { key: "deliveryGp", label: "GP Delivery", sign: "-" },
  { key: "materialCost", label: "วัตถุดิบ", sign: "-" },
  { key: "staffCost", label: "พนักงาน", sign: "-" },
  { key: "internetCost", label: "เน็ต+โทร", sign: "-" },
  { key: "overhead", label: "Operate กลาง", sign: "-" },
  { key: "outputVat", label: "VAT ขาย", sign: "-" },
  { key: "inputVat", label: "VAT คืน", sign: "+" },
];

/** กราฟแท่งกำไร/ขาดทุนรายสาขา — แยกสองฝั่งให้เห็นทันทีว่าสาขาไหนขาดทุน (แดง) สาขาไหนกำไร (เขียว)
 * ความยาวแท่งเทียบกับสาขาที่ตัวเลขสุดขั้วที่สุด ไม่ต้องไล่อ่านตัวเลขในตารางใหญ่ */
function ProfitBars({ m }: { m: BranchProfitMonth }) {
  if (m.rows.length === 0) return null;
  const losses = m.rows.filter((r) => r.profit < 0).sort((a, b) => a.profit - b.profit);
  const gains = m.rows.filter((r) => r.profit >= 0).sort((a, b) => b.profit - a.profit);
  const maxAbs = Math.max(1, ...m.rows.map((r) => Math.abs(r.profit)));

  const Row = ({ r }: { r: BranchProfitRow }) => {
    const loss = r.profit < 0;
    const width = `${Math.max(2, (Math.abs(r.profit) / maxAbs) * 100)}%`;
    return (
      <div className="flex items-center gap-3 py-1">
        <div className="w-44 shrink-0 truncate text-sm text-gray-700" title={r.branchName}>
          {r.branchName}
          {r.daysWithSales < new Date(Date.UTC(m.year, m.month, 0)).getUTCDate() && (
            <span className="ml-1 text-[10px] text-gray-400">({r.daysWithSales} วัน)</span>
          )}
        </div>
        <div className="h-3 flex-1 rounded-full bg-white/80 ring-1 ring-gray-100">
          <div className={`h-3 rounded-full ${loss ? "bg-gradient-to-r from-rose-300 to-rose-500" : "bg-gradient-to-r from-emerald-300 to-emerald-500"}`} style={{ width }} />
        </div>
        <div className={`w-28 shrink-0 text-right text-sm font-bold ${loss ? "text-rose-600" : "text-emerald-600"}`}>{baht0(r.profit)}</div>
        <div className="w-14 shrink-0 text-right text-xs text-gray-500">{formatPercent(r.margin)}</div>
      </div>
    );
  };

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="rounded-2xl border border-rose-100 bg-gradient-to-b from-rose-50 to-white p-5 shadow-sm">
        <h2 className="mb-2 flex items-center gap-2 font-semibold text-rose-700">
          <span className="rounded-full bg-rose-100 px-2.5 py-0.5 text-sm">ขาดทุน {losses.length} สาขา</span>
          {losses.length > 0 && <span className="text-sm font-normal text-rose-600">รวม {baht0(losses.reduce((s, r) => s + r.profit, 0))}</span>}
        </h2>
        {losses.length === 0 ? <p className="py-4 text-center text-sm text-gray-400">ไม่มีสาขาขาดทุนเดือนนี้ 🎉</p> : losses.map((r) => <Row key={r.branchId} r={r} />)}
      </div>
      <div className="rounded-2xl border border-emerald-100 bg-gradient-to-b from-emerald-50 to-white p-5 shadow-sm">
        <h2 className="mb-2 flex items-center gap-2 font-semibold text-emerald-700">
          <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-sm">กำไร {gains.length} สาขา</span>
          {gains.length > 0 && <span className="text-sm font-normal text-emerald-600">รวม {baht0(gains.reduce((s, r) => s + r.profit, 0))}</span>}
        </h2>
        {gains.length === 0 ? <p className="py-4 text-center text-sm text-gray-400">ไม่มีสาขากำไรเดือนนี้</p> : gains.map((r) => <Row key={r.branchId} r={r} />)}
      </div>
    </div>
  );
}

function MonthTable({ m }: { m: BranchProfitMonth }) {
  if (m.rows.length === 0) {
    return <p className="rounded-xl border border-gray-200 bg-white p-6 text-center text-sm text-gray-400">ไม่มีสาขาที่มียอดขายในเดือนนี้</p>;
  }
  const sum = (k: keyof BranchProfitRow) => m.rows.reduce((s, r) => s + (r[k] as number), 0);
  const totalSales = sum("totalSales");
  const totalProfit = sum("profit");
  return (
    <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
      <table className="w-full min-w-[1200px] text-sm">
        <thead className="bg-gray-50 text-right text-xs text-gray-500">
          <tr>
            <th className="sticky left-0 bg-gray-50 px-3 py-2 text-left">สาขา — {thaiMonthLabel(m.year, m.month - 1)}</th>
            <th className="px-3 py-2">กำไร/ขาดทุน</th>
            <th className="px-3 py-2">%</th>
            <th className="px-3 py-2">ยอดขาย</th>
            {COLS.map((c) => (
              <th key={c.key} className="px-3 py-2">
                <span className={c.sign === "+" ? "text-emerald-600" : "text-gray-400"}>{c.sign}</span> {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {m.rows.map((r) => (
            <tr key={r.branchId} className={`border-t border-gray-100 text-right ${r.profit < 0 ? "bg-rose-50" : ""}`}>
              <td className={`sticky left-0 px-3 py-2 text-left ${r.profit < 0 ? "border-l-4 border-l-rose-400 bg-rose-50" : "border-l-4 border-l-emerald-400 bg-white"}`}>
                <span className="font-medium text-gray-800">{r.branchName}</span>
                {!r.isActive && <span className="ml-1 text-[11px] text-gray-400">(ปิดแล้ว)</span>}
                <span className="block text-[11px] text-gray-400">
                  {r.daysWithSales} วันที่มียอด · {Math.round(r.sets).toLocaleString("th-TH")} ชุด
                  {!r.hasRentConfig && " · ยังไม่ตั้งค่าเช่า"}
                </span>
              </td>
              <td className="px-3 py-2 text-base font-bold">
                <ProfitText value={r.profit} />
              </td>
              <td className="px-3 py-2 text-xs text-gray-500">{formatPercent(r.margin)}</td>
              <td className="px-3 py-2 font-medium text-gray-800">{baht0(r.totalSales)}</td>
              {COLS.map((c) => (
                <td key={c.key} className={`px-3 py-2 ${c.sign === "+" ? "text-emerald-600" : "text-gray-600"}`}>
                  {baht0(r[c.key] as number)}
                  {c.key === "rent" && r.rentMinimumApplied && (
                    <span className="block text-[10px] font-medium text-amber-600" title="ยอดขายไม่ถึง Minimum — จ่ายเท่า Minimum">
                      ใช้ Minimum
                    </span>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        <tfoot className="border-t-2 border-gray-200 bg-gray-50 text-right font-semibold">
          <tr>
            <td className="sticky left-0 bg-gray-50 px-3 py-2 text-left">รวม {m.rows.length} สาขา</td>
            <td className="px-3 py-2">
              <ProfitText value={totalProfit} />
            </td>
            <td className="px-3 py-2 text-xs text-gray-500">{totalSales > 0 ? formatPercent(totalProfit / totalSales) : "-"}</td>
            <td className="px-3 py-2">{baht0(totalSales)}</td>
            {COLS.map((c) => (
              <td key={c.key} className="px-3 py-2">
                {baht0(sum(c.key))}
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function YearTable({ months, year }: { months: BranchProfitMonth[]; year: number }) {
  const branches = new Map<string, { name: string; byMonth: Map<number, number>; total: number }>();
  for (const m of months) {
    for (const r of m.rows) {
      const b = branches.get(r.branchId) ?? { name: r.branchName, byMonth: new Map<number, number>(), total: 0 };
      b.byMonth.set(m.month, r.profit);
      b.total += r.profit;
      branches.set(r.branchId, b);
    }
  }
  const rows = [...branches.entries()].sort((x, y) => y[1].total - x[1].total);
  if (rows.length === 0) return null;
  const monthTotals = months.map((m) => m.rows.reduce((s, r) => s + r.profit, 0));
  const grand = monthTotals.reduce((s, v) => s + v, 0);

  return (
    <div>
      <h2 className="mb-2 text-lg font-semibold text-gray-800">ภาพรวมทั้งปี {year + 543}</h2>
      <div className="overflow-x-auto rounded-2xl border border-gray-200 bg-white shadow-sm">
        <table className="w-full min-w-[1000px] text-xs">
          <thead className="bg-gray-50 text-right text-gray-500">
            <tr>
              <th className="sticky left-0 bg-gray-50 px-3 py-2 text-left">สาขา</th>
              {months.map((m) => (
                <th key={m.month} className="px-2 py-2">
                  {SHORT_MONTHS[m.month - 1]}
                </th>
              ))}
              <th className="px-3 py-2">รวมทั้งปี</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([id, b]) => (
              <tr key={id} className="border-t border-gray-100 text-right">
                <td className="sticky left-0 bg-white px-3 py-1.5 text-left font-medium text-gray-700">{b.name}</td>
                {months.map((m) => {
                  const v = b.byMonth.get(m.month);
                  return (
                    <td key={m.month} className="px-2 py-1.5">
                      {v === undefined ? (
                        <span className="text-gray-300">-</span>
                      ) : (
                        <span className={`inline-block min-w-[4.5rem] rounded px-1.5 py-0.5 font-medium ${v < 0 ? "bg-rose-100 text-rose-700" : "bg-emerald-50 text-emerald-700"}`}>{baht0(v)}</span>
                      )}
                    </td>
                  );
                })}
                <td className="px-3 py-1.5 font-bold">
                  <ProfitText value={b.total} />
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t-2 border-gray-200 bg-gray-50 text-right font-semibold">
            <tr>
              <td className="sticky left-0 bg-gray-50 px-3 py-2 text-left">รวมทุกสาขา</td>
              {monthTotals.map((v, i) => (
                <td key={i} className="px-2 py-2">
                  <ProfitText value={v} />
                </td>
              ))}
              <td className="px-3 py-2">
                <ProfitText value={grand} />
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="mt-1 text-[11px] text-gray-400">เดือนที่ยังไม่กรอกค่า Operate ส่วนกลาง กำไรยังไม่หักค่าส่วนกลาง</p>
    </div>
  );
}
