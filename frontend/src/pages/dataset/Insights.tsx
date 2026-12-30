import { AlertTriangle, ArrowDownRight, ArrowUpRight, GitCompareArrows, Lightbulb, Minus, ShieldCheck, Users } from "lucide-react";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { InsightCard, Insights as InsightsT } from "@/lib/api";
import { useInsights } from "@/lib/queries";
import { compact, number, percent } from "@/lib/format";
import { cn } from "@/lib/utils";
import { ErrorState, PageHeader, PageSkeleton, Panel } from "@/components/common";
import { ChartBody, ChartTooltip } from "@/components/charts/Chart";
import { SERIES } from "@/components/charts/theme";
import { useCurrentDataset } from "@/components/layout/DatasetLayout";

const KIND_ICON = { trend: ArrowUpRight, segment: Users, correlation: GitCompareArrows, outlier: AlertTriangle, quality: ShieldCheck } as const;

function CardItem({ card }: { card: InsightCard }) {
  const Icon = card.kind === "trend" ? (card.tone === "negative" ? ArrowDownRight : card.tone === "positive" ? ArrowUpRight : Minus) : KIND_ICON[card.kind as keyof typeof KIND_ICON] ?? Lightbulb;
  const tone = {
    positive: "bg-success/10 text-success",
    negative: "bg-destructive/10 text-destructive",
    warning: "bg-warning/10 text-warning",
    neutral: "bg-accent text-accent-foreground",
  }[card.tone];
  return (
    <div className="flex gap-3 rounded-lg border bg-card p-4 shadow-card">
      <div className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-md", tone)}>
        <Icon className="h-4 w-4" />
      </div>
      <div className="min-w-0">
        <div className="text-sm font-semibold">{card.title}</div>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{card.body}</p>
      </div>
    </div>
  );
}

