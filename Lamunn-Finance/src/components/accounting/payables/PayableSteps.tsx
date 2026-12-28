import Link from "next/link";
import clsx from "clsx";
import { AlertCircle, Check, CheckCircle2, ChevronRight, Clock, Eye } from "lucide-react";
import type { DutyInfo } from "@/lib/accounting/payables/duties";
import type { payableCounts } from "@/lib/accounting/payables/service";

type Counts = Awaited<ReturnType<typeof payableCounts>>;
type DutyKey = "APPROVER" | "PAYER" | "RECONCILER";
type Now = { tone: "todo" | "problem" | "done"; headline: string; next: string };

const STEPS: { duty: DutyKey; href: string; name: string; title: string; waiting: (c: Counts) => number; now: (c: Counts) => Now }[] = [
  {
    duty: "APPROVER",
    href: "/accounting/payables",
    name: "ตรวจบิล",
    title: "รายการต้องชำระ",
    waiting: (c) => c.pending + c.duplicate + c.failed,
    now: (c) => {
      const problems = c.duplicate + c.failed;
      if (c.pending) return { tone: "todo", headline: `มีบิลรอตรวจ ${c.pending} ใบ`, next: "เปิดดูบิล ถ้าชื่อและยอดถูกต้อง กดปุ่มเขียว" };
      if (problems) return { tone: "problem", headline: `มีบิลที่ต้องดู ${problems} ใบ`, next: "เช็คบิลที่สงสัยซ้ำ และไฟล์ที่ระบบอ่านไม่ออก" };
      return { tone: "done", headline: "ตรวจบิลครบแล้ว", next: "บิลใหม่จะเข้ามาที่หน้านี้เอง" };
    },
  },
  {
    duty: "PAYER",
    href: "/accounting/payout-rounds",
    name: "ตั้งโอน",
    title: "รอบการตั้งโอน",
    waiting: (c) => c.approved + c.inRound,
    now: (c) => {
      if (c.inRound) return { tone: "todo", headline: `กำลังตั้งโอน ${c.inRound} รายการ`, next: "ตั้งโอนในแอปธนาคาร แล้วกลับมาติ๊กให้ครบทุกรายการ" };
      if (c.approved) return { tone: "todo", headline: `มีบิลพร้อมจ่าย ${c.approved} ใบ`, next: "เลือกวันโอน แล้วกดเปิดรอบ" };
      return { tone: "done", headline: "ตั้งโอนครบแล้ว", next: "บิลที่อนุมัติใหม่จะมารอที่หน้านี้" };
    },
  },
  {
    duty: "RECONCILER",
    href: "/accounting/payout-reconciliation",
    name: "เช็คยอด",
    title: "กระทบยอดโอนกับรอบตั้งโอน",
    waiting: (c) => c.unmatched + c.sent,
    now: (c) => {
      if (c.unmatched) return { tone: "problem", headline: `ไม่พบยอดโอน ${c.unmatched} รายการ`, next: "เลือกด้านล่างว่าแต่ละรายการเกิดอะไรขึ้น" };
      if (c.sent) return { tone: "todo", headline: `รอเช็คยอด ${c.sent} รายการ`, next: "อัปโหลด statement ของธนาคาร ระบบจะเทียบยอดให้" };
      return { tone: "done", headline: "เช็คยอดครบแล้ว", next: "มีรอบโอนใหม่เมื่อไร จะขึ้นที่หน้านี้" };
    },
  },
];

const TONE = {
  todo: { box: "border-amber-300 bg-amber-50 text-amber-950", icon: "text-amber-600", Icon: Clock },
  problem: { box: "border-red-300 bg-red-50 text-red-950", icon: "text-red-600", Icon: AlertCircle },
  done: { box: "border-emerald-300 bg-emerald-50 text-emerald-950", icon: "text-emerald-600", Icon: CheckCircle2 },
};

/** หัวหน้าจอที่ทั้งสามหน้าใช้ร่วมกัน ตอบสองคำถามให้พนักงานเห็นทันที: งานอยู่ขั้นไหน และตอนนี้ต้องทำอะไร */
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
  const now = step.now(counts);
  const tone = TONE[now.tone];
  const readOnly = !canEdit || !mine;

  return (
    <header className="mb-5">
      <nav aria-label="ขั้นตอนการจ่ายเงิน" className="mb-5 flex items-center gap-1 sm:gap-2">
        {STEPS.map((s, index) => {
          const waiting = s.waiting(counts);
          const active = s.duty === current;
          return (
            <div key={s.duty} className="flex min-w-0 flex-1 items-center gap-1 sm:gap-2">
              {index > 0 && <ChevronRight size={18} className="shrink-0 text-gray-400" aria-hidden />}
              <Link
                href={s.href}
                aria-current={active ? "page" : undefined}
                className={clsx(
                  "flex min-w-0 flex-1 flex-col items-center gap-1 rounded-xl px-1 py-2.5 text-center text-sm font-semibold sm:flex-row sm:justify-center sm:gap-2 sm:px-3 sm:text-base",
                  active ? "bg-brand-600 text-white" : "border border-gray-200 bg-white text-gray-700 hover:bg-gray-50"
                )}
              >
                <span>{index + 1}. {s.name}</span>
                {waiting ? (
                  <span aria-label={`ค้าง ${waiting}`} className="min-w-6 rounded-full bg-red-600 px-2 text-center text-sm font-bold leading-6 text-white">{waiting}</span>
                ) : (
                  <span aria-label="ไม่มีงานค้าง" className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-600 text-white"><Check size={15} strokeWidth={3} /></span>
                )}
              </Link>
            </div>
          );
        })}
      </nav>
      <h1 className="mb-2 text-xl font-bold text-gray-900">{step.title}</h1>
      <div className={clsx("flex items-center gap-3 rounded-xl border px-4 py-3", tone.box)}>
        <tone.Icon size={28} className={clsx("shrink-0", tone.icon)} aria-hidden />
        <div>
          <p className="text-lg font-bold">{now.headline}</p>
          {!readOnly && <p className="text-sm">{now.next}</p>}
        </div>
      </div>
      {readOnly && (
        <p className="mt-2 flex items-center gap-2 text-sm text-gray-600">
          <Eye size={16} className="shrink-0" aria-hidden />ดูได้อย่างเดียว{names.length > 0 && ` หน้านี้เป็นงานของ ${names.join(", ")}`}
        </p>
      )}
    </header>
  );
}
