import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertTriangle, ChevronDown, Loader2, Play, SlidersHorizontal, Target, Trash2, Trophy } from "lucide-react";
import { api, type ModelDetail, type Prediction } from "@/lib/api";
import { keys, useAction, useModel, useModels, useTargets } from "@/lib/queries";
import { compact, number, ratioPct, relativeTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EmptyState, ErrorState, Field, PageHeader, Panel, Skeleton, StatTile, StatusBadge } from "@/components/common";
import { ChartBody, ChartTooltip } from "@/components/charts/Chart";
import { GRID, SERIES, SURFACE, axisProps } from "@/components/charts/theme";
import { FeatureInput } from "@/components/FeatureInput";
import { useCurrentDataset } from "@/components/layout/DatasetLayout";
import { CartesianGrid, ReferenceLine, ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis } from "recharts";

function TrainPanel({ onTrained }: { onTrained: (id: string) => void }) {
  const ds = useCurrentDataset();
  const targets = useTargets(ds.id);
  const [target, setTarget] = useState("");
  const [features, setFeatures] = useState<string[] | null>(null);
  const t = targets.data?.find((x) => x.column === target);
  const candidates = ds.profile.column_profiles.filter((c) => c.name !== target && !["id", "text", "empty"].includes(c.semantic_type));
  const train = useAction(() => api.trainModel(ds.id, { target, features: features ?? undefined }), {
    invalidate: [keys.models(ds.id), ["overview"]],
    success: "Training started",
    onSuccess: (m) => onTrained(m.id),
  });

  return (
    <Panel title="Train a prediction model" description="Pick the outcome you want to predict. We'll test several algorithms and keep the best.">
      <div className="space-y-4">
        <Field label="What do you want to predict?">
          <Select
            value={target}
            onValueChange={(v) => {
              setTarget(v);
              setFeatures(null);
            }}
          >
            <SelectTrigger>
              <SelectValue placeholder={targets.isLoading ? "Loading…" : "Choose a column"} />
            </SelectTrigger>
            <SelectContent>
              {targets.data?.map((x) => (
                <SelectItem key={x.column} value={x.column}>
                  {x.column}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        {t && (
          <div className="rounded-md bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
            {t.task === "classification" ? (
              <>
                <span className="font-medium text-foreground">Classification</span> — predicts which of {t.unique} categories a row falls into, with a probability.
              </>
            ) : (
              <>
                <span className="font-medium text-foreground">Regression</span> — predicts a number, with an expected range.
              </>
            )}
          </div>
        )}
        {target && (
          <Collapsible>
            <CollapsibleTrigger className="group flex w-full items-center justify-between text-xs font-medium text-muted-foreground hover:text-foreground">
              Inputs: {features ? `${features.length} selected` : "all suitable columns"}
              <ChevronDown className="h-3.5 w-3.5 transition-transform group-data-[state=open]:rotate-180" />
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div className="mt-2 max-h-56 space-y-1.5 overflow-y-auto rounded-md border p-2">
                {candidates.map((c) => {
                  const on = features ? features.includes(c.name) : true;
                  return (
                    <label key={c.name} className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={on}
                        onCheckedChange={(v) => {
                          const cur = features ?? candidates.map((x) => x.name);
                          setFeatures(v ? [...cur, c.name] : cur.filter((n) => n !== c.name));
                        }}
                      />
                      <span className="truncate">{c.name}</span>
                    </label>
                  );
                })}
              </div>
              <p className="mt-1.5 text-xs text-muted-foreground">Untick columns that are only known after the outcome (e.g. "refund issued" when predicting churn).</p>
            </CollapsibleContent>
          </Collapsible>
        )}
        <Button className="w-full" disabled={!target || train.isPending || (features !== null && features.length === 0)} onClick={() => train.mutate(undefined)}>
          {train.isPending ? <Loader2 className="animate-spin" /> : <Play />} Train model
        </Button>
      </div>
    </Panel>
  );
}

function Metrics({ m }: { m: ModelDetail }) {
  const k = m.metrics;
  if (m.task === "classification") {
    const lift = (k.accuracy ?? 0) - (k.baseline_accuracy ?? 0);
    return (
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Accuracy" value={ratioPct(k.accuracy)} hint={`${lift >= 0 ? "+" : ""}${(lift * 100).toFixed(1)} pts vs always guessing the most common answer`} tone={lift > 0.02 ? "positive" : "neutral"} />
        <StatTile label="F1 score" value={number(k.f1, 3)} hint="Balance of precision and recall (0–1)" />
        <StatTile label="Precision" value={ratioPct(k.precision)} hint="When it predicts a class, how often it's right" />
        {k.roc_auc != null ? <StatTile label="ROC AUC" value={number(k.roc_auc, 3)} hint="Ranking quality (0.5 = random, 1 = perfect)" /> : <StatTile label="Recall" value={ratioPct(k.recall)} hint="Share of each class it finds" />}
      </div>
    );
  }
  const relErr = k.target_mean ? ((k.mae ?? 0) / Math.abs(k.target_mean)) * 100 : null;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <StatTile label="R² score" value={number(k.r2, 3)} hint={`Explains ${ratioPct(Math.max(0, k.r2 ?? 0), 0)} of the variation`} tone={(k.r2 ?? 0) > 0.5 ? "positive" : "neutral"} />
      <StatTile label="Typical error (MAE)" value={`±${compact(k.mae)}`} hint={relErr !== null ? `${relErr.toFixed(1)}% of the average ${m.target}` : undefined} />
      <StatTile label="RMSE" value={compact(k.rmse)} hint="Penalises large misses more" />
      <StatTile label="MAPE" value={k.mape != null ? `${number(k.mape)}%` : "—"} hint="Average % error" />
    </div>
  );
}

function ConfusionMatrix({ labels, matrix }: { labels: string[]; matrix: number[][] }) {
  const max = Math.max(...matrix.flat(), 1);
  return (
    <div className="overflow-x-auto">
      <table className="border-separate border-spacing-[2px] text-xs">
        <thead>
          <tr>
            <th className="pr-2 text-right text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Actual ↓ / Predicted →</th>
            {labels.map((l) => (
              <th key={l} className="min-w-16 px-2 pb-1 font-medium text-muted-foreground">
                {l}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {matrix.map((row, i) => (
            <tr key={i}>
              <th className="pr-2 text-right font-medium text-muted-foreground">{labels[i]}</th>
              {row.map((v, j) => {
                const t = v / max;
                return (
                  <td
                    key={j}
                    className={cn("h-11 rounded-[3px] text-center font-medium tabular", t > 0.5 ? "text-white" : "text-foreground")}
                    style={{ background: `color-mix(in oklab, ${SERIES[0]} ${Math.round(12 + t * 88)}%, var(--chart-surface))` }}
                    title={`Actual ${labels[i]}, predicted ${labels[j]}: ${v}`}
                  >
                    {v}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-muted-foreground">Diagonal cells are correct predictions on held-out test data.</p>
    </div>
  );
}

function ActualVsPredicted({ points, target }: { points: { actual: number; predicted: number }[]; target: string }) {
  const all = points.flatMap((p) => [p.actual, p.predicted]);
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  return (
    <div className="h-72">
      <ResponsiveContainer width="100%" height="100%">
        <ScatterChart margin={{ top: 8, right: 12, left: 0, bottom: 8 }}>
          <CartesianGrid stroke={GRID} />
          <XAxis dataKey="actual" type="number" name={`Actual ${target}`} domain={[lo, hi]} {...axisProps} tickFormatter={(v) => compact(v)} />
          <YAxis dataKey="predicted" type="number" name={`Predicted ${target}`} domain={[lo, hi]} {...axisProps} tickFormatter={(v) => compact(v)} width={52} />
          <ReferenceLine segment={[{ x: lo, y: lo }, { x: hi, y: hi }]} stroke="var(--chart-axis)" strokeDasharray="4 4" />
          <Tooltip content={<ChartTooltip />} />
          <Scatter data={points} fill={SERIES[0]} fillOpacity={0.65} stroke={SURFACE} strokeWidth={1} />
        </ScatterChart>
      </ResponsiveContainer>
    </div>
  );
}

function PredictForm({ m }: { m: ModelDetail }) {
  const ordered = useMemo(() => {
    const rank = Object.fromEntries(m.feature_importance.map((f, i) => [f.feature, i]));
    return [...m.feature_schema].sort((a, b) => (rank[a.name] ?? 99) - (rank[b.name] ?? 99));
  }, [m]);
  const [values, setValues] = useState<Record<string, unknown>>(() => Object.fromEntries(m.feature_schema.map((f) => [f.name, f.default])));
  const [showAll, setShowAll] = useState(false);
  const [result, setResult] = useState<Prediction | null>(null);
  const predict = useAction(() => api.predict(m.id, values), { onSuccess: setResult });
  const visible = showAll ? ordered : ordered.slice(0, 6);

  return (
    <Panel title="Make a prediction" description="Fill in what you know — anything left unchanged uses a typical value.">
      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <div>
          <div className="grid gap-3 sm:grid-cols-2">
            {visible.map((f) => (
              <Field key={f.name} label={f.name}>
                <FeatureInput field={f} value={values[f.name]} onChange={(v) => setValues((s) => ({ ...s, [f.name]: v }))} />
              </Field>
            ))}
          </div>
          {ordered.length > 6 && (
            <button className="mt-3 text-xs font-medium text-primary hover:underline" onClick={() => setShowAll((v) => !v)}>
              {showAll ? "Show fewer inputs" : `Show all ${ordered.length} inputs`}
            </button>
          )}
          <div className="mt-4">
            <Button onClick={() => predict.mutate(undefined)} disabled={predict.isPending}>
              {predict.isPending ? <Loader2 className="animate-spin" /> : <Target />} Predict {m.target}
            </Button>
          </div>
        </div>
        <div className="rounded-lg border bg-muted/30 p-5">
          {!result ? (
            <div className="flex h-full flex-col items-center justify-center py-6 text-center text-sm text-muted-foreground">
              <Target className="mb-2 h-6 w-6" />
              The prediction will appear here.
            </div>
          ) : (
            <div>
              <div className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Predicted {m.target}</div>
              <div className="mt-1 text-3xl font-semibold tracking-tight tabular">{typeof result.prediction === "number" ? compact(result.prediction, 2) : result.prediction}</div>
              {result.lower !== undefined && (
                <div className="mt-1 text-sm text-muted-foreground tabular">
                  Likely between {compact(result.lower, 2)} and {compact(result.upper, 2)}
                </div>
              )}
              {result.probabilities && (
                <ul className="mt-4 space-y-2">
                  {Object.entries(result.probabilities)
                    .slice(0, 6)
                    .map(([k, p]) => (
                      <li key={k}>
                        <div className="flex justify-between text-xs">
                          <span className="truncate">{k}</span>
                          <span className="font-medium tabular">{(p * 100).toFixed(1)}%</span>
                        </div>
                        <div className="mt-1 h-1.5 rounded-full bg-accent">
                          <div className="h-full rounded-full" style={{ width: `${p * 100}%`, background: SERIES[0] }} />
                        </div>
                      </li>
                    ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </div>
    </Panel>
  );
}

function ModelView({ id }: { id: string }) {
  const ds = useCurrentDataset();
  const { data: m, isLoading, error, refetch } = useModel(id);
  const del = useAction(() => api.deleteModel(id), { invalidate: [keys.models(ds.id), ["overview"]], success: "Model deleted" });

  if (isLoading) return <Skeleton className="h-96" />;
  if (error || !m) return <ErrorState error={error} onRetry={refetch} />;
  if (m.status === "queued" || m.status === "running")
    return (
      <Panel>
        <div className="flex flex-col items-center py-14 text-center">
          <Loader2 className="mb-4 h-8 w-8 animate-spin text-primary" />
          <div className="font-semibold">Training models to predict {m.target}…</div>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">We're cross-validating three algorithms on your data. This usually takes 10–60 seconds.</p>
        </div>
      </Panel>
    );
  if (m.status === "failed")
    return (
      <Panel>
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
          <div className="flex-1">
            <div className="font-semibold">Training failed</div>
            <p className="mt-1 text-sm text-muted-foreground">{m.error}</p>
          </div>
          <Button variant="outline" size="sm" onClick={() => del.mutate(undefined)}>
            <Trash2 /> Remove
          </Button>
        </div>
      </Panel>
    );

  const importance = m.feature_importance.slice(0, 10).map((f) => ({ feature: f.feature, importance: Math.round(f.importance * 1000) / 10 }));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-semibold">{m.name}</h2>
            <StatusBadge status={m.status} />
          </div>
          <p className="text-sm text-muted-foreground">
            {m.best_algorithm} · {m.task} · trained on {m.diagnostics.train_rows.toLocaleString()} rows, tested on {m.diagnostics.test_rows.toLocaleString()} · {relativeTime(m.created_at)}
          </p>
        </div>
        <div className="flex gap-2">
          <Button asChild variant="outline" size="sm">
            <Link to={`/app/datasets/${ds.id}/simulate?model=${m.id}`}>
              <SlidersHorizontal /> What-if
            </Link>
          </Button>
          <Button variant="ghost" size="sm" onClick={() => del.mutate(undefined)} aria-label="Delete model">
            <Trash2 />
          </Button>
        </div>
      </div>

      {m.diagnostics.warnings.length > 0 && (
        <div className="space-y-2">
          {m.diagnostics.warnings.map((w) => (
            <div key={w} className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/5 p-3 text-sm">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" /> {w}
            </div>
          ))}
        </div>
      )}

      <Metrics m={m} />

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title={`What drives ${m.target}`} description="Share of the model's predictive power from each input (permutation importance).">
          <ChartBody horizontal height={Math.max(140, importance.length * 30 + 30)} spec={{ id: "imp", title: "", type: "bar", x: "feature", y: "importance", data: importance }} />
        </Panel>
        <Panel title={m.task === "classification" ? "Where it gets it right" : "Predicted vs actual"} description={m.task === "regression" ? "Points on the dashed line are perfect predictions." : undefined}>
          {m.diagnostics.confusion_matrix ? (
            <ConfusionMatrix {...m.diagnostics.confusion_matrix} />
          ) : m.diagnostics.actual_vs_predicted ? (
            <ActualVsPredicted points={m.diagnostics.actual_vs_predicted} target={m.target} />
          ) : null}
        </Panel>
      </div>

      <Panel title="Algorithm comparison" description={`${m.diagnostics.cv_folds}-fold cross-validation, ${m.task === "classification" ? "weighted F1" : "R²"} (higher is better).`} bodyClassName="p-0">
        <table className="w-full text-sm">
          <tbody>
            {m.leaderboard.map((r) => (
              <tr key={r.algorithm} className="border-b last:border-0">
                <td className="w-10 px-4 py-2.5 text-muted-foreground tabular">{r.rank}</td>
                <td className="px-2 py-2.5 font-medium">
                  <span className="inline-flex items-center gap-1.5">
                    {r.rank === 1 && <Trophy className="h-3.5 w-3.5 text-warning" />}
                    {r.algorithm}
                  </span>
                </td>
                <td className="px-4 py-2.5 text-right tabular">{r.score != null ? number(r.score, 3) : <span className="text-destructive">failed</span>}</td>
                <td className="hidden px-4 py-2.5 text-right text-muted-foreground tabular sm:table-cell">{r.std != null ? `± ${number(r.std, 3)}` : ""}</td>
                <td className="hidden px-4 py-2.5 text-right text-muted-foreground tabular sm:table-cell">{r.seconds != null ? `${r.seconds}s` : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>

      <PredictForm key={m.id} m={m} />
    </div>
  );
}

export default function Predict() {
  const ds = useCurrentDataset();
  const [params, setParams] = useSearchParams();
  const models = useModels(ds.id);
  const selected = params.get("model") ?? models.data?.[0]?.id ?? null;
  const select = (id: string) => setParams({ model: id }, { replace: true });

  useEffect(() => {
    if (!params.get("model") && models.data?.[0]) setParams({ model: models.data[0].id }, { replace: true });
  }, [models.data, params, setParams]);

  return (
    <div>
      <PageHeader title="Predict" description="Train machine-learning models on any outcome in your data — then use them to score new cases." />
      <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
        <div className="space-y-4">
          <TrainPanel onTrained={select} />
          {models.data && models.data.length > 0 && (
            <Panel title="Your models" bodyClassName="p-1.5">
              <ul className="space-y-0.5">
                {models.data.map((m) => (
                  <li key={m.id}>
                    <button
                      onClick={() => select(m.id)}
                      className={cn("flex w-full items-center gap-2 rounded-md px-3 py-2 text-left transition-colors hover:bg-muted", selected === m.id && "bg-accent text-accent-foreground")}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">{m.target}</div>
                        <div className="truncate text-xs text-muted-foreground">
                          {m.status === "succeeded" ? `${m.best_algorithm} · ${m.task === "classification" ? ratioPct(m.metrics.accuracy, 0) + " acc." : "R² " + number(m.metrics.r2, 2)}` : relativeTime(m.created_at)}
                        </div>
                      </div>
                      {m.status !== "succeeded" && <StatusBadge status={m.status} />}
                    </button>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
        <div className="min-w-0">
          {models.isLoading ? (
            <Skeleton className="h-96" />
          ) : selected ? (
            <ModelView key={selected} id={selected} />
          ) : (
            <EmptyState icon={Target} title="No models yet" description="Choose an outcome on the left and train your first model. It only takes a few seconds." />
          )}
        </div>
      </div>
    </div>
  );
}
