import { Link } from "react-router-dom";
import { AlertTriangle, ArrowRight, Bot, CheckCircle2, Download, Lightbulb, Target, TrendingUp, Wand2 } from "lucide-react";
import { api, type ColumnProfile } from "@/lib/api";
import { compact, number, relativeTime } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { PageHeader, Panel, QualityRing, StatTile, TypeBadge } from "@/components/common";
import { MiniBars } from "@/components/charts/Chart";
import { SERIES } from "@/components/charts/theme";
import { useCurrentDataset } from "@/components/layout/DatasetLayout";

function Meter({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <div className="mb-1 flex justify-between text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-medium tabular">{value}%</span>
      </div>
      <div className="h-1.5 rounded-full bg-accent">
        <div className="h-full rounded-full bg-primary" style={{ width: `${value}%` }} />
      </div>
    </div>
  );
}

function ColumnCard({ c, rows }: { c: ColumnProfile; rows: number }) {
  return (
    <div className="flex flex-col rounded-lg border bg-card p-4 shadow-card">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 truncate text-sm font-medium" title={c.name}>
          {c.name}
        </div>
        <TypeBadge type={c.semantic_type} />
      </div>
      <div className="mt-3 flex-1">
        {c.semantic_type === "numeric" && c.histogram?.length ? (
          <>
            <MiniBars values={c.histogram.map((h) => h.count)} />
            <div className="mt-1 flex justify-between text-[10px] text-muted-foreground tabular">
              <span>{compact(c.min as number)}</span>
              <span>{compact(c.max as number)}</span>
            </div>
          </>
        ) : c.top_values?.length ? (
          <ul className="space-y-1">
            {c.top_values.slice(0, 3).map((t) => (
              <li key={t.value} className="text-xs">
                <div className="flex justify-between gap-2">
                  <span className="truncate">{t.value}</span>
                  <span className="text-muted-foreground tabular">{Math.round((t.count / rows) * 100)}%</span>
                </div>
                <div className="mt-0.5 h-1 rounded-full bg-accent">
                  <div className="h-full rounded-full" style={{ width: `${(t.count / rows) * 100}%`, background: SERIES[0] }} />
                </div>
              </li>
            ))}
          </ul>
        ) : c.semantic_type === "datetime" ? (
          <div className="text-xs text-muted-foreground">
            {String(c.min).slice(0, 10)} → {String(c.max).slice(0, 10)}
            <div className="mt-1">{c.span_days?.toLocaleString()} days of history</div>
          </div>
        ) : null}
      </div>
      <dl className="mt-3 grid grid-cols-3 gap-2 border-t pt-3 text-[11px]">
        <div>
          <dt className="text-muted-foreground">{c.semantic_type === "numeric" ? "Mean" : "Unique"}</dt>
          <dd className="font-medium tabular">{c.semantic_type === "numeric" ? compact(c.mean) : c.unique.toLocaleString()}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{c.semantic_type === "numeric" ? "Median" : "Type"}</dt>
          <dd className="truncate font-medium tabular">{c.semantic_type === "numeric" ? compact(c.median) : c.dtype}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Missing</dt>
          <dd className={`font-medium tabular ${c.missing ? "text-warning" : ""}`}>{c.missing_pct}%</dd>
        </div>
      </dl>
    </div>
  );
}

