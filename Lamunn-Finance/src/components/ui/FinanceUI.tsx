import type { LucideIcon } from "lucide-react";

/** ชิ้นส่วนหน้าตากลางของหมวดการเงิน — ทุกหน้าใช้ชุดเดียวกัน หน้าตาจึงเหมือนกันทั้งหมวด
 * (แก้สี/ขอบ/เงาที่นี่ที่เดียว ไม่ต้องไล่แก้ทีละหน้า) ล้วนเป็นการแสดงผล ไม่มีตรรกะคำนวณ */

export type Tone = "brand" | "sky" | "emerald" | "rose" | "amber" | "violet" | "fuchsia" | "teal" | "slate";

const GRADIENT: Record<Tone, string> = {
  brand: "from-brand-500 to-indigo-600",
  sky: "from-sky-500 to-blue-600",
  emerald: "from-emerald-500 to-teal-600",
  rose: "from-rose-500 to-red-600",
  amber: "from-amber-400 to-orange-500",
  violet: "from-violet-500 to-purple-600",
  fuchsia: "from-fuchsia-500 to-pink-600",
  teal: "from-teal-500 to-cyan-600",
  slate: "from-slate-500 to-slate-700",
};

const SOFT: Record<Tone, { chip: string; text: string; ring: string; bar: string }> = {
  brand: { chip: "bg-brand-50 text-brand-600", text: "text-brand-700", ring: "ring-brand-100", bar: "bg-brand-500" },
  sky: { chip: "bg-sky-50 text-sky-600", text: "text-sky-700", ring: "ring-sky-100", bar: "bg-sky-500" },
  emerald: { chip: "bg-emerald-50 text-emerald-600", text: "text-emerald-700", ring: "ring-emerald-100", bar: "bg-emerald-500" },
  rose: { chip: "bg-rose-50 text-rose-600", text: "text-rose-700", ring: "ring-rose-100", bar: "bg-rose-500" },
  amber: { chip: "bg-amber-50 text-amber-600", text: "text-amber-700", ring: "ring-amber-100", bar: "bg-amber-500" },
  violet: { chip: "bg-violet-50 text-violet-600", text: "text-violet-700", ring: "ring-violet-100", bar: "bg-violet-500" },
  fuchsia: { chip: "bg-fuchsia-50 text-fuchsia-600", text: "text-fuchsia-700", ring: "ring-fuchsia-100", bar: "bg-fuchsia-500" },
  teal: { chip: "bg-teal-50 text-teal-600", text: "text-teal-700", ring: "ring-teal-100", bar: "bg-teal-500" },
  slate: { chip: "bg-slate-100 text-slate-600", text: "text-slate-700", ring: "ring-slate-100", bar: "bg-slate-500" },
};

export function toneBar(tone: Tone) {
  return SOFT[tone].bar;
}

/** หัวหน้า: ชื่อใหญ่ + คำอธิบายสั้น + ปุ่มด้านขวา */
export function PageHeader({ title, subtitle, right }: { title: React.ReactNode; subtitle?: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-gray-900">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-gray-500">{subtitle}</p>}
      </div>
      {right && <div className="flex flex-wrap items-center gap-2">{right}</div>}
    </div>
  );
}

/** การ์ดตัวเลขหลัก — พื้นสีไล่โทน ตัวเลขใหญ่ ใช้กับตัวเลขที่สำคัญที่สุดของหน้า (ไม่เกิน 3-4 ใบ) */
export function HeroStat({
  label,
  value,
  sub,
  tone = "brand",
  icon: Icon,
  className = "",
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  sub?: React.ReactNode;
  tone?: Tone;
  icon?: LucideIcon;
  className?: string;
}) {
  return (
    <div className={`relative overflow-hidden rounded-2xl bg-gradient-to-br p-5 text-white shadow-md ${GRADIENT[tone]} ${className}`}>
      {Icon && <Icon className="absolute -right-3 -top-3 h-20 w-20 opacity-20" />}
      <p className="text-sm font-medium opacity-90">{label}</p>
      <p className="mt-1 text-2xl font-bold tracking-tight sm:text-3xl">{value}</p>
      {sub && <div className="mt-1 text-xs opacity-90">{sub}</div>}
    </div>
  );
}

