import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { FlaskConical, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { SAMPLES, loadSample } from "@/lib/samples";
import { Button } from "@/components/ui/button";

export function SampleDatasets({ compact = false }: { compact?: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const navigate = useNavigate();
  const qc = useQueryClient();

  const load = async (file: string, name: string) => {
    setBusy(file);
    try {
      const ds = await loadSample(file, name);
      qc.invalidateQueries({ queryKey: ["datasets"] });
      qc.invalidateQueries({ queryKey: ["overview"] });
      toast.success("Sample dataset loaded");
      navigate(`/app/datasets/${ds.id}`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className={compact ? "grid gap-3 sm:grid-cols-2" : "grid gap-4 md:grid-cols-2"}>
      {SAMPLES.map((s) => (
        <div key={s.file} className="flex flex-col rounded-lg border bg-card p-4 shadow-card">
          <div className="flex items-center gap-2">
            <FlaskConical className="h-4 w-4 text-primary" />
            <span className="text-sm font-semibold">{s.name.replace("Sample — ", "")}</span>
          </div>
          <p className="mt-1.5 flex-1 text-xs text-muted-foreground">{s.description}</p>
          <div className="mt-3 flex items-center justify-between gap-2">
            <div className="flex gap-1">
              {s.tags.map((t) => (
                <span key={t} className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                  {t}
                </span>
              ))}
            </div>
            <Button size="sm" variant="outline" onClick={() => load(s.file, s.name)} disabled={!!busy}>
              {busy === s.file && <Loader2 className="animate-spin" />} Try it
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}
