import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Area, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipProps } from "recharts";
import { CalendarClock, Loader2, Trash2, TrendingUp } from "lucide-react";
import { api, type ForecastDetail } from "@/lib/api";
import { keys, useAction, useForecast, useForecasts } from "@/lib/queries";
import { compact, number, percent, relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EmptyState, ErrorState, Field, PageHeader, Panel, Skeleton, StatTile } from "@/components/common";
import { ChartTooltip } from "@/components/charts/Chart";
import { AXIS, GRID, SERIES, SURFACE, axisProps, tickFormat } from "@/components/charts/theme";
import { useCurrentDataset } from "@/components/layout/DatasetLayout";

const ROWS = "__rows__";
const AGG_LABEL: Record<string, string> = { sum: "Total", mean: "Average", median: "Median", count: "Count of", min: "Minimum", max: "Maximum" };
const FREQS = [
  ["auto", "Automatic"],
  ["D", "Daily"],
  ["W", "Weekly"],
  ["MS", "Monthly"],
  ["QS", "Quarterly"],
] as const;

function ForecastTooltip({ active, payload, label }: TooltipProps<number, string>) {
  if (!active || !payload?.length) return null;
  const d = payload[0].payload as { history?: number; forecast?: number; band?: [number, number] };
  return (
    <div className="rounded-md border bg-popover px-3 py-2 text-xs shadow-raised">
      <div className="mb-1 font-medium">{tickFormat(label)}</div>
      {d.history !== undefined && <div className="text-muted-foreground">Actual <span className="ml-2 font-medium text-foreground tabular">{number(d.history)}</span></div>}
      {d.forecast !== undefined && (
        <>
          <div className="text-muted-foreground">Forecast <span className="ml-2 font-medium text-foreground tabular">{number(d.forecast)}</span></div>
          {d.band && <div className="text-muted-foreground">95% range <span className="ml-2 tabular">{compact(d.band[0])} – {compact(d.band[1])}</span></div>}
        </>
      )}
    </div>
  );
}