/** การ์ดตัวเลขรอง — พื้นขาว ไอคอนสีในกรอบมน อ่านง่ายแต่ไม่แย่งความสนใจจาก HeroStat */
export function StatTile({
  label,
  value,
  sub,
  tone = "slate",
  icon: Icon,
  className = "",
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  sub?: React.ReactNode;
  tone?: Tone;
  icon?: LucideIcon;
  className?: string;
}) {
  const s = SOFT[tone];
  return (
    <div className={`flex items-start gap-3 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm ${className}`}>
      {Icon && (
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${s.chip}`}>
          <Icon className="h-5 w-5" />
        </span>
      )}
      <div className="min-w-0">
        <p className="text-xs font-medium text-gray-500">{label}</p>
        <p className={`mt-0.5 text-lg font-bold ${tone === "slate" ? "text-gray-900" : s.text}`}>{value}</p>
        {sub && <div className="mt-0.5 text-[11px] text-gray-400">{sub}</div>}
      </div>
    </div>
  );
}

/** กล่องเนื้อหามาตรฐาน — ขอบมน เงาบาง หัวกล่องมีไอคอน/ปุ่มด้านขวาได้ */
export function Panel({
  title,
  subtitle,
  right,
  icon: Icon,
  tone = "slate",
  children,
  className = "",
  bodyClassName = "p-5",
}: {
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  right?: React.ReactNode;
  icon?: LucideIcon;
  tone?: Tone;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={`rounded-2xl border border-gray-100 bg-white shadow-sm ${className}`}>
      {title && (
        <div className="flex flex-wrap items-center gap-3 border-b border-gray-100 px-5 py-4">
          {Icon && (
            <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${SOFT[tone].chip}`}>
              <Icon className="h-4 w-4" />
            </span>
          )}
          <div className="min-w-0">
            <h2 className="font-semibold text-gray-900">{title}</h2>
            {subtitle && <p className="text-xs text-gray-500">{subtitle}</p>}
          </div>
          {right && <div className="ml-auto flex flex-wrap items-center gap-2">{right}</div>}
        </div>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

/** ป้ายสถานะเล็ก */
export function Pill({ tone = "slate", children, className = "" }: { tone?: Tone; children: React.ReactNode; className?: string }) {
  return <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${SOFT[tone].chip} ${className}`}>{children}</span>;
}

/** แท่งสัดส่วนเล็ก ๆ (0-1) วางคู่ตัวเลข % ให้เห็นขนาดด้วยตา */
export function ShareBar({ value, tone = "brand", className = "" }: { value: number; tone?: Tone; className?: string }) {
  const pct = Math.max(0, Math.min(1, value)) * 100;
  return (
    <span className={`inline-block h-1.5 w-16 overflow-hidden rounded-full bg-gray-100 align-middle ${className}`}>
      <span className={`block h-full rounded-full ${SOFT[tone].bar}`} style={{ width: `${pct}%` }} />
    </span>
  );
}

/** คลาสตารางมาตรฐาน — ใช้กับ <table> เดิมได้เลยโดยไม่ต้องเปลี่ยนโครงสร้างตาราง */
export const tableWrap = "overflow-x-auto rounded-2xl border border-gray-100 bg-white shadow-sm";
export const theadRow = "bg-gray-50/80 text-left text-xs font-semibold uppercase tracking-wide text-gray-500";
export const tbodyRow = "border-t border-gray-100 transition-colors hover:bg-brand-50/40";
export const tfootRow = "border-t-2 border-gray-200 bg-gray-50 font-semibold text-gray-900";
