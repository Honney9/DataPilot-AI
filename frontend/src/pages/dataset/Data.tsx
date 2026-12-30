import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Download, Search } from "lucide-react";
import { api } from "@/lib/api";
import { useRows } from "@/lib/queries";
import { cellValue } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ErrorState, PageHeader, Skeleton, TypeBadge } from "@/components/common";
import { useCurrentDataset } from "@/components/layout/DatasetLayout";

const PAGE_SIZE = 50;

export default function DataPage() {
  const ds = useCurrentDataset();
  const [view, setView] = useState<"clean" | "raw">("clean");
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<{ col: string; desc: boolean } | null>(null);
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");

  useEffect(() => {
    const t = setTimeout(() => {
      setDebounced(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const { data, isLoading, isFetching, error, refetch } = useRows(ds.id, {
    view,
    page,
    page_size: PAGE_SIZE,
    sort: sort?.col,
    desc: sort?.desc,
    search: debounced || undefined,
  });
  const types = Object.fromEntries(ds.profile.column_profiles.map((c) => [c.name, c.semantic_type]));
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;

  const toggleSort = (col: string) => {
    setPage(1);
    setSort((s) => (s?.col !== col ? { col, desc: false } : s.desc ? null : { col, desc: true }));
  };

  return (
    <div>
      <PageHeader
        title="Data"
        description="Browse every row. Switch to the original upload to compare what cleaning changed."
        actions={
          <>
            <Tabs
              value={view}
              onValueChange={(v) => {
                setView(v as "clean" | "raw");
                setPage(1);
                setSort(null);
              }}
            >
              <TabsList>
                <TabsTrigger value="clean">Cleaned</TabsTrigger>
                <TabsTrigger value="raw">Original</TabsTrigger>
              </TabsList>
            </Tabs>
            <Button variant="outline" onClick={() => api.downloadDataset(ds.id, view)}>
              <Download /> CSV
            </Button>
          </>
        }
      />

      <div className="rounded-lg border bg-card shadow-card">
        <div className="flex flex-wrap items-center gap-3 border-b p-3">
          <div className="relative w-full max-w-xs">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search all columns…" className="h-9 pl-8" />
          </div>
          <span className="ml-auto text-xs text-muted-foreground tabular">
            {data ? `${data.total.toLocaleString()} rows` : "…"}
            {isFetching && !isLoading && " · updating"}
          </span>
        </div>

        {error ? (
          <div className="p-4">
            <ErrorState error={error} onRetry={refetch} />
          </div>
        ) : isLoading || !data ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-8" />
            ))}
          </div>
        ) : (
          <div className={cn("max-h-[65vh] overflow-auto transition-opacity", isFetching && "opacity-70")}>
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-muted/95 backdrop-blur">
                <tr>
                  <th className="w-12 px-3 py-2 text-right text-xs font-medium text-muted-foreground">#</th>
                  {data.columns.map((c) => (
                    <th key={c.name} className="whitespace-nowrap px-3 py-2 text-left">
                      <button className="group inline-flex items-center gap-1.5 text-xs font-medium" onClick={() => toggleSort(c.name)}>
                        {c.name}
                        {view === "clean" && types[c.name] && <TypeBadge type={types[c.name]} />}
                        {sort?.col === c.name ? (
                          sort.desc ? <ArrowDown className="h-3 w-3" /> : <ArrowUp className="h-3 w-3" />
                        ) : (
                          <ArrowUp className="h-3 w-3 opacity-0 group-hover:opacity-40" />
                        )}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r, i) => (
                  <tr key={i} className="border-t hover:bg-muted/30">
                    <td className="px-3 py-1.5 text-right text-xs text-muted-foreground tabular">{(page - 1) * PAGE_SIZE + i + 1}</td>
                    {data.columns.map((c) => {
                      const v = r[c.name];
                      return (
                        <td
                          key={c.name}
                          className={cn("max-w-[240px] truncate whitespace-nowrap px-3 py-1.5", typeof v === "number" && "text-right tabular", v === null && "text-muted-foreground/50")}
                          title={v === null ? "missing" : String(v)}
                        >
                          {v === null ? "—" : cellValue(v)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
                {data.rows.length === 0 && (
                  <tr>
                    <td colSpan={data.columns.length + 1} className="px-3 py-10 text-center text-sm text-muted-foreground">
                      No rows match your search.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex items-center justify-between border-t px-3 py-2 text-xs text-muted-foreground">
          <span className="tabular">
            Page {page} of {pages.toLocaleString()}
          </span>
          <div className="flex gap-1">
            <Button variant="outline" size="icon" className="h-8 w-8" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} aria-label="Previous page">
              <ChevronLeft />
            </Button>
            <Button variant="outline" size="icon" className="h-8 w-8" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} aria-label="Next page">
              <ChevronRight />
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
