import { Bike, Music2, Package, PartyPopper, Store, Truck, Utensils, MessageCircle, ShoppingBag } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { formatBaht, formatPercent } from "@/lib/format";
import type { BranchProfitYear, BranchProfitRow } from "@/lib/branchProfitData";
import type { YearOverview } from "@/lib/yearOverview";

interface Channel {
  label: string;
  icon: LucideIcon;
  chip: string;
  bar: string;
  sales: number;
  /** รายการค่า GP ย่อยของช่องทาง (บรรทัดเล็กใต้ตัวเลข) */
  gp: { label: string; amount: number }[] | null;
}

/** ยอดขายทั้งปีแยกช่องทาง + ค่า GP ที่เสียของแต่ละช่องทาง
 * ยอดหน้าร้าน/Grab/Lineman/Shopee และ GP ใช้ชุดคำนวณเดียวกับหน้ากำไร/ขาดทุนรายสาขา (อัตรา GP แพลตฟอร์มจากสมมติฐาน
 * ในหน้านั้น, GP ห้างตามสัญญาค่าเช่าแต่ละสาขา) — ตัวเลขสองหน้าจึงตรงกัน ส่วน E-Commerce/Event ไม่มีข้อมูล GP ในระบบ */
export default function ChannelYearBreakdown({ profit, d }: { profit: BranchProfitYear; d: YearOverview }) {
  const rows: BranchProfitRow[] = profit.months.flatMap((m) => (m.centralKitchen ? [...m.rows, m.centralKitchen] : m.rows));
  const sum = (f: (r: BranchProfitRow) => number) => rows.reduce((a, r) => a + f(r), 0);

  const a = profit.assumptions;
  const storefront = sum((r) => r.salesStorefront);
  const grab = sum((r) => r.salesGrab);
  const lineman = sum((r) => r.salesLineman);
  const shopee = sum((r) => r.salesShopee);
  const e = d.ecomBreakdown;

  const channels: Channel[] = [
    { label: "หน้าร้าน", icon: Store, chip: "bg-brand-50 text-brand-600", bar: "bg-brand-500", sales: storefront, gp: [{ label: "ค่าเช่า/GP ห้าง", amount: sum((r) => r.rentStorefront) }] },
    {
      label: "Grab",
      icon: Bike,
      chip: "bg-emerald-50 text-emerald-600",
      bar: "bg-emerald-500",
      sales: grab,
      gp: [
        { label: `GP Grab ${formatPercent(a.grabGp)}`, amount: sum((r) => r.grabGpAmount) },
        { label: "GP ห้าง", amount: sum((r) => r.rentGrab) },
      ],
    },
    {
      label: "Lineman",
      icon: Truck,
      chip: "bg-teal-50 text-teal-600",
      bar: "bg-teal-500",
      sales: lineman,
      gp: [
        { label: `GP Lineman ${formatPercent(a.linemanGp)}`, amount: sum((r) => r.linemanGpAmount) },
        { label: "GP ห้าง", amount: sum((r) => r.rentLineman) },
      ],
    },
    { label: "Shopee", icon: Package, chip: "bg-orange-50 text-orange-600", bar: "bg-orange-500", sales: shopee, gp: [{ label: `GP Shopee ${formatPercent(a.shopeeGp)}`, amount: sum((r) => r.shopeeGpAmount) }] },
    { label: "TikTok", icon: Music2, chip: "bg-fuchsia-50 text-fuchsia-600", bar: "bg-fuchsia-500", sales: e.tiktok, gp: null },
    { label: "FB / Line", icon: MessageCircle, chip: "bg-sky-50 text-sky-600", bar: "bg-sky-500", sales: e.fbLine, gp: null },
    { label: "รับหน้าร้าน", icon: ShoppingBag, chip: "bg-violet-50 text-violet-600", bar: "bg-violet-500", sales: e.pickup, gp: null },
    { label: "Catering", icon: Utensils, chip: "bg-rose-50 text-rose-600", bar: "bg-rose-500", sales: e.catering, gp: null },
    { label: "Event", icon: PartyPopper, chip: "bg-amber-50 text-amber-600", bar: "bg-amber-500", sales: d.channelTotals.event, gp: null },
  ].filter((c) => c.sales > 0 || ["หน้าร้าน", "Grab", "Lineman"].includes(c.label));

  const total = channels.reduce((s, c) => s + c.sales, 0) || 1;
  const totalGp = channels.reduce((s, c) => s + (c.gp ?? []).reduce((x, g) => x + g.amount, 0), 0);

  return (
    <section className="mb-8">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-bold text-gray-900">ยอดขายแยกช่องทาง ปี {d.year + 543}</h2>
        <span className="text-xs text-gray-500">
          ค่า GP รวมทุกช่องทาง <b className="text-rose-600">{formatBaht(Math.round(totalGp))}</b> บาท
        </span>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {channels.map((c) => {
          const gpTotal = (c.gp ?? []).reduce((x, g) => x + g.amount, 0);
          const Icon = c.icon;
          return (
            <div key={c.label} className="rounded-2xl border border-gray-100 bg-white p-4 shadow-sm">
              <div className="flex items-center gap-2">
                <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${c.chip}`}>
                  <Icon className="h-5 w-5" />
                </span>
                <p className="font-semibold text-gray-800">{c.label}</p>
                <span className="ml-auto text-xs font-medium text-gray-400">{formatPercent(c.sales / total)}</span>
              </div>
              <p className="mt-2 text-2xl font-bold tracking-tight text-gray-900">{formatBaht(Math.round(c.sales))}</p>
              <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-gray-100">
                <div className={`h-full rounded-full ${c.bar}`} style={{ width: `${(c.sales / total) * 100}%` }} />
              </div>
              {c.gp ? (
                <p className="mt-2 text-[11px] leading-relaxed text-gray-500">
                  เสีย GP <b className="text-rose-600">{formatBaht(Math.round(gpTotal))}</b>
                  {c.sales > 0 && <> ({formatPercent(gpTotal / c.sales)} ของยอด)</>}
                  <span className="block text-gray-400">{c.gp.map((g) => `${g.label} ${formatBaht(Math.round(g.amount))}`).join(" · ")}</span>
                </p>
              ) : (
                <p className="mt-2 text-[11px] text-gray-400">ไม่มีข้อมูล GP ในระบบ</p>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
