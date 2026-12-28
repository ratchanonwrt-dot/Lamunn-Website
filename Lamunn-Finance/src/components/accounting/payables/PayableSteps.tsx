import Link from "next/link";
import clsx from "clsx";
import { BarChart3, Building2, Check, Contact, Eye } from "lucide-react";
import type { DutyInfo } from "@/lib/accounting/payables/duties";
import type { payableCounts } from "@/lib/accounting/payables/service";

type Counts = Awaited<ReturnType<typeof payableCounts>>;
type DutyKey = "APPROVER" | "PAYER" | "RECONCILER";

const STEPS: { duty: DutyKey; href: string; name: string; title: string; waiting: (c: Counts) => number }[] = [
  { duty: "APPROVER", href: "/accounting/payables", name: "ตรวจบิล", title: "รายการต้องชำระ", waiting: (c) => c.pending + c.duplicate + c.failed },
  { duty: "PAYER", href: "/accounting/payout-rounds", name: "ตั้งโอน", title: "รอบการตั้งโอน", waiting: (c) => c.approved + c.inRound },
  { duty: "RECONCILER", href: "/accounting/payout-reconciliation", name: "เช็คยอด", title: "กระทบยอดโอนกับรอบตั้งโอน", waiting: (c) => c.unmatched + c.sent },
];

/** หน้าประกอบที่ไม่ใช่ขั้นตอนประจำวัน อยู่มุมขวาบนให้เข้าถึงได้จากทุกหน้า */
const EXTRAS = [
  { page: "rent", href: "/accounting/rent-check", name: "ค่าเช่า", title: "ตรวจค่าเช่า", Icon: Building2 },
  { page: "vendors", href: "/accounting/payable-vendors", name: "คู่ค้า", title: "คู่ค้า", Icon: Contact },
  { page: "summary", href: "/accounting/expense-summary", name: "สรุปค่าใช้จ่าย", title: "สรุปค่าใช้จ่าย", Icon: BarChart3 },
] as const;

/** หัวหน้าจอร่วมของทุกหน้า: งานอยู่ขั้นไหน ขั้นนั้นเป็นของใคร และมีค้างเท่าไร */
export default function PayableSteps({
  current, page, counts, duties, canEdit,
}: {
  current?: DutyKey;
  page?: (typeof EXTRAS)[number]["page"];
  counts: Counts;
  duties: Record<DutyKey, DutyInfo>;
  canEdit: boolean;
}) {
  const title = (STEPS.find((s) => s.duty === current) ?? EXTRAS.find((e) => e.page === page))?.title;
  // ค่าเช่าและสมุดคู่ค้าเป็นงานของคนตรวจบิล ส่วนหน้าสรุปไม่มีอะไรให้แก้
  const owner = current ?? (page === "summary" ? null : "APPROVER");
  const { mine, names } = owner ? duties[owner] : { mine: true, names: [] };

  return (
    <header className="mb-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold tracking-tight text-gray-900">{title}</h1>
        <div className="flex flex-wrap gap-2">
          {EXTRAS.map(({ page: key, href, name, Icon }) => (
            <Link key={key} href={href} aria-current={key === page ? "page" : undefined} className={clsx("inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-semibold", key === page ? "border-brand-600 bg-brand-600 text-white" : "border-gray-300 bg-white text-gray-700 hover:bg-gray-50")}><Icon size={16} aria-hidden />{name}{key === "rent" && counts.rent > 0 && <span aria-label={`ค้าง ${counts.rent}`} className="min-w-5 rounded-full bg-red-600 px-1.5 text-center text-xs font-bold leading-5 text-white">{counts.rent}</span>}</Link>
          ))}
        </div>
      </div>
      <nav aria-label="ขั้นตอนการจ่ายเงิน" className="grid grid-cols-3 gap-1 rounded-2xl border border-gray-200 bg-white p-1.5 shadow-card">
        {STEPS.map((s, index) => {
          const waiting = s.waiting(counts);
          const active = s.duty === current;
          const people = duties[s.duty].names;
          return (
            <Link
              key={s.duty}
              href={s.href}
              aria-current={active ? "page" : undefined}
              className={clsx("flex min-w-0 items-center justify-between gap-2 rounded-xl px-2.5 py-2 transition-colors sm:px-4 sm:py-2.5", active ? "bg-brand-50 ring-1 ring-inset ring-brand-200" : "hover:bg-gray-50")}
            >
              <span className="flex min-w-0 items-center gap-3">
                <span className={clsx("hidden h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold sm:flex", active ? "bg-brand-600 text-white" : "bg-gray-100 text-gray-600")}>{index + 1}</span>
                <span className="min-w-0">
                  <span className={clsx("block text-sm font-semibold sm:text-base", active ? "text-brand-800" : "text-gray-800")}>{s.name}</span>
                  <span className="block truncate text-xs text-gray-600">{people.length ? people.join(", ") : "ใครก็ได้"}</span>
                </span>
              </span>
              {waiting ? (
                <span aria-label={`ค้าง ${waiting}`} className="min-w-6 shrink-0 rounded-full bg-red-600 px-1.5 text-center text-xs font-bold leading-6 text-white">{waiting}</span>
              ) : (
                <span aria-label="ไม่มีงานค้าง" className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700"><Check size={14} strokeWidth={3} /></span>
              )}
            </Link>
          );
        })}
      </nav>
      {(!canEdit || !mine) && (
        <p className="mt-3 flex items-center gap-2 rounded-xl bg-gray-100 px-4 py-2.5 text-sm text-gray-700">
          <Eye size={16} className="shrink-0" aria-hidden />ดูได้อย่างเดียว{names.length > 0 && ` หน้านี้เป็นงานของ ${names.join(", ")}`}
        </p>
      )}
    </header>
  );
}