export default function Overview() {
  const ds = useCurrentDataset();
  const p = ds.profile;
  const q = p.quality;
  const hasDate = p.column_profiles.some((c) => c.semantic_type === "datetime");
  const base = `/app/datasets/${ds.id}`;
  const removed = ds.cleaning_log.find((s) => s.step === "drop_duplicates")?.affected ?? 0;
  const filled = ds.cleaning_log.filter((s) => s.step === "fill_missing").reduce((a, s) => a + s.affected, 0);

  const next = [
    { to: `${base}/insights`, icon: Lightbulb, title: "See insights", body: "Trends, drivers and anomalies, explained." },
    { to: `${base}/predict`, icon: Target, title: "Predict an outcome", body: "Train a model on any column in one click." },
    hasDate
      ? { to: `${base}/forecast`, icon: TrendingUp, title: "Forecast the future", body: "Project a metric forward with confidence ranges." }
      : { to: `${base}/explore`, icon: TrendingUp, title: "Build a chart", body: "Visualise any column against another." },
    { to: `${base}/assistant`, icon: Bot, title: "Ask a question", body: "Get answers in plain English." },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={ds.name}
        description={`${ds.original_filename} · added ${relativeTime(ds.created_at)}`}
        actions={
          <Button variant="outline" onClick={() => api.downloadDataset(ds.id, "clean")}>
            <Download /> Cleaned CSV
          </Button>
        }
      />

      {ds.sampled && (
        <div className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/5 p-3 text-sm">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
          This file was larger than the row limit, so a random sample of {p.rows.toLocaleString()} rows is being analysed.
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[1.1fr_2fr]">
        <Panel title="Data quality">
          <div className="flex items-center gap-5">
            <QualityRing score={q.score} size={84} />
            <div className="flex-1 space-y-3">
              <Meter label="Completeness" value={q.completeness} />
              <Meter label="Uniqueness" value={q.uniqueness} />
              <Meter label="Validity" value={q.validity} />
            </div>
          </div>
          <p className="mt-4 text-xs text-muted-foreground">
            {q.score >= 85
              ? "Your data is in great shape for analysis and modelling."
              : q.score >= 65
                ? "Usable, with a few gaps worth fixing for more reliable predictions."
                : "Significant gaps or duplicates — results may be less reliable."}
          </p>
        </Panel>
        <div className="grid grid-cols-2 gap-4">
          <StatTile label="Rows" value={p.rows.toLocaleString()} hint={removed ? `${removed.toLocaleString()} duplicates removed` : "No duplicates found"} />
          <StatTile label="Columns" value={p.columns} hint={Object.entries(p.type_counts).map(([k, v]) => `${v} ${k}`).join(" · ")} />
          <StatTile label="Missing cells" value={number(q.missing_cells)} hint={filled ? `${filled.toLocaleString()} values filled automatically` : "Nothing to fill"} />
          <StatTile label="Size in memory" value={`${compact(p.memory_kb)} KB`} hint={`${ds.file_ext.replace(".", "").toUpperCase()} upload`} />
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {next.map((n) => (
          <Link key={n.title} to={n.to} className="group rounded-lg border bg-card p-4 shadow-card transition-colors hover:border-primary/40">
            <n.icon className="h-4 w-4 text-primary" />
            <div className="mt-2 flex items-center gap-1 text-sm font-semibold">
              {n.title} <ArrowRight className="h-3.5 w-3.5 opacity-0 transition-opacity group-hover:opacity-100" />
            </div>
            <div className="mt-0.5 text-xs text-muted-foreground">{n.body}</div>
          </Link>
        ))}
      </div>

      <div>
        <h2 className="mb-3 text-sm font-semibold">Columns</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {p.column_profiles.map((c) => (
            <ColumnCard key={c.name} c={c} rows={p.rows} />
          ))}
        </div>
      </div>

      <Panel title="Cleaning log" description="Every automatic change, so you always know what happened to your data." bodyClassName="p-0">
        <ul className="divide-y">
          {ds.cleaning_log.map((s, i) => (
            <li key={i} className="flex items-start gap-3 px-5 py-2.5 text-sm">
              {s.step === "flag_outliers" ? (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              ) : s.step === "no_changes" ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />
              ) : (
                <Wand2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
              )}
              <div className="min-w-0">
                {s.column && <span className="mr-1.5 font-medium">{s.column}</span>}
                <span className="text-muted-foreground">{s.detail}</span>
              </div>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}
