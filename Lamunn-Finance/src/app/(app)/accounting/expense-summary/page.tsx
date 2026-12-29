import Link from "next/link";
import clsx from "clsx";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { prisma } from "@lamunn/db-finance";
import PayableSteps from "@/components/accounting/payables/PayableSteps";
import { Hero, secondaryBtn, Zone } from "@/components/accounting/payables/ui";
import { fmtSatang, toSatang } from "@/lib/accounting/money";
import { summarizeExpenses, type CategoryTotal, type ExpenseEntry } from "@/lib/accounting/payables/categories";
import { getDuties } from "@/lib/accounting/payables/duties";
import { dayLabel, isIsoDate, monthLabel, shiftMonth, todayTH } from "@/lib/accounting/payables/logic";
import { loadCategories, payableCounts } from "@/lib/accounting/payables/service";
import { requireSectionPage } from "@/lib/permissions";

export const dynamic = "force-dynamic";

const percent = (part: number, whole: number) => (whole ? `${((part / whole) * 100).toFixed(1)}%` : "0%");

/** แท่งทุกหมวดใช้สเกลเดียวกัน (หมวดที่มากสุดของเดือน) จะได้เทียบข้ามกลุ่มได้ด้วยตา */
function CategoryLine({ category, max, whole }: { category: CategoryTotal; max: number; whole: number | null }) {
  return (
    <details className="group border-t border-gray-100 first:border-t-0">
      <summary className="cursor-pointer list-none py-3 [&::-webkit-details-marker]:hidden">
        <span className="flex items-baseline justify-between gap-4">
          <span className="flex min-w-0 items-center gap-1.5 text-gray-900"><ChevronDown size={16} aria-hidden className="shrink-0 -rotate-90 text-gray-500 transition-transform group-open:rotate-0" />{category.label}</span>
          <span className="shrink-0 text-right tabular-nums"><b className="font-semibold text-gray-900">{fmtSatang(category.satang)}</b>{whole !== null && <span className="ml-2 inline-block w-12 text-sm text-gray-600">{percent(category.satang, whole)}</span>}</span>
        </span>
        <span className="mt-1.5 block pl-[22px]" aria-hidden><span className="block h-2 rounded-r bg-brand-600" style={{ width: `${Math.max((category.satang / max) * 100, 0.5)}%` }} /></span>
      </summary>
      <ul className="mb-3 ml-[22px] divide-y divide-gray-200 rounded-lg bg-gray-50 px-3 text-sm">
        {category.entries.map((e) => (
          <li key={e.id} className="flex items-baseline justify-between gap-4 py-2">
            <span className="min-w-0"><span className="text-gray-900">{e.description}</span><span className="block text-gray-600">{e.payeeName}{e.isAdvance && " (กรรมการสำรองจ่าย)"} · รอบวัน{dayLabel(e.date)}{!e.confirmed && " · รอเห็นใน statement"}</span></span>
            <span className="shrink-0 tabular-nums text-gray-900">{fmtSatang(e.satang)}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

export default async function ExpenseSummaryPage({ searchParams }: { searchParams: { month?: string } }) {
  const staff = await requireSectionPage("ACCOUNTING");
  const thisMonth = todayTH().slice(0, 7);
  const month = isIsoDate(`${searchParams.month}-01`) ? searchParams.month! : thisMonth;
  const from = `${month}-01`;
  const until = `${shiftMonth(month, 1)}-01`;
  const inMonth = { round: { plannedDate: { gte: new Date(`${from}T00:00:00Z`), lt: new Date(`${until}T00:00:00Z`) } } };

  const [paid, missing, counts, duties, categories] = await Promise.all([
    prisma.accPayable.findMany({
      where: {
        OR: [
          { status: { in: ["SENT", "PAID"] }, ...inMonth },
          // ปิดด้วยปุ่ม "จ่ายแล้ว" ไม่มีรอบโอน ใช้วันที่กดแทน (เวลาไทย)
          { status: "PAID", roundId: null, approvedAt: { gte: new Date(`${from}T00:00:00+07:00`), lt: new Date(`${until}T00:00:00+07:00`) } },
        ],
      },
      include: { items: { orderBy: { seq: "asc" } }, round: { select: { plannedDate: true } } },
    }),
    prisma.accPayable.count({ where: { status: "UNMATCHED", ...inMonth } }),
    payableCounts(),
    getDuties(staff),
    loadCategories(),
  ]);

  // ใช้ยอดเต็มตามบิล: ภาษีที่หักไว้ก็เป็นค่าใช้จ่ายของบริษัท แค่นำส่งสรรพากรแทนที่จะโอนให้คู่ค้า
  const entries: ExpenseEntry[] = paid.flatMap((p) => {
    const shared = { payeeName: p.payeeName, date: p.round ? p.round.plannedDate.toISOString().slice(0, 10) : todayTH(p.approvedAt!), confirmed: p.status === "PAID", isAdvance: p.isAdvance };
    return p.items.length
      ? p.items.map((i) => ({ ...shared, id: i.id, category: i.category, satang: toSatang(i.amount), description: i.description }))
      : [{ ...shared, id: p.id, category: p.category, satang: toSatang(p.amount), description: p.purpose }];
  });
  const { expenseSatang, unconfirmedSatang, groups, separate, uncategorized } = summarizeExpenses(entries, categories);
  const max = Math.max(1, ...groups.flatMap((g) => g.categories.map((c) => c.satang)));
  const separateMax = Math.max(1, ...(separate?.categories.map((c) => c.satang) ?? []));

  return (
    <div>
      <PayableSteps page="summary" counts={counts} duties={duties} canEdit />
      <div className="mb-4 flex items-center justify-between gap-2">
        <Link href={`?month=${shiftMonth(month, -1)}`} className={secondaryBtn}><ChevronLeft size={16} />เดือนก่อน</Link>
        <p className="text-lg font-bold text-gray-900">{monthLabel(month)}</p>
        <Link href={`?month=${shiftMonth(month, 1)}`} aria-disabled={month >= thisMonth} className={clsx(secondaryBtn, month >= thisMonth && "invisible")}>เดือนถัดไป<ChevronRight size={16} /></Link>
      </div>
      <Hero
        eyebrow={`ค่าใช้จ่ายเดือน ${monthLabel(month)}`}
        title={`${fmtSatang(expenseSatang)} บาท`}
        notes={[
          "นับจากบิลที่ตั้งโอนหรือจ่ายแล้ว ตามวันของรอบโอนหรือวันที่กดจ่ายแล้ว",
          unconfirmedSatang > 0 && `${fmtSatang(unconfirmedSatang)} บาท ยังรอเห็นใน statement`,
          missing > 0 && `ไม่พบยอดโอน ${missing} รายการ ยังไม่นับรวม`,
          separate && `แยกต่างหากอีก ${fmtSatang(separate.satang)} บาท ไม่รวมในยอดนี้`,
        ]}
      >
        <dl className="divide-y divide-white/15">
          {groups.map((g) => (
            <div key={g.key} className="flex items-baseline justify-between gap-4 py-1.5 text-sm">
              <dt>{g.label}</dt>
              <dd className="shrink-0 font-semibold tabular-nums">{fmtSatang(g.satang)}<span className="ml-2 inline-block w-12 text-right font-normal text-brand-100">{percent(g.satang, expenseSatang)}</span></dd>
            </div>
          ))}
        </dl>
      </Hero>

      <div className="space-y-4">
        {entries.length === 0 && <p className="rounded-2xl border border-dashed border-gray-300 px-4 py-10 text-center text-sm text-gray-600">เดือนนี้ยังไม่มีบิลที่ตั้งโอนแล้ว</p>}
        {uncategorized.length > 0 && <p className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-950">มี {uncategorized.length} รายการ รวม {fmtSatang(uncategorized.reduce((s, e) => s + e.satang, 0))} บาท ยังไม่มีหมวด จึงไม่อยู่ในยอดนี้ เลือกหมวดได้ที่ รายการต้องชำระ → ประวัติ</p>}
        {groups.filter((g) => g.categories.length > 0).map((g) => (
          <Zone key={g.key} title={g.label} aside={<p className="text-lg font-bold tabular-nums text-gray-900">{fmtSatang(g.satang)} <span className="text-sm font-medium text-gray-600">บาท</span></p>}>
            <div className="-my-3">{g.categories.map((c) => <CategoryLine key={c.key} category={c} max={max} whole={expenseSatang} />)}</div>
          </Zone>
        ))}
        {separate && (
          <Zone title={separate.label} detail="ไม่บวกรวมในค่าใช้จ่ายของเดือน" aside={<p className="text-lg font-bold tabular-nums text-gray-900">{fmtSatang(separate.satang)} <span className="text-sm font-medium text-gray-600">บาท</span></p>}>
            <div className="-my-3">{separate.categories.map((c) => <CategoryLine key={c.key} category={c} max={separateMax} whole={null} />)}</div>
          </Zone>
        )}
      </div>
    </div>
  );
}
