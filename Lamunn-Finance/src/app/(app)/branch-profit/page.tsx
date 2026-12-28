import { Suspense } from "react";
import { prisma } from "@lamunn/db-finance";
import { requireSectionPage } from "@/lib/permissions";
import MonthFilterBar from "@/components/MonthFilterBar";
import BranchOverheadManager from "@/components/BranchOverheadManager";
import BranchProfitAssumptionsEditor, { type AssumptionField } from "@/components/BranchProfitAssumptionsEditor";
import { formatBaht, formatPercent, thaiMonthLabel } from "@/lib/format";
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
      <h1 className="mb-1 text-xl font-bold text-gray-800">กำไร/ขาดทุนรายสาขา</h1>
      <p className="mb-5 text-sm text-gray-500">คำนวณอัตโนมัติย้อนหลังจากยอดขายรายวัน — กรอกเพิ่มแค่ค่า Operate ส่วนกลางของแต่ละเดือน</p>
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
      <div className="rounded-xl border border-gray-200 bg-white p-4">
        <p className="mb-2 text-xs font-medium text-gray-500">สมมติฐานที่ใช้คำนวณ (กดเพื่อแก้ — มีผลกับทุกเดือนย้อนหลัง)</p>
        <BranchProfitAssumptionsEditor fields={fields} />
        <p className="mt-2 text-[11px] text-gray-400">
          ค่าเช่าคิดแบบเดียวกับหน้า &quot;ค่าเช่า&quot; (หน้าร้าน×GP + Grab/Lineman×GP Delivery เทียบ Minimum) — ค่าเช่าคงที่/Minimum ค่าพนักงาน และค่าเน็ต+โทร คิดตามสัดส่วนวันที่มียอดขายจริง · VAT {formatPercent(a.vatRate)} ถอดจากยอดรวม VAT (×{Math.round(a.vatRate * 100)}/{100 + Math.round(a.vatRate * 100)}) — VAT ขายหักออก, VAT ค่าเช่า+GP ได้คืน
        </p>
      </div>

      <MonthSummary m={current} isCurrentMonth={isCurrentMonth} />

      <BranchOverheadManager key={`${year}-${month}`} year={year} month={month} items={overheadItems} branchCount={current.rows.length} />

      <MonthTable m={current} />

      <YearTable months={data.months} year={year} />
    </div>
  );
}

function MonthSummary({ m, isCurrentMonth }: { m: BranchProfitMonth; isCurrentMonth: boolean }) {
  const totalSales = m.rows.reduce((s, r) => s + r.totalSales, 0);
  const totalProfit = m.rows.reduce((s, r) => s + r.profit, 0);
  const profitable = m.rows.filter((r) => r.profit >= 0).length;
  return (
    <div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-gray-200 bg-white p-4">
          <p className="text-xs text-gray-500">ยอดขายรวมทุกสาขา</p>
          <p className="mt-1 text-xl font-bold text-gray-800">{baht0(totalSales)}</p>
        </div>
        <div className={`rounded-xl border p-4 ${totalProfit >= 0 ? "border-emerald-200 bg-emerald-50" : "border-rose-200 bg-rose-50"}`}>
          <p className="text-xs text-gray-500">กำไรสุทธิรวม</p>
          <p className="mt-1 text-xl font-bold">
            <ProfitText value={totalProfit} />
          </p>
          <p className="text-[11px] text-gray-500">{totalSales > 0 ? formatPercent(totalProfit / totalSales) : "-"} ของยอดขาย</p>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-white p-4">
          <p className="text-xs text-gray-500">สาขาที่กำไร</p>
          <p className="mt-1 text-xl font-bold text-emerald-600">{profitable} สาขา</p>
        </div>
        <div className="rounded-xl border border-rose-200 bg-white p-4">
          <p className="text-xs text-gray-500">สาขาที่ขาดทุน</p>
          <p className="mt-1 text-xl font-bold text-rose-600">{m.rows.length - profitable} สาขา</p>
        </div>
      </div>
      {isCurrentMonth && (
        <p className="mt-2 text-xs text-amber-600">
          * เดือนนี้ยังไม่จบ — ค่าเช่า/ค่าพนักงาน/ค่าเน็ตคิดตามวันที่มียอดถึงตอนนี้ แต่ค่า Operate ส่วนกลางคิดเต็มเดือนแล้ว กำไรจึงดูต่ำกว่าจริงจนกว่าจะปิดเดือน
        </p>
      )}
    </div>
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
            <th className="px-3 py-2">ยอดขาย</th>
            {COLS.map((c) => (
              <th key={c.key} className="px-3 py-2">
                <span className={c.sign === "+" ? "text-emerald-600" : "text-gray-400"}>{c.sign}</span> {c.label}
              </th>
            ))}
            <th className="px-3 py-2">กำไร/ขาดทุน</th>
            <th className="px-3 py-2">%</th>
          </tr>
        </thead>
        <tbody>
          {m.rows.map((r) => (
            <tr key={r.branchId} className="border-t border-gray-100 text-right">
              <td className="sticky left-0 bg-white px-3 py-2 text-left">
                <span className="font-medium text-gray-800">{r.branchName}</span>
                {!r.isActive && <span className="ml-1 text-[11px] text-gray-400">(ปิดแล้ว)</span>}
                <span className="block text-[11px] text-gray-400">
                  {r.daysWithSales} วันที่มียอด · {Math.round(r.sets).toLocaleString("th-TH")} ชุด
                  {!r.hasRentConfig && " · ยังไม่ตั้งค่าเช่า"}
                </span>
              </td>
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
              <td className="px-3 py-2 font-bold">
                <ProfitText value={r.profit} />
              </td>
              <td className="px-3 py-2 text-xs text-gray-500">{formatPercent(r.margin)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot className="border-t-2 border-gray-200 bg-gray-50 text-right font-semibold">
          <tr>
            <td className="sticky left-0 bg-gray-50 px-3 py-2 text-left">รวม {m.rows.length} สาขา</td>
            <td className="px-3 py-2">{baht0(totalSales)}</td>
            {COLS.map((c) => (
              <td key={c.key} className="px-3 py-2">
                {baht0(sum(c.key))}
              </td>
            ))}
            <td className="px-3 py-2">
              <ProfitText value={totalProfit} />
            </td>
            <td className="px-3 py-2 text-xs text-gray-500">{totalSales > 0 ? formatPercent(totalProfit / totalSales) : "-"}</td>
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
      <h2 className="mb-2 font-semibold text-gray-800">สรุปกำไร/ขาดทุนรายสาขา ปี {year + 543}</h2>
      <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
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
                      {v === undefined ? <span className="text-gray-300">-</span> : <ProfitText value={v} />}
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
