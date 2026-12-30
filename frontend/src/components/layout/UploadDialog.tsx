import { createContext, useCallback, useContext, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { FileSpreadsheet, Loader2, UploadCloud, X } from "lucide-react";
import { toast } from "sonner";
import { api, type CleaningOptions } from "@/lib/api";
import { bytes } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Field } from "@/components/common";

const UploadCtx = createContext<{ open: () => void } | null>(null);

// eslint-disable-next-line react-refresh/only-export-components
export function useUpload() {
  const ctx = useContext(UploadCtx);
  if (!ctx) throw new Error("useUpload must be used inside UploadProvider");
  return ctx;
}

const DEFAULT_OPTIONS: CleaningOptions = {
  normalize_columns: true,
  trim_whitespace: true,
  drop_duplicates: true,
  coerce_types: true,
  drop_empty_columns: true,
  missing_strategy: "auto",
};

const ACCEPT = ".csv,.tsv,.txt,.xlsx,.xls";

export function UploadProvider({ children }: { children: React.ReactNode }) {
  const [isOpen, setOpen] = useState(false);
  const open = useCallback(() => setOpen(true), []);
  return (
    <UploadCtx.Provider value={{ open }}>
      {children}
      <UploadDialog open={isOpen} onOpenChange={setOpen} />
    </UploadCtx.Provider>
  );
}

function UploadDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [opts, setOpts] = useState<CleaningOptions>(DEFAULT_OPTIONS);
  const [drag, setDrag] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);

  const reset = () => {
    setFile(null);
    setName("");
    setOpts(DEFAULT_OPTIONS);
    setProgress(null);
  };

  const pick = (f: File | undefined) => {
    if (!f) return;
    if (!/\.(csv|tsv|txt|xlsx|xls)$/i.test(f.name)) {
      toast.error("Please choose a CSV or Excel file");
      return;
    }
    setFile(f);
    setName(f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " "));
  };

  const submit = async () => {
    if (!file) return;
    setProgress(0);
    try {
      const ds = await api.uploadDataset(file, { name: name.trim() || undefined, options: opts }, setProgress);
      qc.invalidateQueries({ queryKey: ["datasets"] });
      qc.invalidateQueries({ queryKey: ["overview"] });
      toast.success(`${ds.name} is ready`, { description: `${ds.rows.toLocaleString()} rows · quality ${ds.quality_score}/100` });
      onOpenChange(false);
      reset();
      navigate(`/app/datasets/${ds.id}`);
    } catch (e) {
      toast.error((e as Error).message);
      setProgress(null);
    }
  };

  const busy = progress !== null;
  const toggle = (k: keyof CleaningOptions, label: string, hint: string) => (
    <label className="flex items-start justify-between gap-4 py-2">
      <span>
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
      <Switch checked={opts[k] as boolean} onCheckedChange={(v) => setOpts((o) => ({ ...o, [k]: v }))} disabled={busy} />
    </label>
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (busy) return;
        onOpenChange(v);
        if (!v) reset();
      }}
    >
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Upload a dataset</DialogTitle>
          <DialogDescription>CSV or Excel, up to 50 MB. We'll profile and clean it automatically — your original file is kept untouched.</DialogDescription>
        </DialogHeader>

        {!file ? (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              pick(e.dataTransfer.files[0]);
            }}
            className={cn(
              "flex w-full flex-col items-center justify-center rounded-lg border-2 border-dashed px-6 py-10 text-center transition-colors",
              drag ? "border-primary bg-accent" : "border-border hover:border-primary/50 hover:bg-muted/50",
            )}
          >
            <UploadCloud className="mb-3 h-8 w-8 text-muted-foreground" />
            <span className="text-sm font-medium">Drop your file here, or click to browse</span>
            <span className="mt-1 text-xs text-muted-foreground">.csv, .xlsx, .xls</span>
          </button>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center gap-3 rounded-lg border bg-muted/40 p-3">
              <FileSpreadsheet className="h-8 w-8 shrink-0 text-primary" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{file.name}</div>
                <div className="text-xs text-muted-foreground">{bytes(file.size)}</div>
              </div>
              {!busy && (
                <Button variant="ghost" size="icon" className="h-8 w-8" onClick={reset} aria-label="Remove file">
                  <X />
                </Button>
              )}
            </div>
            <Field label="Dataset name">
              <Input value={name} onChange={(e) => setName(e.target.value)} disabled={busy} maxLength={255} />
            </Field>
            <div>
              <div className="mb-1 text-xs font-medium text-muted-foreground">Automatic cleaning</div>
              <div className="divide-y rounded-lg border px-3">
                {toggle("drop_duplicates", "Remove duplicate rows", "Exact duplicate records are dropped")}
                {toggle("coerce_types", "Detect numbers & dates", "Turns '1,200' and '2024-03-01' text into real values")}
                {toggle("normalize_columns", "Tidy column names", "e.g. 'Order Date' becomes order_date")}
                {toggle("drop_empty_columns", "Drop empty columns", "Columns that are at least 95% blank")}
                <div className="flex items-center justify-between gap-4 py-2">
                  <span>
                    <span className="block text-sm font-medium">Missing values</span>
                    <span className="block text-xs text-muted-foreground">How to handle blank cells</span>
                  </span>
                  <Select value={opts.missing_strategy} onValueChange={(v) => setOpts((o) => ({ ...o, missing_strategy: v as CleaningOptions["missing_strategy"] }))} disabled={busy}>
                    <SelectTrigger className="w-40">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="auto">Fill smartly</SelectItem>
                      <SelectItem value="drop_rows">Drop those rows</SelectItem>
                      <SelectItem value="none">Leave blank</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>
            {busy && (
              <div className="space-y-1.5">
                <Progress value={progress ?? 0} className="h-1.5" />
                <div className="text-xs text-muted-foreground">{progress! < 100 ? `Uploading… ${progress}%` : "Profiling and cleaning your data…"}</div>
              </div>
            )}
          </div>
        )}
        <input ref={inputRef} type="file" accept={ACCEPT} className="hidden" onChange={(e) => pick(e.target.files?.[0])} />

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={!file || busy}>
            {busy && <Loader2 className="animate-spin" />}
            Upload & analyse
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
