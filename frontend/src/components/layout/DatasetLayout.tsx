import { createContext, useContext } from "react";
import { Outlet, useParams } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import type { Dataset } from "@/lib/api";
import { useDataset } from "@/lib/queries";
import { EmptyState, ErrorState, PageSkeleton } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Link } from "react-router-dom";
import { ApiError } from "@/lib/api";
import { Database } from "lucide-react";

const DatasetCtx = createContext<Dataset | null>(null);

// eslint-disable-next-line react-refresh/only-export-components
export function useCurrentDataset(): Dataset {
  const ds = useContext(DatasetCtx);
  if (!ds) throw new Error("useCurrentDataset must be used inside DatasetLayout");
  return ds;
}

export default function DatasetLayout() {
  const { datasetId = "" } = useParams();
  const { data, error, isLoading, refetch } = useDataset(datasetId);

  if (isLoading) return <PageSkeleton />;
  if (error instanceof ApiError && error.status === 404)
    return (
      <EmptyState
        icon={Database}
        title="Dataset not found"
        description="It may have been deleted, or it belongs to another workspace."
        action={
          <Button asChild variant="outline">
            <Link to="/app/datasets">
              <ArrowLeft /> All datasets
            </Link>
          </Button>
        }
      />
    );
  if (error || !data) return <ErrorState error={error} onRetry={refetch} />;

  return (
    <DatasetCtx.Provider value={data}>
      <div className="animate-fade-in" key={datasetId}>
        <Outlet />
      </div>
    </DatasetCtx.Provider>
  );
}
