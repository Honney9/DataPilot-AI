import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Database, MoreHorizontal, Pencil, Search, Trash2, Upload } from "lucide-react";
import { api } from "@/lib/api";
import { useAction, useDatasets } from "@/lib/queries";
import { bytes, relativeTime } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { EmptyState, ErrorState, PageHeader, PageSkeleton, QualityRing } from "@/components/common";
import { useUpload } from "@/components/layout/UploadDialog";
import { SampleDatasets } from "@/components/SampleDatasets";

export default function Datasets() {
  const { data, isLoading, error, refetch } = useDatasets();
  const upload = useUpload();
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [toDelete, setToDelete] = useState<{ id: string; name: string } | null>(null);
  const del = useAction((id: string) => api.deleteDataset(id), { invalidate: [["datasets"], ["overview"]], success: "Dataset deleted" });
  const rename = useAction(({ id, name }: { id: string; name: string }) => api.renameDataset(id, name), {
    invalidate: [["datasets"], ["dataset"]],
    success: "Renamed",
  });

  if (isLoading) return <PageSkeleton />;
  if (error || !data) return <ErrorState error={error} onRetry={refetch} />;
  const rows = data.filter((d) => d.name.toLowerCase().includes(q.toLowerCase()));

  return (
    <div>
      <PageHeader
        title="Datasets"
        description="Every spreadsheet you've uploaded to this workspace."
        actions={
          <Button onClick={upload.open}>
            <Upload /> Upload dataset
          </Button>
        }
      />
      {data.length === 0 ? (
        <div className="space-y-6">
          <EmptyState
            icon={Database}
            title="No datasets yet"
            description="Upload a CSV or Excel file to get started, or try one of the samples below."
            action={
              <Button onClick={upload.open}>
                <Upload /> Upload dataset
              </Button>
            }
          />
          <SampleDatasets />
        </div>
      ) : (
        <div className="rounded-lg border bg-card shadow-card">
          <div className="flex items-center gap-3 border-b p-3">
            <div className="relative w-full max-w-xs">
              <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter datasets…" className="h-9 pl-8" />
            </div>
            <span className="ml-auto text-xs text-muted-foreground">{rows.length} of {data.length}</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b">
                  <th className="px-4 py-2.5 text-left font-medium">Name</th>
                  <th className="px-4 py-2.5 text-right font-medium">Rows</th>
                  <th className="hidden px-4 py-2.5 text-right font-medium sm:table-cell">Columns</th>
                  <th className="hidden px-4 py-2.5 text-left font-medium md:table-cell">Quality</th>
                  <th className="hidden px-4 py-2.5 text-left font-medium lg:table-cell">File</th>
                  <th className="hidden px-4 py-2.5 text-left font-medium sm:table-cell">Added</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => (
                  <tr key={d.id} className="cursor-pointer border-b last:border-0 hover:bg-muted/40" onClick={() => navigate(`/app/datasets/${d.id}`)}>
                    <td className="px-4 py-3">
                      <Link to={`/app/datasets/${d.id}`} className="font-medium hover:underline" onClick={(e) => e.stopPropagation()}>
                        {d.name}
                      </Link>
                      {d.sampled && <span className="ml-2 rounded bg-warning/10 px-1.5 py-0.5 text-[10px] font-medium text-warning">Sampled</span>}
                    </td>
                    <td className="px-4 py-3 text-right tabular">{d.rows.toLocaleString()}</td>
                    <td className="hidden px-4 py-3 text-right tabular sm:table-cell">{d.columns}</td>
                    <td className="hidden px-4 py-3 md:table-cell">
                      <div className="flex items-center gap-2">
                        <QualityRing score={d.quality_score} size={30} />
                      </div>
                    </td>
                    <td className="hidden px-4 py-3 text-muted-foreground lg:table-cell">
                      <span className="truncate">{d.original_filename}</span> · {bytes(d.size_bytes)}
                    </td>
                    <td className="hidden px-4 py-3 text-muted-foreground sm:table-cell">{relativeTime(d.created_at)}</td>
                    <td className="px-2 py-3" onClick={(e) => e.stopPropagation()}>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Dataset actions">
                            <MoreHorizontal />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            onClick={() => {
                              const name = window.prompt("Rename dataset", d.name);
                              if (name?.trim() && name.trim() !== d.name) rename.mutate({ id: d.id, name: name.trim() });
                            }}
                          >
                            <Pencil className="h-4 w-4" /> Rename
                          </DropdownMenuItem>
                          <DropdownMenuItem className="text-destructive focus:text-destructive" onClick={() => setToDelete({ id: d.id, name: d.name })}>
                            <Trash2 className="h-4 w-4" /> Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <AlertDialog open={!!toDelete} onOpenChange={(v) => !v && setToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{toDelete?.name}”?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes the dataset and everything built on it — models, forecasts, conversations and reports. This can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => toDelete && del.mutate(toDelete.id)}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
