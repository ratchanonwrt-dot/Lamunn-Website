import { monthRange } from "@/lib/dates";
import { shortThaiDate } from "./fiscal";

export type ReportPeriodMode = "month" | "range" | "all";
export type ReportPeriodParams = { year?: string; month?: string; scope?: string; from?: string; to?: string };

function parseDate(value: string | undefined, endOfDay = false) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function resolveReportPeriod(params: ReportPeriodParams) {
  const now = new Date();
  const parsedYear = Number(params.year);
  const parsedMonth = Number(params.month);
  const year = Number.isInteger(parsedYear) && parsedYear >= 2000 && parsedYear <= 2200 ? parsedYear : now.getUTCFullYear();
  const month = Number.isInteger(parsedMonth) && parsedMonth >= 1 && parsedMonth <= 12 ? parsedMonth : now.getUTCMonth() + 1;
  const monthly = monthRange(year, month - 1);

  if (params.scope === "all") {
    return {
      mode: "all" as const,
      year,
      month,
      start: new Date("1900-01-01T00:00:00.000Z"),
      end: new Date("9999-12-31T23:59:59.999Z"),
      fromText: "",
      toText: "",
      label: "ข้อมูลทั้งหมด",
    };
  }

  if (params.scope === "range") {
    let start = parseDate(params.from) ?? monthly.start;
    let end = parseDate(params.to, true) ?? monthly.end;
    if (start > end) [start, end] = [new Date(end.toISOString().slice(0, 10) + "T00:00:00.000Z"), new Date(start.toISOString().slice(0, 10) + "T23:59:59.999Z")];
    return {
      mode: "range" as const,
      year,
      month,
      start,
      end,
      fromText: start.toISOString().slice(0, 10),
      toText: end.toISOString().slice(0, 10),
      label: `ช่วงวันที่ ${shortThaiDate(start)} – ${shortThaiDate(end)}`,
    };
  }

  return {
    mode: "month" as const,
    year,
    month,
    start: monthly.start,
    end: monthly.end,
    fromText: monthly.start.toISOString().slice(0, 10),
    toText: monthly.end.toISOString().slice(0, 10),
    label: `ช่วงวันที่ ${shortThaiDate(monthly.start)} – ${shortThaiDate(monthly.end)}`,
  };
}

export function reportPeriodQuery(period: ReturnType<typeof resolveReportPeriod>, extras?: Record<string, string>) {
  const query = new URLSearchParams(extras);
  if (period.mode === "all") query.set("scope", "all");
  else if (period.mode === "range") {
    query.set("scope", "range");
    query.set("from", period.fromText);
    query.set("to", period.toText);
  } else {
    query.set("year", String(period.year));
    query.set("month", String(period.month));
  }
  return query.toString();
}
