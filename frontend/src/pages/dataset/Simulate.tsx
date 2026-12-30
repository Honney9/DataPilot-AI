import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowDownRight, ArrowUpRight, Loader2, RotateCcw, SlidersHorizontal } from "lucide-react";
import { api, type FeatureField, type ModelDetail, type WhatIf } from "@/lib/api";
import { useModel, useModels } from "@/lib/queries";
import { compact } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EmptyState, ErrorState, Field, PageHeader, Panel, Skeleton } from "@/components/common";
import { ChartBody, ChartTooltip } from "@/components/charts/Chart";
import { AXIS, GRID, SERIES, SURFACE, axisProps } from "@/components/charts/theme";
import { FeatureInput } from "@/components/FeatureInput";
import { useCurrentDataset } from "@/components/layout/DatasetLayout";

function useDebounced<T>(value: T, ms = 350) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function fmtScore(task: string, v: number) {
  return task === "classification" ? `${(v * 100).toFixed(1)}%` : compact(v, 2);
}

function SensitivityChart({ curve, task }: { curve: WhatIf["sensitivity"][number]; task: string }) {
  const data = curve.points.map((p) => ({ value: p.value, score: task === "classification" ? Math.round(p.score * 1000) / 10 : p.score }));
  if (curve.type === "categorical") {
    return <ChartBody horizontal height={Math.max(120, data.length * 26 + 30)} spec={{ id: curve.feature, title: "", type: "bar", x: "value", y: "score", data }} />;
  }
  return (
    <div className="h-40">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={GRID} vertical={false} />
          <XAxis dataKey="value" type="number" domain={["dataMin", "dataMax"]} {...axisProps} tickFormatter={(v) => compact(v)} />
          <YAxis {...axisProps} width={44} tickFormatter={(v) => (task === "classification" ? `${v}%` : compact(v))} domain={["auto", "auto"]} />
          <Tooltip content={<ChartTooltip />} cursor={{ stroke: AXIS }} />
          {typeof curve.current === "number" && <ReferenceLine x={curve.current} stroke={AXIS} strokeDasharray="3 3" />}
          <Line type="monotone" dataKey="score" name="Predicted" stroke={SERIES[0]} strokeWidth={2} dot={false} activeDot={{ r: 4, stroke: SURFACE, strokeWidth: 2 }} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

function Simulator({ m }: { m: ModelDetail }) {
  const defaults = useMemo(() => Object.fromEntries(m.feature_schema.map((f) => [f.name, f.default])), [m]);
  const [scenario, setScenario] = useState<Record<string, unknown>>(defaults);
  const [targetClass, setTargetClass] = useState<string | null>(null);
  const debounced = useDebounced(scenario);
  const q = useQuery({
    queryKey: ["whatif", m.id, debounced, targetClass],
    queryFn: () => api.whatif(m.id, debounced, targetClass),
    placeholderData: keepPreviousData,
  });
  const r = q.data;

  const schema = Object.fromEntries(m.feature_schema.map((f) => [f.name, f])) as Record<string, FeatureField>;
  const drivers = m.feature_importance.map((f) => f.feature).filter((f) => schema[f]);
  const levers = drivers.slice(0, 8);
  const classes = m.diagnostics.confusion_matrix?.labels ?? [];
  const delta = r ? r.result.score - r.baseline.score : 0;

  return (
    <div className="grid gap-6 xl:grid-cols-[380px_1fr]">
      <Panel
        title="Scenario"
        description="Adjust the biggest drivers. Everything else stays at typical values."
        actions={
          <Button variant="ghost" size="sm" onClick={() => setScenario(defaults)}>
            <RotateCcw /> Reset
          </Button>
        }
      >
        <div className="space-y-4">
          {m.task === "classification" && classes.length > 0 && (
            <Field label="Show probability of">
              <Select value={targetClass ?? r?.target_class ?? ""} onValueChange={setTargetClass}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {classes.map((c) => (
                    <SelectItem key={c} value={c}>
                      {m.target} = {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
          {levers.map((name) => (
            <Field key={name} label={name}>
              <FeatureInput slider field={schema[name]} value={scenario[name]} onChange={(v) => setScenario((s) => ({ ...s, [name]: v }))} />
            </Field>
          ))}
        </div>
      </Panel>

      <div className="space-y-4">
        <Panel>
          {!r ? (
            <Skeleton className="h-28" />
          ) : (
            <div className="grid gap-6 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
              <div>
                <div className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  {m.task === "classification" ? `Chance of ${m.target} = ${r.target_class}` : `Predicted ${m.target}`}
                </div>
                <div className="mt-1 flex items-center gap-2 text-4xl font-semibold tracking-tight tabular">
                  {fmtScore(m.task!, r.result.score)}
                  {q.isFetching && <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />}
                </div>
                {r.result.lower !== undefined && (
                  <div className="text-sm text-muted-foreground tabular">
                    Range {compact(r.result.lower, 2)} – {compact(r.result.upper, 2)}
                  </div>
                )}
                {m.task === "classification" && <div className="text-sm text-muted-foreground">Most likely outcome: {String(r.result.prediction)}</div>}
              </div>
              <div className="hidden h-14 w-px bg-border sm:block" />
              <div>
                <div className="text-xs font-medium uppercase tracking-wider text-muted-foreground">vs a typical case</div>
                <div className="mt-1 text-lg font-medium tabular text-muted-foreground">{fmtScore(m.task!, r.baseline.score)}</div>
                <div className={cn("mt-0.5 flex items-center gap-1 text-sm font-medium tabular", delta > 0 ? "text-success" : delta < 0 ? "text-destructive" : "text-muted-foreground")}>
                  {delta > 0 ? <ArrowUpRight className="h-4 w-4" /> : delta < 0 ? <ArrowDownRight className="h-4 w-4" /> : null}
                  {delta === 0 ? "No change" : m.task === "classification" ? `${delta > 0 ? "+" : ""}${(delta * 100).toFixed(1)} pts` : `${delta > 0 ? "+" : ""}${compact(delta, 2)}`}
                </div>
              </div>
            </div>
          )}
        </Panel>

        {q.error && <ErrorState error={q.error} onRetry={q.refetch} />}

        {r && (
          <div className="grid gap-4 md:grid-cols-2">
            {r.sensitivity.map((c) => (
              <Panel key={c.feature} title={`If ${c.feature} changes…`} description={`Can move the result by up to ${fmtScore(m.task!, c.impact)}`}>
                <SensitivityChart curve={c} task={m.task!} />
              </Panel>
            ))}
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          What-if results show what the model has learned from patterns in your data. They describe association, not guaranteed cause and effect.
        </p>
      </div>
    </div>
  );
}

export default function Simulate() {
  const ds = useCurrentDataset();
  const [params, setParams] = useSearchParams();
  const models = useModels(ds.id);
  const ready = models.data?.filter((m) => m.status === "succeeded") ?? [];
  const selected = params.get("model") ?? ready[0]?.id ?? null;
  const model = useModel(selected);

  return (
    <div>
      <PageHeader
        title="What-if simulator"
        description="Test decisions before you make them. Change the inputs and see how the predicted outcome responds."
        actions={
          ready.length > 0 && (
            <Select value={selected ?? undefined} onValueChange={(v) => setParams({ model: v }, { replace: true })}>
              <SelectTrigger className="w-64">
                <SelectValue placeholder="Choose a model" />
              </SelectTrigger>
              <SelectContent>
                {ready.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.name} · {m.best_algorithm}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )
        }
      />
      {models.isLoading ? (
        <Skeleton className="h-96" />
      ) : ready.length === 0 ? (
        <EmptyState
          icon={SlidersHorizontal}
          title="Train a model first"
          description="The simulator runs on a prediction model. Train one on the outcome you care about, then come back here."
          action={
            <Button asChild>
              <Link to={`/app/datasets/${ds.id}/predict`}>Go to Predict</Link>
            </Button>
          }
        />
      ) : model.isLoading || !model.data ? (
        model.error ? <ErrorState error={model.error} /> : <Skeleton className="h-96" />
      ) : (
        <Simulator key={model.data.id} m={model.data} />
      )}
    </div>
  );
}
