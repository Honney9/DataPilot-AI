import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { AlertTriangle, CheckCircle2, Download, FileText, Lightbulb, Loader2, Plus, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { keys, useAction, useReport, useReports } from "@/lib/queries";
import { relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { EmptyState, ErrorState, Field, PageHeader, Panel, Skeleton, StatusBadge } from "@/components/common";
import { useCurrentDataset } from "@/components/layout/DatasetLayout";

function ReportView({ id }: { id: string }) {
  const ds = useCurrentDataset();
  const { data: r, isLoading, error, refetch } = useReport(id);
  const [downloading, setDownloading] = useState(false);
  const del = useAction(() => api.deleteReport(id), { invalidate: [keys.reports(ds.id), ["overview"]], success: "Report deleted" });

  if (isLoading) return <Skeleton className="h-[600px]" />;
  if (error || !r) return <ErrorState error={error} onRetry={refetch} />;
  if (r.status === "queued" || r.status === "running")
    return (
      <Panel>
        <div className="flex flex-col items-center py-16 text-center">
          <Loader2 className="mb-4 h-8 w-8 animate-spin text-primary" />
          <div className="font-semibold">Writing your report…</div>
          <p className="mt-1 text-sm text-muted-foreground">Gathering insights, models and forecasts, then laying out the PDF.</p>
        </div>
      </Panel>
    );
  if (r.status === "failed")
    return (
      <Panel>
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 text-destructive" />
          <div className="flex-1">
            <div className="font-semibold">Report failed</div>
            <p className="text-sm text-muted-foreground">{r.error}</p>
          </div>
          <Button variant="outline" size="sm" onClick={() => del.mutate(undefined)}>
            <Trash2 /> Remove
          </Button>
        </div>
      </Panel>
    );

  const c = r.content;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          onClick={async () => {
            setDownloading(true);
            try {
              await api.downloadReport(r.id);
            } finally {
              setDownloading(false);
            }
          }}
          disabled={downloading}
        >
          {downloading ? <Loader2 className="animate-spin" /> : <Download />} Download PDF
        </Button>
        <Button variant="ghost" size="icon" onClick={() => del.mutate(undefined)} aria-label="Delete report">
          <Trash2 />
        </Button>
      </div>
      <article className="mx-auto max-w-3xl rounded-lg border bg-card shadow-card">
        <div className="h-1 rounded-t-lg bg-primary" />
        <div className="p-6 sm:p-10">
          <div className="text-xs font-semibold uppercase tracking-wider text-primary">Business report</div>
          <h2 className="mt-2 text-2xl font-semibold tracking-tight">{c.title}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {c.dataset_name} · {new Date(c.generated_at).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}
          </p>
          <div className="mt-6 grid grid-cols-2 divide-x divide-y rounded-lg border sm:grid-cols-4 sm:divide-y-0">
            {c.kpis.map((k) => (
              <div key={k.label} className="p-3">
                <div className="text-[11px] uppercase tracking-wide text-muted-foreground">{k.label}</div>
                <div className="mt-0.5 text-lg font-semibold tabular">{k.value}</div>
              </div>
            ))}
          </div>
          <section className="mt-8">
            <h3 className="text-base font-semibold">Executive summary</h3>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{c.executive_summary}</p>
          </section>
          <section className="mt-8">
            <h3 className="text-base font-semibold">Key findings</h3>
            <ul className="mt-3 space-y-2.5">
              {c.key_findings.map((f, i) => (
                <li key={i} className="flex gap-2.5 text-sm">
                  <Lightbulb className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> <span className="text-muted-foreground">{f}</span>
                </li>
              ))}
            </ul>
          </section>
          <section className="mt-8">
            <h3 className="text-base font-semibold">Recommendations</h3>
            <ol className="mt-3 space-y-2.5">
              {c.recommendations.map((f, i) => (
                <li key={i} className="flex gap-2.5 text-sm">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-semibold text-primary">{i + 1}</span>
                  <span>{f}</span>
                </li>
              ))}
            </ol>
          </section>
          <section className="mt-8">
            <h3 className="text-base font-semibold">Limitations</h3>
            <ul className="mt-3 space-y-2">
              {c.risks.map((f, i) => (
                <li key={i} className="flex gap-2.5 text-sm text-muted-foreground">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" /> {f}
                </li>
              ))}
            </ul>
          </section>
          <p className="mt-10 border-t pt-4 text-xs text-muted-foreground">
            {c.narrative_source === "rules" ? "Narrative generated from rules" : "Narrative written by AI from computed facts"}. The PDF version also includes trend, segment, model and forecast charts.
          </p>
        </div>
      </article>
    </div>
  );
}

export default function Reports() {
  const ds = useCurrentDataset();
  const [params, setParams] = useSearchParams();
  const list = useReports(ds.id);
  const [title, setTitle] = useState("");
  const [models, setModels] = useState(true);
  const [forecasts, setForecasts] = useState(true);
  const selected = params.get("r") ?? list.data?.[0]?.id ?? null;

  useEffect(() => {
    if (!params.get("r") && list.data?.[0]) setParams({ r: list.data[0].id }, { replace: true });
  }, [list.data, params, setParams]);

  const create = useAction(() => api.createReport(ds.id, { title: title.trim() || undefined, include_models: models, include_forecasts: forecasts }), {
    invalidate: [keys.reports(ds.id), ["overview"]],
    onSuccess: (r) => {
      setTitle("");
      setParams({ r: r.id }, { replace: true });
    },
  });

  return (
    <div>
      <PageHeader title="Reports" description="A polished, shareable PDF that summarises what your data says — and what to do about it." />
      <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
        <div className="space-y-4">
          <Panel title="New report">
            <div className="space-y-4">
              <Field label="Title (optional)">
                <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={`${ds.name} — Business Report`} maxLength={255} />
              </Field>
              <label className="flex items-center justify-between gap-3 text-sm">
                Include prediction models <Switch checked={models} onCheckedChange={setModels} />
              </label>
              <label className="flex items-center justify-between gap-3 text-sm">
                Include forecasts <Switch checked={forecasts} onCheckedChange={setForecasts} />
              </label>
              <Button className="w-full" onClick={() => create.mutate(undefined)} disabled={create.isPending}>
                {create.isPending ? <Loader2 className="animate-spin" /> : <Plus />} Generate report
              </Button>
              <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" /> Tip: train a model and run a forecast first for a richer report.
              </p>
            </div>
          </Panel>
          {list.data && list.data.length > 0 && (
            <Panel title="Past reports" bodyClassName="p-1.5">
              <ul className="space-y-0.5">
                {list.data.map((r) => (
                  <li key={r.id}>
                    <button
                      onClick={() => setParams({ r: r.id }, { replace: true })}
                      className={cn("flex w-full items-center gap-2 rounded-md px-3 py-2 text-left transition-colors hover:bg-muted", selected === r.id && "bg-accent text-accent-foreground")}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">{r.title}</div>
                        <div className="text-xs text-muted-foreground">{relativeTime(r.created_at)}</div>
                      </div>
                      {r.status !== "succeeded" && <StatusBadge status={r.status} />}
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
            <ReportView key={selected} id={selected} />
          ) : (
            <EmptyState icon={FileText} title="No reports yet" description="Generate your first report to get an executive summary, key findings and recommendations." />
          )}
        </div>
      </div>
    </div>
  );
}
