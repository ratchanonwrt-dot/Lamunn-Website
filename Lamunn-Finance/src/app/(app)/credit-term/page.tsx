import { Suspense } from "react";
import Link from "next/link";
import { prisma, computePeriodsForMonth, computeReceivable } from "@lamunn/db-finance";
import { requireSectionPage } from "@/lib/permissions";
import {
  collectOutstandingPeriods,
  deriveOutstandingByDueDate,
  derivePerBranchOutstanding,
  deriveOutstandingDetail,
  fetchCreditTermBranches,
  getUnresolvedShortfallsByBranch,
  pickUnresolvedShortfall,
} from "@/lib/creditTermCalc";
import { formatBaht, formatThaiDate } from "@/lib/format";
import GenerateCreditTermButton from "@/components/GenerateCreditTermButton";
import CreditTermStatusButton from "@/components/CreditTermStatusButton";
import CancelCreditTermButton from "@/components/CancelCreditTermButton";
import ExportPanel from "@/components/ExportPanel";
import AddManualCreditTermForm from "@/components/AddManualCreditTermForm";
import { AlarmClock, CalendarClock, HelpCircle, History, Layers, ListOrdered, Receipt, Settings, Wallet } from "lucide-react";
import { HeroStat, PageHeader, Panel, Pill, StatTile, tbodyRow, tfootRow, theadRow } from "@/components/ui/FinanceUI";

function toISODate(d: Date) {
  return d.toISOString().slice(0, 10);
}

function SectionSkeleton({ lines = 3 }: { lines?: number }) {
  return (
    <div className="mb-8 animate-pulse rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
      <div className="mb-3 h-4 w-48 rounded bg-gray-200" />
      {Array.from({ length: lines }).map((_, i) => (
        <div key={i} className="mt-2 h-8 rounded bg-gray-100" />
      ))}
    </div>
  );
}

