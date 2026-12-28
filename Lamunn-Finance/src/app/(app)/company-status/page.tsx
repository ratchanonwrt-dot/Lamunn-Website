import Link from "next/link";
import { prisma } from "@lamunn/db-finance";
import { requirePageOwner } from "@/lib/requirePageRole";
import { getCashOnHand } from "@/lib/finance";
import { getPerBranchOutstanding } from "@/lib/creditTermCalc";
import { getSettingNumber } from "@/lib/settings";
import { refundableDepositTotal } from "@/lib/heldDepositCalc";
import { formatBaht, formatThaiDate } from "@/lib/format";
import BankBalanceEdit from "@/components/BankBalanceEdit";
import TiktokOutstandingEdit from "@/components/TiktokOutstandingEdit";
import { CompanyStatusProvider, LiveTotal } from "@/components/CompanyStatusLive";
import AddDividendForm from "@/components/AddDividendForm";
import DeleteDividendButton from "@/components/DeleteDividendButton";
import DividendSourceToggle from "@/components/DividendSourceToggle";
import type { DividendSource } from "@/lib/dividendSource";
import { Banknote, Building2, Clock, Gift, Landmark, Lock, Music2, PiggyBank, Waves } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { PageHeader, Panel, Pill, tbodyRow, theadRow, type Tone } from "@/components/ui/FinanceUI";

