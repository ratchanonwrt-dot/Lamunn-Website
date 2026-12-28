"use client";

import { useState } from "react";
import { fmtSatang } from "@/lib/accounting/money";
import { monthLabel } from "@/lib/accounting/payables/logic";
import { PayableItem, type PayableRow } from "./PayablesPanel";
import { StatusChip, Zone } from "./ui";

export interface CheckedRent {
  id: string;
  branchName: string;
  month: string;
  billSatang: number;
  expectedSatang: number | null;
  note: string | null;
  status: PayableRow["status"];
}

export default function RentPanel({ rows, checked, branches, canAct }: { rows: PayableRow[]; checked: CheckedRent[]; branches: { id: string; name: string }[]; canAct: boolean }) {
  // ยังไม่เลือกเอง = เปิดใบแรกให้ พออนุมัติเสร็จใบถัดไปเปิดต่อทันที
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  // ยอดตรงแต่มีคำเตือนอื่น เช่น เลขบัญชีเปลี่ยน ยังบอกว่า "อนุมัติได้เลย" ไม่ได้
  const clear = (r: PayableRow) => r.rent!.state === "match" && r.warnings.length === 0;
  const problems = rows.filter((r) => !clear(r));
  const matched = rows.filter(clear);
  const openId = picked === null ? null : rows.some((r) => r.id === picked) ? picked : (problems[0] ?? matched[0])?.id;
  const group = (title: string, detail: string, list: PayableRow[]) => list.length > 0 && (
    <section>
      <h2 className="text-lg font-bold text-gray-900">{title} {list.length} ใบ</h2>
      <p className="mb-2 text-sm text-gray-600">{detail}</p>
      <ul className="space-y-2">
        {list.map((row) => <PayableItem key={row.id} row={row} open={row.id === openId} onToggle={() => setPicked(row.id === openId ? null : row.id)} canAct={canAct} branches={branches} />)}
      </ul>
    </section>
  );
  return (
    <div className="space-y-5">
      {rows.length === 0 && <p className="rounded-2xl border border-dashed border-gray-300 px-4 py-10 text-center text-sm text-gray-600">ไม่มีบิลค่าเช่ารอตรวจ</p>}
      {group("ต้องเช็ค", "ยอดไม่ตรง เทียบไม่ได้ หรือบิลมีคำเตือน", problems)}
      {group("ตรงกับ POS", "อนุมัติได้เลย", matched)}
      {checked.length > 0 && (
        <Zone title="ตรวจแล้ว" detail="ส่วนต่าง ณ วันที่อนุมัติ">
          <ul className="-my-3 divide-y divide-gray-100">
            {checked.map((c) => {
              const diff = c.expectedSatang === null ? null : c.billSatang - c.expectedSatang;
              return (
                <li key={c.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-gray-900">{c.branchName} <span className="font-normal text-gray-600">{monthLabel(c.month)}</span></p>
                    {c.note && <p className="text-sm text-gray-700">เหตุผล: {c.note}</p>}
                  </div>
                  <div className="text-right">
                    <p className="font-semibold tabular-nums text-gray-900">{fmtSatang(c.billSatang)}</p>
                    <p className="text-sm text-gray-700">{diff === null ? "ไม่ได้เทียบ" : Math.abs(diff) <= 100 ? "ตรงกับ POS" : `ต่าง ${diff > 0 ? "+" : ""}${fmtSatang(diff)}`} <StatusChip status={c.status} /></p>
                  </div>
                </li>
              );
            })}
          </ul>
        </Zone>
      )}
    </div>
  );
}
