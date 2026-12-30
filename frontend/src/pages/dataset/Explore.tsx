import { useEffect, useMemo, useState } from "react";
import { Loader2, Pin, PinOff, Sparkles } from "lucide-react";
import { api, type ChartSpec } from "@/lib/api";
import { useAction, useAutoCharts } from "@/lib/queries";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { EmptyState, ErrorState, Field, PageHeader, Panel, Skeleton } from "@/components/common";
import { ChartCard } from "@/components/charts/Chart";
import { useCurrentDataset } from "@/components/layout/DatasetLayout";

const NONE = "__none__";
const TYPES = [
  ["bar", "Bar"],
  ["line", "Line"],
  ["area", "Area"],
  ["pie", "Donut"],
  ["scatter", "Scatter"],
  ["histogram", "Histogram"],
] as const;
const AGGS = [
  ["sum", "Sum"],
  ["mean", "Average"],
  ["median", "Median"],
  ["count", "Count rows"],
  ["min", "Minimum"],
  ["max", "Maximum"],
] as const;

function usePinned(datasetId: string) {
  const key = `dp_pins_${datasetId}`;
  const [pins, setPins] = useState<ChartSpec[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) || "[]");
    } catch {
      return [];
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(pins));
    } catch {
      /* ignore */
    }
  }, [key, pins]);
  return [pins, setPins] as const;
}

export default function Explore() {
  const ds = useCurrentDataset();
  const auto = useAutoCharts(ds.id);
  const cols = ds.profile.column_profiles.filter((c) => !["id", "text", "empty"].includes(c.semantic_type));
  const numeric = cols.filter((c) => c.semantic_type === "numeric");
  const firstDim = cols.find((c) => ["categorical", "boolean", "datetime"].includes(c.semantic_type)) ?? cols[0];

  const [x, setX] = useState(firstDim?.name ?? "");
  const [y, setY] = useState<string>(numeric[0]?.name ?? NONE);
  const [agg, setAgg] = useState<string>(numeric.length ? "sum" : "count");
  const [type, setType] = useState<string>("bar");
  const [bucket, setBucket] = useState("auto");
  const [preview, setPreview] = useState<ChartSpec | null>(null);
  const [pins, setPins] = usePinned(ds.id);

  const xType = cols.find((c) => c.name === x)?.semantic_type;
  const build = useAction(
    () => api.buildChart(ds.id, { x, y: y === NONE ? null : y, agg: y === NONE ? "count" : agg, type, bucket }),
    { onSuccess: setPreview },
  );

  const isPinned = useMemo(() => (id: string) => pins.some((p) => p.id === id), [pins]);
  const pinToggle = (spec: ChartSpec) =>
    setPins((ps) => (ps.some((p) => p.id === spec.id) ? ps.filter((p) => p.id !== spec.id) : [spec, ...ps].slice(0, 12)));
  const pinButton = (spec: ChartSpec) => (
    <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => pinToggle(spec)} title={isPinned(spec.id) ? "Unpin" : "Pin to this board"}>
      {isPinned(spec.id) ? <PinOff /> : <Pin />}
    </Button>
  );

  return (
    <div className="space-y-6">
      <PageHeader title="Explore" description="Build any chart from your columns. Pin the ones you want to keep on this board." />

      <Panel title="Chart builder">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(5,minmax(0,1fr))_auto] lg:items-end">
          <Field label="Group by (X axis)">
            <Select value={x} onValueChange={setX}>
              <SelectTrigger>
                <SelectValue placeholder="Column" />
              </SelectTrigger>
              <SelectContent>
                {cols.map((c) => (
                  <SelectItem key={c.name} value={c.name}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Measure (Y axis)">
            <Select value={y} onValueChange={setY}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>Number of rows</SelectItem>
                {numeric.map((c) => (
                  <SelectItem key={c.name} value={c.name}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Calculation">
            <Select value={y === NONE ? "count" : agg} onValueChange={setAgg} disabled={y === NONE}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {AGGS.map(([v, l]) => (
                  <SelectItem key={v} value={v}>
                    {l}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Chart type">
            <Select value={type} onValueChange={setType}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TYPES.map(([v, l]) => (
                  <SelectItem key={v} value={v}>
                    {l}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Time bucket">
            <Select value={bucket} onValueChange={setBucket} disabled={xType !== "datetime"}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {["auto", "day", "week", "month", "quarter", "year"].map((b) => (
                  <SelectItem key={b} value={b} className="capitalize">
                    {b}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Button onClick={() => build.mutate(undefined)} disabled={!x || build.isPending}>
            {build.isPending ? <Loader2 className="animate-spin" /> : <Sparkles />} Build
          </Button>
        </div>
        {preview && (
          <div className="mt-5">
            <ChartCard spec={preview} height={300} actions={pinButton(preview)} />
          </div>
        )}
      </Panel>

      {pins.length > 0 && (
        <div>
          <h2 className="mb-3 text-sm font-semibold">Pinned</h2>
          <div className="grid gap-4 lg:grid-cols-2">
            {pins.map((c) => (
              <ChartCard key={c.id} spec={c} actions={pinButton(c)} />
            ))}
          </div>
        </div>
      )}

      <div>
        <h2 className="mb-3 text-sm font-semibold">Suggested for this dataset</h2>
        {auto.isLoading ? (
          <div className="grid gap-4 lg:grid-cols-2">
            <Skeleton className="h-80" />
            <Skeleton className="h-80" />
          </div>
        ) : auto.error ? (
          <ErrorState error={auto.error} onRetry={auto.refetch} />
        ) : !auto.data?.length ? (
          <EmptyState icon={Sparkles} title="No suggestions" description="Use the builder above to chart any column." />
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {auto.data.map((c) => (
              <ChartCard key={c.id} spec={c} actions={pinButton(c)} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
