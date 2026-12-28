import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";

/** กล่องหมวดของหน้ารายงานที่กดเปิด/ปิดได้ — หน้ารายงานยาวหลายหน้าจอเมื่อกางทุกหมวด
 * จึงให้แต่ละหมวดโชว์แค่หัวข้อกับตัวเลขสรุปบรรทัดเดียวก่อน กดแล้วค่อยกางรายละเอียด
 *
 * ใช้ <details> ของ HTML ล้วน — ไม่ต้องมี JS ฝั่ง client เปิด/ปิดได้ทันทีแม้หน้ายังโหลด JS ไม่เสร็จ
 * กราฟในหน้านี้เป็น SVG viewBox ไม่ได้วัดขนาดกล่อง จึงวาดถูกแม้ตอนแรกกล่องยังปิดอยู่ */
// พื้นขาวทุกกล่อง ใช้แถบสีด้านซ้าย + จุดสีบอกหมวดแทนการทาพื้นทั้งกล่อง — อ่านตัวเลขข้างในง่ายกว่า
const TONES = {
  default: { box: "border-l-slate-300", dot: "bg-slate-400", title: "text-gray-900", hint: "text-gray-500" },
  amber: { box: "border-l-amber-400", dot: "bg-amber-400", title: "text-gray-900", hint: "text-amber-700" },
  emerald: { box: "border-l-emerald-400", dot: "bg-emerald-500", title: "text-gray-900", hint: "text-emerald-700" },
  red: { box: "border-l-rose-400", dot: "bg-rose-500", title: "text-gray-900", hint: "text-rose-700" },
  brand: { box: "border-l-brand-400", dot: "bg-brand-500", title: "text-gray-900", hint: "text-brand-700" },
} as const;

export default function ReportSection({
  id,
  title,
  summary,
  tone = "default",
  defaultOpen = false,
  children,
}: {
  id?: string;
  title: ReactNode;
  /** ตัวเลขสรุปบรรทัดเดียวที่เห็นได้โดยไม่ต้องกางกล่อง */
  summary?: ReactNode;
  tone?: keyof typeof TONES;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const t = TONES[tone];
  return (
    <details id={id} open={defaultOpen} className={`group mb-4 scroll-mt-4 rounded-2xl border border-l-4 border-gray-100 bg-white shadow-sm ${t.box}`}>
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className={`flex items-center gap-2 font-semibold ${t.title}`}>
            <span className={`h-2 w-2 shrink-0 rounded-full ${t.dot}`} />
            {title}
          </span>
          {summary && <span className={`mt-0.5 block text-xs ${t.hint}`}>{summary}</span>}
        </span>
        <span className="flex shrink-0 items-center gap-1 rounded-full bg-gray-50 px-2.5 py-1 text-xs text-gray-500">
          <span className="group-open:hidden">ดู</span>
          <span className="hidden group-open:inline">ซ่อน</span>
          <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
        </span>
      </summary>
      <div className="px-5 pb-5">{children}</div>
    </details>
  );
}
