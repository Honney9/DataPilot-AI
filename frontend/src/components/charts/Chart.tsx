import { useRef, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipProps,
} from "recharts";
import { Download, Table2, BarChart3 } from "lucide-react";
import type { ChartSpec } from "@/lib/api";
import { cellValue, compact, humanize, number } from "@/lib/format";
import { AXIS, GRID, SERIES, SURFACE, axisProps, tickFormat } from "@/components/charts/theme";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function ChartTooltip({ active, payload, label }: TooltipProps<number, string>) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-md border bg-popover px-3 py-2 text-xs shadow-raised">
      {label !== undefined && <div className="mb-1 font-medium text-popover-foreground">{tickFormat(label)}</div>}
      {payload.map((p, i) => (
        <div key={i} className="flex items-center gap-2 text-muted-foreground">
          <span className="h-2 w-2 rounded-full" style={{ background: (p.payload?.fill as string) || p.color }} />
          <span>{humanize(String(p.name ?? ""))}</span>
          <span className="ml-auto pl-3 font-medium text-popover-foreground tabular">
            {typeof p.value === "number" ? number(p.value) : String(p.value)}
          </span>
        </div>
      ))}
    </div>
  );
}

function foldPie(data: ChartSpec["data"], x: string, y: string, max = 6) {
  if (data.length <= max) return data;
  const sorted = [...data].sort((a, b) => Number(b[y]) - Number(a[y]));
  const head = sorted.slice(0, max - 1);
  const rest = sorted.slice(max - 1).reduce((s, d) => s + Number(d[y] || 0), 0);
  return [...head, { [x]: "Other", [y]: rest }];
}

export function ChartBody({ spec, height = 260, horizontal: forceHorizontal }: { spec: ChartSpec; height?: number; horizontal?: boolean }) {
  const { x, y, data } = spec;
  const grid = <CartesianGrid stroke={GRID} vertical={false} />;
  const tooltip = <Tooltip content={<ChartTooltip />} cursor={{ fill: "hsl(var(--muted))", opacity: 0.6 }} />;
  const xAxis = <XAxis dataKey={x} {...axisProps} tickFormatter={tickFormat} minTickGap={16} />;
  const yAxis = <YAxis {...axisProps} tickFormatter={(v) => compact(v)} width={48} />;
  const manyBars = data.length > 10;

  let chart: React.ReactElement;
  switch (spec.type) {
    case "line":
      chart = (
        <LineChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          {grid}
          {xAxis}
          {yAxis}
          <Tooltip content={<ChartTooltip />} cursor={{ stroke: AXIS, strokeWidth: 1 }} />
          <Line type="monotone" dataKey={y} stroke={SERIES[0]} strokeWidth={2} dot={false} activeDot={{ r: 4, stroke: SURFACE, strokeWidth: 2 }} />
        </LineChart>
      );
      break;
    case "area":
      chart = (
        <AreaChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          {grid}
          {xAxis}
          {yAxis}
          <Tooltip content={<ChartTooltip />} cursor={{ stroke: AXIS, strokeWidth: 1 }} />
          <Area type="monotone" dataKey={y} stroke={SERIES[0]} strokeWidth={2} fill={SERIES[0]} fillOpacity={0.1} activeDot={{ r: 4, stroke: SURFACE, strokeWidth: 2 }} />
        </AreaChart>
      );
      break;
    case "pie": {
      const folded = foldPie(data, x, y);
      chart = (
        <PieChart>
          <Tooltip content={<ChartTooltip />} />
          <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, color: AXIS }} formatter={(v) => <span className="text-muted-foreground">{tickFormat(v)}</span>} />
          <Pie data={folded} dataKey={y} nameKey={x} innerRadius="55%" outerRadius="80%" stroke={SURFACE} strokeWidth={2} isAnimationActive={false}>
            {folded.map((d, i) => (
              <Cell key={i} fill={d[x] === "Other" ? "var(--series-muted)" : SERIES[i % SERIES.length]} />
            ))}
          </Pie>
        </PieChart>
      );
      break;
    }
    case "scatter":
      chart = (
        <ScatterChart margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={GRID} />
          <XAxis dataKey={x} type="number" name={x} {...axisProps} tickFormatter={(v) => compact(v)} domain={["auto", "auto"]} />
          <YAxis dataKey={y} type="number" name={y} {...axisProps} tickFormatter={(v) => compact(v)} width={48} domain={["auto", "auto"]} />
          <Tooltip content={<ChartTooltip />} cursor={{ strokeDasharray: "0", stroke: GRID }} />
          <Scatter data={data} fill={SERIES[0]} fillOpacity={0.7} shape="circle" />
        </ScatterChart>
      );
      break;
    default: {
      // bar + histogram
      const horizontal = forceHorizontal ?? (spec.type === "bar" && data.some((d) => String(d[x]).length > 10) && data.length <= 15);
      chart = horizontal ? (
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, left: 4, bottom: 0 }} barCategoryGap={4}>
          <CartesianGrid stroke={GRID} horizontal={false} />
          <XAxis type="number" {...axisProps} tickFormatter={(v) => compact(v)} />
          <YAxis type="category" dataKey={x} {...axisProps} width={110} tickFormatter={tickFormat} interval={0} />
          {tooltip}
          <Bar dataKey={y} fill={SERIES[0]} radius={[0, 4, 4, 0]} maxBarSize={24} />
        </BarChart>
      ) : (
        <BarChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }} barCategoryGap={spec.type === "histogram" ? 2 : manyBars ? 3 : "20%"}>
          {grid}
          <XAxis dataKey={x} {...axisProps} tickFormatter={tickFormat} interval="preserveStartEnd" minTickGap={8} />
          {yAxis}
          {tooltip}
          <Bar dataKey={y} fill={SERIES[0]} radius={[4, 4, 0, 0]} maxBarSize={spec.type === "histogram" ? 48 : 24} />
        </BarChart>
      );
    }
  }
  return (
    <div style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        {chart}
      </ResponsiveContainer>
    </div>
  );
}