function Heatmap({ corr }: { corr: InsightsT["correlations"] }) {
  const n = corr.columns.length;
  if (n < 2) return <p className="text-sm text-muted-foreground">Needs at least two numeric columns.</p>;
  const fill = (v: number | null) => {
    if (v === null) return "var(--div-mid)";
    const pct = Math.round(Math.min(1, Math.abs(v)) * 100);
    return `color-mix(in oklab, ${v >= 0 ? "var(--div-pos)" : "var(--div-neg)"} ${pct}%, var(--div-mid))`;
  };
  return (
    <div className="overflow-x-auto">
      <table className="border-separate border-spacing-[2px] text-[11px]">
        <thead>
          <tr>
            <th />
            {corr.columns.map((c) => (
              <th key={c} className="h-24 w-10 align-bottom font-medium text-muted-foreground">
                <div className="mx-auto w-4 origin-bottom-left translate-x-3 -rotate-45 whitespace-nowrap text-left">{c}</div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {corr.matrix.map((row, i) => (
            <tr key={i}>
              <th className="whitespace-nowrap pr-2 text-right font-medium text-muted-foreground">{corr.columns[i]}</th>
              {row.map((v, j) => (
                <td
                  key={j}
                  title={`${corr.columns[i]} × ${corr.columns[j]}: ${v?.toFixed(2)}`}
                  className={cn("h-10 w-10 rounded-[3px] text-center tabular", v !== null && Math.abs(v) > 0.55 ? "text-white" : "text-foreground/80")}
                  style={{ background: fill(v) }}
                >
                  {i === j ? "" : v?.toFixed(1)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-3 flex items-center gap-2 text-[11px] text-muted-foreground">
        <span>−1 opposite</span>
        <span className="h-2 w-32 rounded-full" style={{ background: "linear-gradient(to right, var(--div-neg), var(--div-mid), var(--div-pos))" }} />
        <span>+1 together</span>
      </div>
    </div>
  );
}

export default function Insights() {
  const ds = useCurrentDataset();
  const { data, isLoading, error, refetch } = useInsights(ds.id);
  if (isLoading) return <PageSkeleton />;
  if (error || !data) return <ErrorState error={error} onRetry={refetch} />;

  return (
    <div className="space-y-6">
      <PageHeader title="Insights" description="What your data is saying, computed directly from every row — no guesswork." />

      <div className="grid gap-3 md:grid-cols-2">
        {data.cards.map((c) => (
          <CardItem key={c.id} card={c} />
        ))}
      </div>

      {data.trends && data.trends.series.length > 0 && (
        <Panel title="Trends over time" description={`Per ${data.trends.period}, using ${data.trends.date_column} — totals for amounts, averages for prices and rates`}>
          <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
            {data.trends.series.map((s) => (
              <div key={s.metric}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-sm font-medium">{s.metric}</span>
                  <span
                    className={cn(
                      "flex items-center gap-0.5 text-xs font-medium tabular",
                      s.direction === "up" ? "text-success" : s.direction === "down" ? "text-destructive" : "text-muted-foreground",
                    )}
                  >
                    {s.direction === "up" ? <ArrowUpRight className="h-3.5 w-3.5" /> : s.direction === "down" ? <ArrowDownRight className="h-3.5 w-3.5" /> : <Minus className="h-3.5 w-3.5" />}
                    {percent(s.slope_pct_of_mean, 1, true)} / {data.trends!.period}
                  </span>
                </div>
                <div className="text-xl font-semibold tabular">{compact(s.last_value)}</div>
                <div className="text-xs text-muted-foreground">
                  latest {data.trends!.period}
                  {s.last_change_pct !== null && ` · ${percent(s.last_change_pct, 1, true)} vs previous`}
                </div>
                <div className="mt-2 h-24">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={s.points} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
                      <XAxis dataKey="date" hide />
                      <YAxis hide domain={["auto", "auto"]} />
                      <Tooltip content={<ChartTooltip />} />
                      <Area type="monotone" dataKey="value" name={s.metric} stroke={SERIES[0]} strokeWidth={2} fill={SERIES[0]} fillOpacity={0.1} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>
            ))}
          </div>
        </Panel>
      )}

      {data.segments.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-2">
          {data.segments.slice(0, 4).map((s) => (
            <Panel
              key={`${s.dimension}-${s.metric}`}
              title={`Average ${s.metric} by ${s.dimension}`}
              description={`${percent(s.spread_pct, 0)} spread between best and worst · overall average ${compact(s.overall_mean)}`}
            >
              <ChartBody
                horizontal
                height={Math.max(140, Math.min(s.groups.length, 12) * 30 + 30)}
                spec={{
                  id: `seg-${s.dimension}-${s.metric}`,
                  title: "",
                  type: "bar",
                  x: "value",
                  y: "mean",
                  data: s.groups.map((g) => ({ value: g.value, mean: g.mean })),
                }}
              />
            </Panel>
          ))}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
        <Panel title="How numbers move together" description="Correlation between numeric columns (−1 to +1).">
          <Heatmap corr={data.correlations} />
        </Panel>
        <Panel title="Unusual values" description="Rows far outside the typical range (IQR method). They're kept — review them.">
          {data.outliers.length === 0 ? (
            <p className="text-sm text-muted-foreground">No unusual values detected.</p>
          ) : (
            <ul className="space-y-2.5">
              {data.outliers.slice(0, 10).map((o) => (
                <li key={o.column}>
                  <div className="flex justify-between text-sm">
                    <span className="truncate font-medium">{o.column}</span>
                    <span className="text-muted-foreground tabular">
                      {o.count.toLocaleString()} rows · {percent(o.pct)}
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 rounded-full bg-accent">
                    <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, o.pct * 4)}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      {data.stats.length > 0 && (
        <Panel title="Summary statistics" bodyClassName="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b">
                  {["Column", "Mean", "Median", "Std dev", "Min", "Max", "Total"].map((h, i) => (
                    <th key={h} className={cn("px-4 py-2.5 font-medium", i ? "text-right" : "text-left")}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.stats.map((s) => (
                  <tr key={s.name} className="border-b last:border-0">
                    <td className="px-4 py-2 font-medium">{s.name}</td>
                    {[s.mean, s.median, s.std, s.min, s.max, s.sum].map((v, i) => (
                      <td key={i} className="px-4 py-2 text-right tabular">
                        {Math.abs(v ?? 0) >= 1e5 ? compact(v) : number(v)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  );
}