// ส่วน "ยอดค้างรับรวม" + ตาราง 2 ตัว — พึ่ง collectOutstandingPeriods() ซึ่งเป็นจุดที่หนักที่สุดของหน้านี้
// แยกออกมาเป็น Suspense ของตัวเอง ไม่ให้บล็อกส่วนอื่นที่คำนวณเร็วกว่า (รอบเดือนนี้/ประวัติ) ต้องรอไปด้วย
async function OutstandingSummarySection() {
  const now = new Date();
  const outstandingPeriods = await collectOutstandingPeriods();
  const dueDateGroups = deriveOutstandingByDueDate(outstandingPeriods);
  const perBranchOutstanding = derivePerBranchOutstanding(outstandingPeriods);
  const outstandingDetail = deriveOutstandingDetail(outstandingPeriods);
  const outstanding = perBranchOutstanding.reduce((sum, b) => sum + b.totalOutstanding, 0);
  const overdueTotal = dueDateGroups.filter((g) => g.dueDate < now).reduce((a, g) => a + g.totalAmount, 0);

  return (
    <>
      {/* การ์ดสรุปขึ้นบนสุด (เดิม "เกินกำหนด/จำนวนรอบ" อยู่ใต้ตารางยาว ต้องเลื่อนลงไปหา) — ตัวเลขชุดเดิมทุกตัว */}
      <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <HeroStat
          className="sm:col-span-1"
          label="ยอดค้างรับรวมจากห้างตอนนี้"
          value={formatBaht(outstanding)}
          tone="amber"
          icon={Wallet}
          sub="ทุกสาขา ทุกรอบ — รวมรอบที่ยังไม่ปิด (คำนวณสด)"
        />
        <HeroStat label="เกินกำหนดแล้ว" value={formatBaht(overdueTotal)} tone={overdueTotal > 0 ? "rose" : "emerald"} icon={AlarmClock} sub={overdueTotal > 0 ? "ยังไม่ได้รับเงิน" : "ไม่มีรอบเกินกำหนด"} />
        <StatTile label="จำนวนรอบที่รอรับ" value={dueDateGroups.reduce((a, g) => a + g.count, 0)} tone="slate" icon={Layers} className="h-full" />
      </div>

      <Panel
        title="ยอดค้างห้างรายสาขา"
        subtitle="เรียงตามวันครบกำหนด — ไว้ไล่เช็คกับเงินเข้าบัญชีจริงทีละรอบ"
        icon={ListOrdered}
        tone="amber"
        className="mb-6"
        bodyClassName="overflow-x-auto"
      >
        <table className="w-full min-w-[500px] text-sm">
          <thead className={theadRow}>
            <tr>
              <th className="px-3 py-2">วันครบกำหนด</th>
              <th className="px-3 py-2">ห้าง / สาขา</th>
              <th className="px-3 py-2 text-right">ยอดค้างรอบนี้ (บาท)</th>
              <th className="px-3 py-2">การดำเนินการ</th>
            </tr>
          </thead>
          <tbody>
            {outstandingDetail.map((o, i) => (
              <tr key={`${o.branchId}-${o.dueDate.toISOString()}-${i}`} className={`${tbodyRow} ${o.dueDate < now ? "bg-rose-50/70" : ""}`}>
                <td className="px-3 py-2 text-gray-600">
                  {formatThaiDate(o.dueDate)} {o.dueDate < now && <Pill tone="rose">เกินกำหนด</Pill>}
                </td>
                <td className="px-3 py-2 font-medium text-gray-800">{o.branchName}</td>
                <td className="px-3 py-2 text-right font-semibold text-brand-700">{formatBaht(o.netAmount)}</td>
                <td className="px-3 py-2">
                  {o.existingId && o.status ? (
                    <CreditTermStatusButton
                      id={o.existingId}
                      status={o.status}
                      netAmount={o.netAmount}
                      receivedAmount={o.receivedAmount}
                      shortfallAmount={o.shortfallAmount}
                    />
                  ) : (
                    <GenerateCreditTermButton
                      branchId={o.branchId}
                      periodStart={toISODate(o.periodStart)}
                      periodEnd={toISODate(o.periodEnd)}
                      dueDate={toISODate(o.dueDate)}
                    />
                  )}
                </td>
              </tr>
            ))}
            {outstandingDetail.length === 0 && (
              <tr>
                <td className="px-3 py-6 text-center text-gray-400" colSpan={4}>
                  ไม่มียอดค้างกับห้างใดเลยตอนนี้
                </td>
              </tr>
            )}
          </tbody>
          {outstandingDetail.length > 0 && (
            <tfoot>
              <tr className={tfootRow}>
                <td className="px-3 py-2" colSpan={2}>
                  รวมทั้งหมด ({outstandingDetail.length} รอบ)
                </td>
                <td className="px-3 py-2 text-right">{formatBaht(outstandingDetail.reduce((a, o) => a + o.netAmount, 0))}</td>
                <td className="px-3 py-2"></td>
              </tr>
            </tfoot>
          )}
        </table>
      </Panel>

      <Panel
        title="เงินจะเข้าวันไหนบ้าง"
        subtitle="ยอดที่ยังค้างทั้งหมด รวมรอบที่ยังไม่ปิด"
        icon={CalendarClock}
        tone="emerald"
        className="mb-8"
        bodyClassName="overflow-x-auto"
      >
        <table className="w-full min-w-[500px] text-sm">
          <thead className={theadRow}>
            <tr>
              <th className="px-3 py-2">วันครบกำหนด</th>
              <th className="px-3 py-2 text-right">ยอดรวมที่จะได้รับ</th>
              <th className="px-3 py-2 text-right">จำนวนรอบ</th>
            </tr>
          </thead>
          <tbody>
            {dueDateGroups.map((g) => (
              <tr key={g.dueDate.toISOString()} className={`${tbodyRow} ${g.dueDate < now ? "bg-rose-50/70" : ""}`}>
                <td className="px-3 py-2 font-medium text-gray-800">
                  {formatThaiDate(g.dueDate)} {g.dueDate < now && <Pill tone="rose">เกินกำหนด</Pill>}
                </td>
                <td className="px-3 py-2 text-right font-semibold text-brand-700">{formatBaht(g.totalAmount)}</td>
                <td className="px-3 py-2 text-right text-gray-500">{g.count}</td>
              </tr>
            ))}
            {dueDateGroups.length === 0 && (
              <tr>
                <td className="px-3 py-6 text-center text-gray-400" colSpan={3}>
                  ไม่มีรายการรอชำระ
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </Panel>
    </>
  );
}

// ส่วน "รอบเดือนนี้ — คำนวณสด" — ไม่ได้ขึ้นกับ collectOutstandingPeriods เลย แยก query ของตัวเอง
// (เร็วกว่าส่วนบนมาก) ให้ขึ้นได้ก่อนโดยไม่ต้องรอส่วนที่หนักกว่า
async function MonthCardsSection() {
  const branches = await fetchCreditTermBranches();
  const activeBranches = branches.filter((b) => b.creditTermConfig);

  const now = new Date();
  const year = now.getUTCFullYear();
  const monthIndex0 = now.getUTCMonth();

  const cardTargets = activeBranches.flatMap((b) => {
    const periods = computePeriodsForMonth(b.creditTermConfig!, year, monthIndex0);
    return periods.map((p) => ({ branch: b, period: p }));
  });
  const branchIds = activeBranches.map((b) => b.id);
  const monthStart = new Date(Date.UTC(year, monthIndex0, 1));

  const [existingForCards, dailyForCards, unresolvedShortfallsByBranch] = await Promise.all([
    prisma.creditTermPayment.findMany({
      where: { branchId: { in: branchIds }, periodStart: { gte: monthStart } },
      select: { id: true, branchId: true, periodStart: true, periodEnd: true, status: true, netAmount: true, receivedAmount: true, shortfallAmount: true, carriedInAmount: true },
    }),
    prisma.dailySales.findMany({
      where: { branchId: { in: branchIds }, date: { gte: monthStart, lte: now } },
      select: { branchId: true, date: true, cashTransferCombined: true, grab: true, lineman: true },
    }),
    getUnresolvedShortfallsByBranch(branchIds),
  ]);
  const existingCardMap = new Map(
    existingForCards.map((p) => [`${p.branchId}_${p.periodStart!.toISOString()}_${p.periodEnd!.toISOString()}`, p])
  );
  const dailyByBranchForCards = new Map<string, { date: Date; storefront: number; delivery: number }[]>();
  for (const r of dailyForCards) {
    const list = dailyByBranchForCards.get(r.branchId) ?? [];
    list.push({ date: r.date, storefront: r.cashTransferCombined ?? 0, delivery: (r.grab ?? 0) + (r.lineman ?? 0) });
    dailyByBranchForCards.set(r.branchId, list);
  }

  const currentPeriodCards = cardTargets.map(({ branch, period }) => {
    const existing = existingCardMap.get(`${branch.id}_${period.periodStart.toISOString()}_${period.periodEnd.toISOString()}`);

    let grossStorefront = 0;
    let grossDelivery = 0;
    for (const r of dailyByBranchForCards.get(branch.id) ?? []) {
      if (r.date >= period.periodStart && r.date <= period.periodEnd) {
        grossStorefront += r.storefront;
        grossDelivery += r.delivery;
      }
    }
    const result = computeReceivable({
      grossStorefront,
      grossDelivery,
      gpPercentStorefront: branch.rentConfig?.gpPercentStorefront ?? 0,
      gpPercentDelivery: branch.rentConfig?.gpPercentDelivery ?? 0,
      vendorFeeMonthly: grossStorefront === 0 && grossDelivery === 0 ? 0 : branch.rentConfig?.vendorFeeMonthly ?? 0,
      deductDeliveryGp: branch.creditTermConfig?.deductDeliveryGp ?? true,
    });
    const carried = existing ? null : pickUnresolvedShortfall(unresolvedShortfallsByBranch, branch.id, period.periodStart);
    const carriedInAmount = existing?.carriedInAmount ?? carried?.amount ?? 0;
    const computed = {
      grossStorefront,
      grossDelivery,
      ...result,
      rawNetAmount: result.netAmount,
      netAmount: result.netAmount + carriedInAmount,
      carriedInAmount,
    };
    return { branch, period, computed, existing };
  });

  const PERIOD_LABEL_ORDER: Record<string, number> = { "งวด 1-15": 0, "งวด 1-สิ้นเดือน": 2 };
  const periodGroupOrder = (label: string) => PERIOD_LABEL_ORDER[label] ?? 1;
  const periodGroupMap = new Map<string, { label: string; periodStart: Date; periodEnd: Date; cards: typeof currentPeriodCards }>();
  for (const card of currentPeriodCards) {
    const key = card.period.label;
    const group = periodGroupMap.get(key);
    if (group) {
      group.cards.push(card);
    } else {
      periodGroupMap.set(key, { label: key, periodStart: card.period.periodStart, periodEnd: card.period.periodEnd, cards: [card] });
    }
  }
  const periodGroups = [...periodGroupMap.values()].sort((a, b) => periodGroupOrder(a.label) - periodGroupOrder(b.label));

  return (
    <>
      <h2 className="mb-3 flex items-center gap-2 text-lg font-bold text-gray-900">
        <Receipt className="h-5 w-5 text-brand-500" />
        รอบเดือนนี้ — คำนวณสด
        <span className="text-xs font-normal text-gray-400">กดปิดรอบเมื่อพร้อม</span>
      </h2>
      <div className="mb-8 flex flex-col gap-6">
        {periodGroups.map((group) => (
          <div key={group.label}>
            <h3 className="mb-2 flex items-baseline gap-2 text-sm font-semibold text-gray-600">
              <span className="rounded-full bg-brand-50 px-3 py-0.5 text-brand-700">รอบ {group.label}</span>
              <span className="text-xs font-normal text-gray-400">
                ({formatThaiDate(group.periodStart)} – {formatThaiDate(group.periodEnd)}) — {group.cards.length} สาขา
              </span>
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {group.cards.map(({ branch, period, computed, existing }, i) => (
                <div
                  key={`${branch.id}-${i}`}
                  className={`rounded-2xl border border-gray-100 border-l-4 bg-white p-4 shadow-sm ${existing ? "border-l-emerald-400" : "border-l-amber-300"}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-semibold text-gray-900">{branch.name}</p>
                    {existing ? <Pill tone="emerald">ปิดรอบแล้ว</Pill> : <Pill tone="amber">คำนวณสด</Pill>}
                  </div>
                  <p className="mt-2 text-xs text-gray-500">
                    ยอดขาย {formatBaht(computed.grossStorefront + computed.grossDelivery)} บาท → หัก GP{" "}
                    {formatBaht(computed.gpDeductStorefront + computed.gpDeductDelivery + computed.vendorFeeDeduct)} บาท
                  </p>
                  {(existing?.carriedInAmount ?? computed.carriedInAmount) > 0 && (
                    <p className="mt-1 text-xs font-medium text-amber-600">
                      + ยอดค้างทบจากงวดก่อน {formatBaht(existing?.carriedInAmount ?? computed.carriedInAmount)} บาท
                    </p>
                  )}
                  <p className="mt-2 text-2xl font-bold tracking-tight text-brand-700">
                    {formatBaht(existing ? existing.netAmount : computed.netAmount)} บาท
                  </p>
                  <p className="text-xs text-gray-400">ครบกำหนด {formatThaiDate(period.dueDate)}</p>
                  <div className="mt-3 flex items-center gap-2">
                    {existing ? (
                      <CreditTermStatusButton
                        id={existing.id}
                        status={existing.status}
                        netAmount={existing.netAmount}
                        receivedAmount={existing.receivedAmount}
                        shortfallAmount={existing.shortfallAmount}
                      />
                    ) : (
                      <span className="text-xs text-gray-400">ยังไม่ปิดรอบ</span>
                    )}
                    <GenerateCreditTermButton
                      branchId={branch.id}
                      periodStart={toISODate(period.periodStart)}
                      periodEnd={toISODate(period.periodEnd)}
                      dueDate={toISODate(period.dueDate)}
                    />
                    {existing && existing.status === "PENDING" && <CancelCreditTermButton id={existing.id} />}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

// ส่วน "ประวัติรอบรับเงินทั้งหมด" — query ของตัวเอง (ไม่ขึ้นกับ 2 ส่วนบน) เร็วเพราะ take:100 + select เฉพาะที่ใช้
async function HistorySection() {
  const [allPayments, branches] = await Promise.all([
    prisma.creditTermPayment.findMany({ include: { branch: true }, orderBy: { dueDate: "desc" }, take: 100 }),
    prisma.branch.findMany({ where: { type: "CREDIT_TERM" }, select: { id: true, name: true } }),
  ]);

  return (
    <>
      <h2 className="mb-3 flex items-center gap-2 text-lg font-bold text-gray-900">
        <History className="h-5 w-5 text-brand-500" />
        ประวัติรอบรับเงินทั้งหมด
      </h2>
      <AddManualCreditTermForm branches={branches} />
      <div className="overflow-x-auto rounded-2xl border border-gray-100 bg-white shadow-sm">
        <table className="w-full min-w-[900px] text-sm">
          <thead className={theadRow}>
            <tr>
              <th className="px-3 py-2">สาขา / รายการ</th>
              <th className="px-3 py-2">ช่วงเวลา</th>
              <th className="px-3 py-2 text-right">ยอดที่ต้องรับ</th>
              <th className="px-3 py-2 text-right">ได้รับจริง</th>
              <th className="px-3 py-2 text-right">ค้าง/ทบยอด</th>
              <th className="px-3 py-2">ครบกำหนด</th>
              <th className="px-3 py-2">สถานะ</th>
            </tr>
          </thead>
          <tbody>
            {allPayments.map((p) => (
              <tr key={p.id} className={tbodyRow}>
                <td className="px-3 py-2 font-medium text-gray-800">{p.branch?.name ?? p.label ?? "-"}</td>
                <td className="px-3 py-2 text-gray-500">
                  {p.periodStart && p.periodEnd
                    ? `${formatThaiDate(p.periodStart)} – ${formatThaiDate(p.periodEnd)}`
                    : p.label ?? "-"}
                </td>
                <td className="px-3 py-2 text-right font-medium">
                  {formatBaht(p.netAmount)}
                  {p.carriedInAmount > 0 && (
                    <p className="text-[10px] font-normal text-amber-500">(รวมทบมา {formatBaht(p.carriedInAmount)})</p>
                  )}
                </td>
                <td className="px-3 py-2 text-right text-gray-600">
                  {p.status === "PAID" ? formatBaht(p.receivedAmount ?? p.netAmount) : "-"}
                </td>
                <td className="px-3 py-2 text-right">
                  {p.shortfallAmount > 0 ? (
                    <Pill tone="amber">{formatBaht(p.shortfallAmount)}</Pill>
                  ) : (
                    <span className="text-gray-300">-</span>
                  )}
                </td>
                <td className="px-3 py-2 text-gray-500">{formatThaiDate(p.dueDate)}</td>
                <td className="px-3 py-2">
                  <CreditTermStatusButton
                    id={p.id}
                    status={p.status}
                    netAmount={p.netAmount}
                    receivedAmount={p.receivedAmount}
                    shortfallAmount={p.shortfallAmount}
                  />
                </td>
              </tr>
            ))}
            {allPayments.length === 0 && (
              <tr>
                <td className="px-3 py-6 text-center text-gray-400" colSpan={7}>
                  ยังไม่มีรายการ
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

export default async function CreditTermPage() {
  await requireSectionPage("CREDIT_TERM");

  return (
    <div>
      <PageHeader
        title="Credit Term"
        subtitle="ตารางจ่ายเงินและยอดค้างรับจากห้าง"
        right={
        <>
          <Link href="/credit-term/billing" className="inline-flex items-center gap-1.5 rounded-full border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-600 shadow-sm hover:border-brand-200 hover:text-brand-600">
            <Receipt className="h-3.5 w-3.5" /> วางบิล The Mall Group
          </Link>
          <Link href="/credit-term/settings" className="inline-flex items-center gap-1.5 rounded-full border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-600 shadow-sm hover:border-brand-200 hover:text-brand-600">
            <Settings className="h-3.5 w-3.5" /> ตั้งค่ารอบจ่ายเงิน
          </Link>
          <ExportPanel
            apiPath="/api/export/credit-term"
            options={[
              { key: "outstanding", label: "ยอดค้างห้างรายสาขา (ตามวันครบกำหนด)" },
              { key: "history", label: "ประวัติรอบรับเงินทั้งหมด" },
            ]}
          />
        </>
        }
      />

      <details className="mb-6 rounded-2xl border border-sky-100 bg-sky-50/60 p-4 open:pb-5">
        <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold text-sky-800 [&::-webkit-details-marker]:hidden">
          <HelpCircle className="h-4 w-4" /> วิธีใช้งานหน้านี้
        </summary>
        <div className="mt-4 space-y-4 text-sm text-blue-900">
          <div>
            <p className="font-semibold">1. ยอดค้างรับรวมจากห้างทั้งหมดตอนนี้ (การ์ดสีส้มด้านบน)</p>
            <p className="text-blue-800">
              ยอดรวมทุกรอบทุกสาขาที่ห้างยังไม่โอนเงินมาให้ — รวมทั้งรอบที่ &quot;ปิดรอบ&quot; แล้ว (ตัวเลขนิ่ง) และรอบปัจจุบันที่ยังไม่ปิด (คำนวณสดจากยอดขายวันต่อวัน จะขยับทุกวันที่มีการกรอกยอดขายเพิ่ม)
            </p>
          </div>
          <div>
            <p className="font-semibold">2. ตาราง &quot;ยอดค้างห้างรายสาขา — เรียงตามวันครบกำหนด&quot;</p>
            <p className="text-blue-800">
              ใช้ไล่เช็คกับเงินที่โอนเข้าบัญชีจริงทีละรอบ เรียงจากวันครบกำหนดใกล้สุดก่อน แถวสีแดง = เกินกำหนดแล้วแต่ยังไม่ได้รับเงิน กดปุ่ม &quot;ปิดรอบ / อัปเดตยอด&quot; เพื่อบันทึกว่ารอบนี้ปิดแล้ว หรือกดเพื่ออัปเดตสถานะ/จำนวนเงินที่ได้รับจริง
            </p>
          </div>
          <div>
            <p className="font-semibold">3. &quot;เงินจะเข้าวันไหนบ้าง&quot;</p>
            <p className="text-blue-800">สรุปยอดที่จะได้รับ รวมเป็นก้อนตามวันครบกำหนด ใช้วางแผนกระแสเงินสดล่วงหน้า</p>
          </div>
          <div>
            <p className="font-semibold">4. &quot;รอบเดือนนี้ — คำนวณสด&quot;</p>
            <p className="text-blue-800">
              แยกเป็นกลุ่มตามรอบบิล (1-15 / 16-{"{สิ้นเดือน}"} / เต็มเดือน แล้วแต่ตั้งค่าของแต่ละสาขา) แต่ละการ์ดคำนวณยอดขายและยอดที่จะได้รับสดๆ จากข้อมูลยอดขายที่กรอกไว้ในรอบนั้น — <b>ตัวเลขยังไม่นิ่ง จะขยับทุกครั้งที่มีการกรอกยอดขายเพิ่ม</b> เมื่อพร้อมปิดรอบ (เช่น ครบ 15 หรือครบเดือนแล้ว) ให้กดปุ่ม &quot;ปิดรอบ / อัปเดตยอด&quot; ในการ์ดนั้น เพื่อล็อกยอดไว้เป็นรายการถาวรและเริ่มติดตามสถานะการจ่ายเงิน (ยังไม่จ่าย → ตั้งโอนแล้ว → จ่ายแล้วรอบิล → ได้รับใบเสร็จแล้ว)
            </p>
          </div>
          <div>
            <p className="font-semibold">5. &quot;ประวัติรอบรับเงินทั้งหมด&quot;</p>
            <p className="text-blue-800">
              รายการรอบที่ปิดแล้วทั้งหมด (เรียงใหม่สุดก่อน) กดที่สถานะเพื่อเปลี่ยน/ย้อนกลับได้ ถ้ามียอดค้างจากรอบก่อนที่ต้องทบไปรอบถัดไป จะขึ้นเป็นตัวเลขสีส้มในช่อง &quot;ค้าง/ทบยอด&quot; และจะถูกบวกเข้ารอบถัดไปให้อัตโนมัติ ปุ่ม &quot;+ เพิ่มรายการยอดยกมา / manual&quot; ใช้สำหรับกรอกรายการที่ไม่ได้มาจากระบบ (เช่น ยอดยกมาจากช่วงก่อนเริ่มใช้ระบบ)
            </p>
          </div>
        </div>
      </details>

      <Suspense fallback={<SectionSkeleton lines={4} />}>
        <OutstandingSummarySection />
      </Suspense>

      <Suspense fallback={<SectionSkeleton lines={3} />}>
        <MonthCardsSection />
      </Suspense>

      <Suspense fallback={<SectionSkeleton lines={3} />}>
        <HistorySection />
      </Suspense>
    </div>
  );
}