/** การ์ดแหล่งเงินแต่ละก้อน — ไอคอนสีบอกประเภท, ป้าย "กรอกเอง/จากระบบ" แทนข้อความในวงเล็บ */
const ICON_TONE: Record<Tone, string> = {
  brand: "bg-brand-50 text-brand-600",
  sky: "bg-sky-50 text-sky-600",
  emerald: "bg-emerald-50 text-emerald-600",
  rose: "bg-rose-50 text-rose-600",
  amber: "bg-amber-50 text-amber-600",
  violet: "bg-violet-50 text-violet-600",
  fuchsia: "bg-fuchsia-50 text-fuchsia-600",
  teal: "bg-teal-50 text-teal-600",
  slate: "bg-slate-100 text-slate-600",
};
function SourceCard({ label, icon: Icon, tone, manual, href, children }: { label: string; icon: LucideIcon; tone: Tone; manual?: boolean; href?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
      <div className="mb-2 flex items-center gap-2">
        <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${ICON_TONE[tone]}`}>
          <Icon className="h-5 w-5" />
        </span>
        <p className="text-sm font-semibold text-gray-700">{label}</p>
        <Pill tone={manual ? "amber" : "slate"} className="ml-auto">{manual ? "กรอกเอง" : "จากระบบ"}</Pill>
      </div>
      <div className="flex-1">{children}</div>
      {href && (
        <Link href={href} className="mt-2 self-start text-xs font-medium text-brand-600 hover:underline">
          ดูรายละเอียด →
        </Link>
      )}
    </div>
  );
}

export default async function CompanyStatusPage() {
  await requirePageOwner();

  const [bankBalance, tiktokOutstanding, cash, perBranchOutstanding, dividends, deposits] = await Promise.all([
    getSettingNumber("companyBankBalance"),
    getSettingNumber("companyTiktokOutstanding"),
    getCashOnHand(),
    getPerBranchOutstanding(),
    prisma.dividendPayment.findMany({ orderBy: { date: "desc" } }),
    prisma.heldDeposit.findMany(),
  ]);

  const creditTermOutstanding = perBranchOutstanding.reduce((a, b) => a + b.totalOutstanding, 0);
  const dividendTotal = dividends.reduce((a, d) => a + d.amount, 0);
  const dividendBy = (src: string | null) => dividends.filter((d) => (d.source ?? null) === src).reduce((a, d) => a + d.amount, 0);
  const dividendCash = dividendBy("CASH");
  const dividendBank = dividendBy("BANK");
  const dividendUnset = dividendBy(null);
  // เงินมัดจำนับเป็นสินทรัพย์ด้วยยอดที่ "จะได้คืนจริง" (ถอด VAT 7% ออกจากยอดที่กรอกแบบรวม VAT)
  // แถวที่ยังไม่ระบุ VAT นับตามหน้าตั๋วไปก่อน ไม่ให้สินทรัพย์หายจนกว่าจะไปติ๊กครบในหน้าเงินมัดจำ
  const { refundExVat, sumUnspecified } = refundableDepositTotal(deposits);
  const depositTotal = refundExVat + sumUnspecified;
  // เงินในบัญชี + Tiktok เป็นค่ากรอกเองที่อยู่ฝั่ง client (CompanyStatusProvider) — ส่วนที่เหลือของยอดรวมส่งไปเป็น base
  // ให้ <LiveTotal> บวกให้ ตัวเลขรวมจึงขยับทันทีที่กดบันทึกโดยไม่ต้องรอหน้า render ใหม่
  const cashflowBase = cash.balance + creditTermOutstanding;
  const totalAssetsBase = cash.balance + creditTermOutstanding + depositTotal + dividendTotal;

  return (
    <CompanyStatusProvider initialBank={bankBalance} initialTiktok={tiktokOutstanding}>
    <div>
      <PageHeader
        title="สถานะการเงินบริษัท"
        right={
          <Pill tone="violet">
            <Lock className="h-3 w-3" /> ส่วนตัว — เห็นได้คนเดียว
          </Pill>
        }
      />

      <div className="mb-8 grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-brand-500 to-indigo-600 p-6 text-white shadow-md">
          <Building2 className="absolute -right-4 -top-4 h-28 w-28 opacity-20" />
          <p className="text-sm font-medium opacity-90">สินทรัพย์รวมโดยประมาณ</p>
          <p className="mt-1 text-3xl font-bold tracking-tight sm:text-4xl"><LiveTotal base={totalAssetsBase} /></p>
          <p className="mt-2 text-xs opacity-80">บัญชี + เงินสด + Credit Term + มัดจำ + ปันผลที่จ่ายแล้ว + Tiktok</p>
        </div>
        <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 p-6 text-white shadow-md">
          <Waves className="absolute -right-4 -top-4 h-28 w-28 opacity-20" />
          <p className="text-sm font-medium opacity-90">Cashflow ในบริษัท</p>
          <p className="mt-1 text-3xl font-bold tracking-tight sm:text-4xl"><LiveTotal base={cashflowBase} /></p>
          <p className="mt-2 text-xs opacity-80">เงินสด + บัญชี + Credit Term + Tiktok</p>
        </div>
      </div>

      <div className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <SourceCard label="เงินในบัญชี" icon={Landmark} tone="sky" manual>
          <BankBalanceEdit />
        </SourceCard>

        <SourceCard label="เงินสด" icon={Banknote} tone="violet" href="/cash-status">
          <p className="text-2xl font-bold text-gray-900">{formatBaht(cash.balance)} บาท</p>
        </SourceCard>

        <SourceCard label="Credit Term ค้างรับ" icon={Clock} tone="amber" href="/credit-term">
          <p className="text-2xl font-bold text-gray-900">{formatBaht(creditTermOutstanding)} บาท</p>
        </SourceCard>

        <SourceCard label="เงินค้าง Tiktok" icon={Music2} tone="fuchsia" manual>
          <TiktokOutstandingEdit />
        </SourceCard>

        <SourceCard label="เงินมัดจำ" icon={PiggyBank} tone="teal" href="/held-deposits">
          <p className="text-2xl font-bold text-gray-900">{formatBaht(depositTotal)} บาท</p>
          <p className="mt-1 text-[11px] text-gray-400">ยอดที่จะได้คืนจริง (ถอด VAT แล้ว)</p>
          {sumUnspecified > 0 && (
            <p className="mt-0.5 text-[11px] text-amber-600">มี {formatBaht(sumUnspecified)} บาท ยังไม่ระบุ VAT (นับตามหน้าตั๋วไปก่อน)</p>
          )}
        </SourceCard>

        <SourceCard label="เงินจ่ายปันผลแล้วสะสม" icon={Gift} tone="rose" manual>
          <p className="text-2xl font-bold text-gray-900">{formatBaht(dividendTotal)} บาท</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Pill tone="amber">เงินสด {formatBaht(dividendCash)}</Pill>
            <Pill tone="sky">บัญชีบริษัท {formatBaht(dividendBank)}</Pill>
            {dividendUnset > 0 && <Pill tone="slate">ยังไม่ระบุ {formatBaht(dividendUnset)}</Pill>}
          </div>
        </SourceCard>
      </div>

      <Panel title="ประวัติเงินปันผลที่จ่ายไป" icon={Gift} tone="rose" bodyClassName="p-0">
        <div className="px-5 pt-4">
          <AddDividendForm />
        </div>
        <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead className={theadRow}>
            <tr>
              <th className="px-4 py-2">วันที่</th>
              <th className="px-4 py-2 text-right">จำนวนเงิน</th>
              <th className="px-4 py-2">จ่ายจาก</th>
              <th className="px-4 py-2">หมายเหตุ</th>
              <th className="px-4 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {dividends.map((d) => (
              <tr key={d.id} className={tbodyRow}>
                <td className="px-4 py-2">{formatThaiDate(d.date)}</td>
                <td className="px-4 py-2 text-right font-bold text-gray-900">{formatBaht(d.amount)}</td>
                <td className="px-4 py-2">
                  <DividendSourceToggle id={d.id} source={(d.source as DividendSource | null) ?? null} />
                </td>
                <td className="px-4 py-2 text-gray-500">{d.note ?? "-"}</td>
                <td className="px-4 py-2">
                  <DeleteDividendButton id={d.id} />
                </td>
              </tr>
            ))}
            {dividends.length === 0 && (
              <tr>
                <td className="px-4 py-6 text-center text-gray-400" colSpan={5}>
                  ยังไม่มีประวัติการจ่ายปันผล
                </td>
              </tr>
            )}
          </tbody>
        </table>
        </div>
      </Panel>
    </div>
    </CompanyStatusProvider>
  );
}
