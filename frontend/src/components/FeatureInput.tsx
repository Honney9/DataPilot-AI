import type { FeatureField } from "@/lib/api";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { compact } from "@/lib/format";

/** Renders an input for one model feature: slider+number for numeric, select for categories, date for dates. */
export function FeatureInput({
  field,
  value,
  onChange,
  slider = false,
}: {
  field: FeatureField;
  value: unknown;
  onChange: (v: unknown) => void;
  slider?: boolean;
}) {
  if (field.type === "categorical") {
    return (
      <Select value={String(value ?? field.default)} onValueChange={onChange}>
        <SelectTrigger className="h-9">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {field.options.map((o) => (
            <SelectItem key={o} value={o}>
              {o}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }
  if (field.type === "datetime") {
    return <Input type="date" className="h-9" value={String(value ?? field.default ?? "")} min={field.min ?? undefined} max={field.max ?? undefined} onChange={(e) => onChange(e.target.value)} />;
  }
  const num = typeof value === "number" ? value : Number(value ?? field.default);
  const step = field.integer ? 1 : Math.max((field.max - field.min) / 200, 0.0001);
  if (!slider) {
    return <Input type="number" className="h-9 tabular" value={Number.isFinite(num) ? num : ""} step={field.integer ? 1 : "any"} onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))} />;
  }
  return (
    <div className="flex items-center gap-3">
      <Slider className="flex-1" min={field.min} max={field.max} step={step} value={[Number.isFinite(num) ? num : field.default]} onValueChange={([v]) => onChange(field.integer ? Math.round(v) : Number(v.toPrecision(6)))} />
      <Input
        type="number"
        className="h-8 w-24 tabular"
        value={Number.isFinite(num) ? num : ""}
        step={field.integer ? 1 : "any"}
        onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
        aria-label={`${field.name} value`}
        title={`Range ${compact(field.min)} – ${compact(field.max)}`}
      />
    </div>
  );
}
