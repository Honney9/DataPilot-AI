import { compact } from "@/lib/format";

/** Categorical palette slots (fixed order — never cycled past 8). Values live in index.css per theme. */
export const SERIES = Array.from({ length: 8 }, (_, i) => `var(--series-${i + 1})`);
export const GRID = "var(--chart-grid)";
export const AXIS = "var(--chart-axis)";
export const SURFACE = "var(--chart-surface)";

export const axisProps = {
  stroke: AXIS,
  fontSize: 11,
  tickLine: false,
  axisLine: { stroke: GRID },
} as const;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function tickFormat(v: unknown): string {
  if (typeof v === "number") return compact(v);
  const s = String(v ?? "");
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) {
    const month = MONTHS[Number(m[2]) - 1] ?? m[2];
    return m[3] === "01" ? `${month} ${m[1].slice(2)}` : `${Number(m[3])} ${month} ${m[1].slice(2)}`;
  }
  return s.length > 14 ? `${s.slice(0, 13)}…` : s;
}