function ForecastChart({ f }: { f: ForecastDetail }) {
  const data = useMemo(() => {
    const hist = f.result.history.slice(-Math.max(24, f.horizon * 3));
    const rows: Record<string, unknown>[] = hist.map((h) => ({ date: h.date, history: h.value }));
    const last = hist[hist.length - 1];
    if (last) Object.assign(rows[rows.length - 1], { forecast: last.value, band: [last.value, last.value] });
    f.result.forecast.forEach((p) => rows.push({ date: p.date, forecast: p.value, band: [p.lower, p.upper] }));
    return rows;
  }, [f]);
  return (
    <div className="h-80">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="date" {...axisProps} tickFormatter={tickFormat} minTickGap={24} />
          <YAxis {...axisProps} tickFormatter={(v) => compact(v)} width={52} />
          <Tooltip content={<ForecastTooltip />} cursor={{ stroke: AXIS, strokeWidth: 1 }} />
          <Legend iconType="plainline" wrapperStyle={{ fontSize: 12 }} formatter={(v) => <span className="text-muted-foreground">{v}</span>} />
          <Area dataKey="band" name="95% range" stroke="none" fill={SERIES[0]} fillOpacity={0.12} isAnimationActive={false} legendType="square" />
          <Line dataKey="history" name="Actual" stroke={AXIS} strokeWidth={2} dot={false} isAnimationActive={false} />
          <Line dataKey="forecast" name="Forecast" stroke={SERIES[0]} strokeWidth={2} strokeDasharray="6 4" dot={false} activeDot={{ r: 4, stroke: SURFACE, strokeWidth: 2 }} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

function BacktestChart({ f }: { f: ForecastDetail }) {
  return (
    <div className="h-56">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={f.result.backtest} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="date" {...axisProps} tickFormatter={tickFormat} />
          <YAxis {...axisProps} tickFormatter={(v) => compact(v)} width={52} />
          <Tooltip content={<ChartTooltip />} cursor={{ stroke: AXIS }} />
          <Legend iconType="plainline" wrapperStyle={{ fontSize: 12 }} formatter={(v) => <span className="text-muted-foreground">{v}</span>} />
          <Line dataKey="actual" name="Actual" stroke={SERIES[0]} strokeWidth={2} dot={{ r: 3, stroke: SURFACE, strokeWidth: 2, fill: SERIES[0] }} />
          <Line dataKey="predicted" name="What the model predicted" stroke={SERIES[1]} strokeWidth={2} strokeDasharray="5 3" dot={{ r: 3, stroke: SURFACE, strokeWidth: 2, fill: SERIES[1] }} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

function ForecastView({ id }: { id: string }) {
  const ds = useCurrentDataset();
  const { data: f, isLoading, error, refetch } = useForecast(id);
  const del = useAction(() => api.deleteForecast(id), { invalidate: [keys.forecasts(ds.id), ["overview"]], success: "Forecast deleted" });
  if (isLoading) return <Skeleton className="h-96" />;
  if (error || !f) return <ErrorState error={error} onRetry={refetch} />;
  const s = f.summary;
  const label = f.value_column ? `${AGG_LABEL[f.agg] ?? f.agg} ${f.value_column}` : "Number of rows";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{label}</h2>
          <p className="text-sm text-muted-foreground">
            Next {f.horizon} {s.period}s · {f.method} · {relativeTime(f.created_at)}
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={() => del.mutate(undefined)} aria-label="Delete forecast">
          <Trash2 />
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label={`Next ${s.period}`} value={compact(s.next_value)} hint={s.next_vs_last_pct != null ? `${percent(s.next_vs_last_pct, 1, true)} vs last ${s.period}` : undefined} tone={(s.next_vs_last_pct ?? 0) >= 0 ? "positive" : "negative"} />
        <StatTile label={`Total, next ${f.horizon} ${s.period}s`} value={compact(s.total_forecast)} hint={s.growth_pct != null ? `${percent(s.growth_pct, 1, true)} vs previous ${f.horizon}` : undefined} tone={(s.growth_pct ?? 0) >= 0 ? "positive" : "negative"} />
        <StatTile label="Backtest accuracy" value={f.metrics.accuracy_pct != null ? `${f.metrics.accuracy_pct}%` : "—"} hint={`Tested on the last ${f.metrics.backtest_periods} ${s.period}s`} />
        <StatTile label="Typical error" value={`±${compact(f.metrics.mae)}`} hint={`per ${s.period}`} />
      </div>
      {f.metrics.dropped_partial_period && (
        <p className="text-xs text-muted-foreground">The most recent {s.period} was incomplete, so it was left out to avoid skewing the forecast.</p>
      )}
      <Panel title="Forecast" description="Shaded area is the range the actual value is likely to fall in.">
        <ForecastChart f={f} />
      </Panel>
      <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
        <Panel title="How accurate is this?" description={`We hid the last ${f.metrics.backtest_periods} ${s.period}s, forecast them, and compared.`}>
          <BacktestChart f={f} />
        </Panel>
        <Panel title="Methods tested" bodyClassName="p-0">
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b">
                <th className="px-4 py-2 text-left font-medium">Method</th>
                <th className="px-4 py-2 text-right font-medium">Avg. error</th>
                <th className="px-4 py-2 text-right font-medium">MAPE</th>
              </tr>
            </thead>
            <tbody>
              {f.metrics.candidates.map((c) => (
                <tr key={c.method} className={cn("border-b last:border-0", c.method === f.method && "bg-accent/50 font-medium")}>
                  <td className="px-4 py-2">{c.method}</td>
                  <td className="px-4 py-2 text-right tabular">{c.mae != null ? compact(c.mae) : "—"}</td>
                  <td className="px-4 py-2 text-right tabular">{c.mape != null ? `${number(c.mape)}%` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      </div>
      <Panel title="Forecast values" bodyClassName="p-0">
        <div className="max-h-72 overflow-auto">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-card text-xs text-muted-foreground">
              <tr className="border-b">
                <th className="px-4 py-2 text-left font-medium">Period</th>
                <th className="px-4 py-2 text-right font-medium">Forecast</th>
                <th className="px-4 py-2 text-right font-medium">Low</th>
                <th className="px-4 py-2 text-right font-medium">High</th>
              </tr>
            </thead>
            <tbody>
              {f.result.forecast.map((p) => (
                <tr key={p.date} className="border-b last:border-0">
                  <td className="px-4 py-2">{tickFormat(p.date)}</td>
                  <td className="px-4 py-2 text-right font-medium tabular">{number(p.value)}</td>
                  <td className="px-4 py-2 text-right text-muted-foreground tabular">{number(p.lower)}</td>
                  <td className="px-4 py-2 text-right text-muted-foreground tabular">{number(p.upper)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

export default function Forecast() {
  const ds = useCurrentDataset();
  const [params, setParams] = useSearchParams();
  const list = useForecasts(ds.id);
  const dateCols = ds.profile.column_profiles.filter((c) => c.semantic_type === "datetime");
  const numCols = ds.profile.column_profiles.filter((c) => c.semantic_type === "numeric");
  const [dateCol, setDateCol] = useState(dateCols[0]?.name ?? "");
  const [valueCol, setValueCol] = useState(
    (numCols.find((c) => /revenue|sales|amount|profit|total|units|orders|quantity/i.test(c.name)) ?? numCols[0])?.name ?? ROWS,
  );
  const [agg, setAgg] = useState("sum");
  const [freq, setFreq] = useState("auto");
  const [horizon, setHorizon] = useState(6);
  const selected = params.get("f") ?? list.data?.[0]?.id ?? null;

  useEffect(() => {
    if (!params.get("f") && list.data?.[0]) setParams({ f: list.data[0].id }, { replace: true });
  }, [list.data, params, setParams]);

  const run = useAction(
    () => api.createForecast(ds.id, { date_column: dateCol, value_column: valueCol === ROWS ? null : valueCol, agg: valueCol === ROWS ? "count" : agg, freq, horizon }),
    { invalidate: [keys.forecasts(ds.id), ["overview"]], success: "Forecast ready", onSuccess: (f) => setParams({ f: f.id }, { replace: true }) },
  );

  if (dateCols.length === 0)
    return (
      <div>
        <PageHeader title="Forecast" description="Project your metrics into the future." />
        <EmptyState icon={CalendarClock} title="No date column found" description="Forecasting needs a column with dates (like order_date). Upload a dataset with dates to use this feature." />
      </div>
    );

  return (
    <div>
      <PageHeader title="Forecast" description="Project a metric forward. We back-test several methods on your own history and use the most accurate." />
      <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
        <div className="space-y-4">
          <Panel title="New forecast">
            <div className="space-y-3">
              <Field label="Date column">
                <Select value={dateCol} onValueChange={setDateCol}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {dateCols.map((c) => (
                      <SelectItem key={c.name} value={c.name}>
                        {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="What to forecast">
                <Select value={valueCol} onValueChange={setValueCol}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ROWS}>Number of rows (e.g. orders)</SelectItem>
                    {numCols.map((c) => (
                      <SelectItem key={c.name} value={c.name}>
                        {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              {valueCol !== ROWS && (
                <Field label="Combine values per period by">
                  <Select value={agg} onValueChange={setAgg}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="sum">Total (sum)</SelectItem>
                      <SelectItem value="mean">Average</SelectItem>
                      <SelectItem value="median">Median</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
              )}
              <div className="grid grid-cols-2 gap-3">
                <Field label="Frequency">
                  <Select value={freq} onValueChange={setFreq}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {FREQS.map(([v, l]) => (
                        <SelectItem key={v} value={v}>
                          {l}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
                <Field label="Periods ahead">
                  <Input type="number" min={1} max={60} value={horizon} onChange={(e) => setHorizon(Math.max(1, Math.min(60, Number(e.target.value) || 1)))} />
                </Field>
              </div>
              <Button className="w-full" onClick={() => run.mutate(undefined)} disabled={run.isPending || !dateCol}>
                {run.isPending ? <Loader2 className="animate-spin" /> : <TrendingUp />} Run forecast
              </Button>
            </div>
          </Panel>
          {list.data && list.data.length > 0 && (
            <Panel title="Saved forecasts" bodyClassName="p-1.5">
              <ul className="space-y-0.5">
                {list.data.map((f) => (
                  <li key={f.id}>
                    <button
                      onClick={() => setParams({ f: f.id }, { replace: true })}
                      className={cn("w-full rounded-md px-3 py-2 text-left transition-colors hover:bg-muted", selected === f.id && "bg-accent text-accent-foreground")}
                    >
                      <div className="truncate text-sm font-medium">{f.value_column || "Row count"}</div>
                      <div className="truncate text-xs text-muted-foreground">
                        {f.horizon} {f.summary.period}s · {f.metrics.accuracy_pct != null ? `${f.metrics.accuracy_pct}% accurate` : f.method}
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
        <div className="min-w-0">
          {list.isLoading ? (
            <Skeleton className="h-96" />
          ) : selected ? (
            <ForecastView key={selected} id={selected} />
          ) : (
            <EmptyState icon={TrendingUp} title="No forecasts yet" description="Pick a metric and run your first forecast — it takes a couple of seconds." />
          )}
        </div>
      </div>
    </div>
  );
}
