import Link from "next/link";
import clsx from "clsx";
import { Check, Eye } from "lucide-react";
import type { DutyInfo } from "@/lib/accounting/payables/duties";
import type { payableCounts } from "@/lib/accounting/payables/service";

type Counts = Awaited<ReturnType<typeof payableCounts>>;
type DutyKey = "APPROVER" | "PAYER" | "RECONCILER";

const STEPS: { duty: DutyKey; href: string; name: string; title: string; waiting: (c: Counts) => number }[] = [
  { duty: "APPROVER", href: "/accounting/payables", name: "ตรวจบิล", title: "รายการต้องชำระ", waiting: (c) => c.pending + c.duplicate + c.failed },
  { duty: "PAYER", href: "/accounting/payout-rounds", name: "ตั้งโอน", title: "รอบการตั้งโอน", waiting: (c) => c.approved + c.inRound },
  { duty: "RECONCILER", href: "/accounting/payout-reconciliation", name: "เช็คยอด", title: "กระทบยอดโอนกับรอบตั้งโอน", waiting: (c) => c.unmatched + c.sent },
];

/** หัวหน้าจอร่วมของทั้งสามหน้า: งานอยู่ขั้นไหน ขั้นนั้นเป็นของใคร และมีค้างเท่าไร */
export default function PayableSteps({
  current, counts, duties, canEdit,
}: {
  current: DutyKey;
  counts: Counts;
  duties: Record<DutyKey, DutyInfo>;
  canEdit: boolean;
}) {
  const step = STEPS.find((s) => s.duty === current)!;
  const { mine, names } = duties[current];

  return (
    <header className="mb-4">
      <h1 className="mb-3 text-2xl font-bold tracking-tight text-gray-900">{step.title}</h1>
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