export function DataTableView({ spec }: { spec: ChartSpec }) {
  const cols = Object.keys(spec.data[0] ?? {});
  return (
    <div className="max-h-[260px] overflow-auto rounded-md border">
      <table className="w-full text-xs">
        <thead className="sticky top-0 bg-muted">
          <tr>
            {cols.map((c) => (
              <th key={c} className="px-3 py-2 text-left font-medium text-muted-foreground">
                {humanize(c)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {spec.data.slice(0, 200).map((r, i) => (
            <tr key={i} className="border-t">
              {cols.map((c) => (
                <td key={c} className="px-3 py-1.5 tabular">
                  {cellValue(r[c])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function exportPng(container: HTMLElement | null, title: string) {
  const svg = container?.querySelector("svg.recharts-surface");
  if (!svg) return;
  const clone = svg.cloneNode(true) as SVGElement;
  // Resolve CSS variables so the exported image keeps its colors.
  const styles = getComputedStyle(document.documentElement);
  const xml = new XMLSerializer().serializeToString(clone).replace(/var\((--[\w-]+)\)/g, (_, v) => styles.getPropertyValue(v).trim() || "#888");
  const { width, height } = svg.getBoundingClientRect();
  const img = new Image();
  img.onload = () => {
    const scale = 2;
    const canvas = document.createElement("canvas");
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.scale(scale, scale);
    ctx.fillStyle = styles.getPropertyValue("--chart-surface").trim() || "#fff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = `${title.replace(/[^\w-]+/g, "_")}.png`;
    a.click();
  };
  img.src = `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(xml)))}`;
}

export function ChartCard({ spec, height = 260, className, actions }: { spec: ChartSpec; height?: number; className?: string; actions?: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [table, setTable] = useState(false);
  return (
    <section className={cn("rounded-lg border bg-card shadow-card", className)}>
      <header className="flex items-start justify-between gap-2 px-5 pt-4">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold">{humanize(spec.title).replace(/\bVs\b/, "vs").replace(/\bBy\b/, "by").replace(/\bOf\b/, "of")}</h3>
          {spec.description && <p className="mt-0.5 text-xs text-muted-foreground">{spec.description}</p>}
        </div>
        <div className="flex shrink-0 items-center">
          {actions}
          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => setTable((t) => !t)} title={table ? "Show chart" : "Show data table"}>
            {table ? <BarChart3 /> : <Table2 />}
          </Button>
          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => exportPng(ref.current, spec.title)} title="Download PNG" disabled={table}>
            <Download />
          </Button>
        </div>
      </header>
      <div ref={ref} className="px-3 pb-4 pt-3">
        {spec.data.length === 0 ? (
          <div className="flex items-center justify-center text-sm text-muted-foreground" style={{ height }}>
            No data to show
          </div>
        ) : table ? (
          <div className="px-2">
            <DataTableView spec={spec} />
          </div>
        ) : (
          <ChartBody spec={spec} height={height} />
        )}
      </div>
    </section>
  );
}

/** Tiny inline histogram for column cards (no axes). */
export function MiniBars({ values, className }: { values: number[]; className?: string }) {
  const max = Math.max(...values, 1);
  return (
    <div className={cn("flex h-10 items-end gap-[2px]", className)} aria-hidden>
      {values.map((v, i) => (
        <div key={i} className="flex-1 rounded-t-[2px]" style={{ height: `${Math.max(4, (v / max) * 100)}%`, background: SERIES[0], opacity: 0.85 }} />
      ))}
    </div>
  );
}
