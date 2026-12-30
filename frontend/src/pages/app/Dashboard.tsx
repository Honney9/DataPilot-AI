import { Link } from "react-router-dom";
import { ArrowRight, Database, FileText, Rows3, Target, TrendingUp, Upload } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { useOverview } from "@/lib/queries";
import { compact, relativeTime } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { ErrorState, PageHeader, PageSkeleton, Panel, QualityRing, StatTile, StatusBadge } from "@/components/common";
import { SampleDatasets } from "@/components/SampleDatasets";
import { useUpload } from "@/components/layout/UploadDialog";

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

export default function Dashboard() {
  const { user } = useAuth();
  const { data, isLoading, error, refetch } = useOverview();
  const upload = useUpload();

  if (isLoading) return <PageSkeleton />;
  if (error || !data) return <ErrorState error={error} onRetry={refetch} />;

  const first = user?.name.split(" ")[0];
  const empty = data.counts.datasets === 0;

  return (
    <div className="space-y-8">
      <PageHeader
        title={`${greeting()}, ${first}`}
        description={empty ? "Let's get your first dataset in. It takes less than a minute." : "Here's what's happening across your workspace."}
        actions={
          <Button onClick={upload.open}>
            <Upload /> Upload dataset
          </Button>
        }
      />

      {empty ? (
        <div className="space-y-6">
          <Panel title="Get started" description="Upload your own spreadsheet, or explore DataPilot with a ready-made sample.">
            <div className="grid gap-6 lg:grid-cols-[1fr_1.4fr]">
              <button
                onClick={upload.open}
                className="flex flex-col items-center justify-center rounded-lg border-2 border-dashed px-6 py-10 text-center transition-colors hover:border-primary/50 hover:bg-muted/40"
              >
                <Upload className="mb-3 h-7 w-7 text-muted-foreground" />
                <span className="text-sm font-medium">Upload your data</span>
                <span className="mt-1 text-xs text-muted-foreground">CSV or Excel — sales, customers, inventory…</span>
              </button>
              <div>
                <div className="mb-3 text-xs font-medium uppercase tracking-wider text-muted-foreground">Or try a sample</div>
                <SampleDatasets compact />
              </div>
            </div>
          </Panel>
          <div className="grid gap-4 md:grid-cols-3">
            {[
              ["1", "Upload", "We clean and profile your data automatically."],
              ["2", "Understand", "See trends, drivers and anomalies in plain English."],
              ["3", "Predict", "Train a model or forecast, then test what-if scenarios."],
            ].map(([n, t, d]) => (
              <div key={n} className="rounded-lg border p-4">
                <div className="text-xs font-semibold text-primary">Step {n}</div>
                <div className="mt-1 text-sm font-semibold">{t}</div>
                <div className="mt-1 text-xs text-muted-foreground">{d}</div>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <StatTile label="Datasets" value={data.counts.datasets} icon={Database} />
            <StatTile label="Rows analysed" value={compact(data.total_rows)} icon={Rows3} />
            <StatTile label="Prediction models" value={data.counts.models} icon={Target} />
            <StatTile label="Forecasts" value={data.counts.forecasts} icon={TrendingUp} />
          </div>

          <div className="grid gap-6 lg:grid-cols-[1.6fr_1fr]">
            <Panel
              title="Recent datasets"
              actions={
                <Button asChild variant="ghost" size="sm">
                  <Link to="/app/datasets">
                    View all <ArrowRight />
                  </Link>
                </Button>
              }
              bodyClassName="p-0"
            >
              <ul className="divide-y">
                {data.recent_datasets.map((d) => (
                  <li key={d.id}>
                    <Link to={`/app/datasets/${d.id}`} className="flex items-center gap-4 px-5 py-3 transition-colors hover:bg-muted/50">
                      <QualityRing score={d.quality_score} size={40} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">{d.name}</div>
                        <div className="text-xs text-muted-foreground">
                          {d.rows.toLocaleString()} rows · {d.columns} columns · {relativeTime(d.created_at)}
                        </div>
                      </div>
                      <ArrowRight className="h-4 w-4 text-muted-foreground" />
                    </Link>
                  </li>
                ))}
              </ul>
            </Panel>

            <Panel title="Recent activity" bodyClassName="p-0">
              {data.recent_models.length + data.recent_forecasts.length + data.recent_reports.length === 0 ? (
                <div className="px-5 py-8 text-center text-sm text-muted-foreground">
                  Train a model, run a forecast or create a report — it'll show up here.
                </div>
              ) : (
                <ul className="divide-y">
                  {[
                    ...data.recent_models.map((m) => ({
                      key: m.id,
                      icon: Target,
                      title: m.name,
                      sub: m.dataset_name,
                      to: `/app/datasets/${m.dataset_id}/predict?model=${m.id}`,
                      at: m.created_at,
                      status: m.status,
                    })),
                    ...data.recent_forecasts.map((f) => ({
                      key: f.id,
                      icon: TrendingUp,
                      title: `Forecast: ${f.value_column || "row count"}`,
                      sub: f.dataset_name,
                      to: `/app/datasets/${f.dataset_id}/forecast?f=${f.id}`,
                      at: f.created_at,
                      status: undefined,
                    })),
                    ...data.recent_reports.map((r) => ({
                      key: r.id,
                      icon: FileText,
                      title: r.title,
                      sub: r.dataset_name,
                      to: `/app/datasets/${r.dataset_id}/reports?r=${r.id}`,
                      at: r.created_at,
                      status: r.status,
                    })),
                  ]
                    .sort((a, b) => b.at.localeCompare(a.at))
                    .slice(0, 7)
                    .map((a) => (
                      <li key={a.key}>
                        <Link to={a.to} className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-muted/50">
                          <a.icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-sm">{a.title}</div>
                            <div className="truncate text-xs text-muted-foreground">
                              {a.sub} · {relativeTime(a.at)}
                            </div>
                          </div>
                          {a.status && a.status !== "succeeded" && <StatusBadge status={a.status} />}
                        </Link>
                      </li>
                    ))}
                </ul>
              )}
            </Panel>
          </div>
        </>
      )}
    </div>
  );
}
