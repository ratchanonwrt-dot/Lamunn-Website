import Link from "next/link";
import clsx from "clsx";
import type { DutyInfo } from "@/lib/accounting/payables/duties";
import type { payableCounts } from "@/lib/accounting/payables/service";

type Counts = Awaited<ReturnType<typeof payableCounts>>;
type DutyKey = "APPROVER" | "PAYER" | "RECONCILER";

const STEPS: { duty: DutyKey; href: string; name: string; title: string; waiting: (c: Counts) => number; unit: string; how: string[] }[] = [
  {
    duty: "APPROVER",
    href: "/accounting/payables",
    name: "ตรวจบิล",
    title: "รายการต้องชำระ",
    waiting: (c) => c.pending + c.duplicate + c.failed,
    unit: "รอตรวจ",
    how: ["บิลจาก LINE และอีเมลเข้ามาที่หน้านี้เอง", "กด “ดูบิล” แล้วเทียบชื่อกับยอดเงิน", "ถูกต้องกด “อนุมัติ” ไม่ถูกต้องกด “แก้ไข” หรือ “ไม่จ่าย”"],
  },
  {
    duty: "PAYER",
    href: "/accounting/payout-rounds",
    name: "ตั้งโอน",
    title: "รอบการตั้งโอน",
    waiting: (c) => c.approved + c.inRound,
    unit: "รอตั้งโอน",
    how: ["กด “เปิดรอบ” เพื่อรวมรายการที่อนุมัติแล้ว", "ตั้งโอนในแอปธนาคาร แล้วกลับมาติ๊กทีละรายการ", "ติ๊กครบแล้วกด “โอนรอบนี้แล้ว” ระบบแจ้งเจ้าของทาง LINE ให้"],
  },
  {
    duty: "RECONCILER",
    href: "/accounting/payout-reconciliation",
    name: "เช็คยอดโอน",
    title: "กระทบยอดโอนกับรอบตั้งโอน",
    waiting: (c) => c.unmatched + c.sent,
    unit: "รอเช็ค",
    how: ["หลังวันโอน ดาวน์โหลด statement จากธนาคาร แล้วอัปโหลดที่นี่", "ระบบเทียบยอดให้ ยอดที่ตรงถือว่าจบ", "ยอดที่ไม่พบจะค้างอยู่ ให้เลือกว่าเกิดอะไรขึ้น"],
  },
];

/** หัวหน้าจอที่ทั้งสามหน้าใช้ร่วมกัน ให้พนักงานเห็นว่างานอยู่ขั้นไหน เป็นหน้าที่ใคร และต้องทำอะไร */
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
    <header className="mb-5">
      <nav aria-label="ขั้นตอนการจ่ายเงิน" className="mb-5 grid grid-cols-3 gap-2">
        {STEPS.map((s, index) => {
          const waiting = s.waiting(counts);
          const active = s.duty === current;
          return (
            <Link
              key={s.duty}
              href={s.href}
              aria-current={active ? "page" : undefined}
              className={clsx("rounded-xl border px-3 py-2.5", active ? "border-brand-600 bg-brand-50" : "border-gray-200 bg-white hover:bg-gray-50")}
            >
              <span className="block text-sm font-semibold text-gray-900">{index + 1}. {s.name}</span>
              <span className={clsx("block text-xs", waiting ? "font-semibold text-red-700" : "text-gray-500")}>{waiting ? `${s.unit} ${waiting}` : "ไม่มีงานค้าง"}</span>
              {duties[s.duty].names.length > 0 && <span className="mt-0.5 block truncate text-xs text-gray-500">{duties[s.duty].names.join(", ")}</span>}
            </Link>
          );
        })}
      </nav>
      <h1 className="text-xl font-bold text-gray-900">{step.title}</h1>
      {canEdit && mine ? (
        <ol className="mt-2 list-inside list-decimal space-y-0.5 text-sm text-gray-600">
          {step.how.map((line) => <li key={line}>{line}</li>)}
        </ol>
      ) : (
        <p className="mt-2 rounded-lg bg-gray-100 px-3 py-2 text-sm text-gray-700">
          คุณดูหน้านี้ได้อย่างเดียว{names.length > 0 && ` ขั้นตอนนี้เป็นหน้าที่ของ ${names.join(", ")}`}
        </p>
      )}
    </header>
  );
}
