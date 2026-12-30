import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api, type JobStatus } from "@/lib/api";
import { useAuth } from "@/lib/auth";

const pending = (s?: JobStatus | null) => s === "queued" || s === "running";

export const keys = {
  overview: (ws?: string | null) => ["overview", ws] as const,
  datasets: (ws?: string | null) => ["datasets", ws] as const,
  dataset: (id: string) => ["dataset", id] as const,
  rows: (id: string, q: object) => ["rows", id, q] as const,
  insights: (id: string) => ["insights", id] as const,
  charts: (id: string) => ["charts", id] as const,
  targets: (id: string) => ["targets", id] as const,
  models: (id: string) => ["models", id] as const,
  model: (id: string) => ["model", id] as const,
  forecasts: (id: string) => ["forecasts", id] as const,
  forecast: (id: string) => ["forecast", id] as const,
  conversations: (id: string) => ["conversations", id] as const,
  conversation: (id: string) => ["conversation", id] as const,
  reports: (id: string) => ["reports", id] as const,
  report: (id: string) => ["report", id] as const,
};

export function useWorkspaceId() {
  return useAuth().workspace?.id ?? null;
}

export function useSystem() {
  return useQuery({ queryKey: ["system"], queryFn: api.system, staleTime: 60_000, retry: false });
}

export function useOverview() {
  const ws = useWorkspaceId();
  return useQuery({ queryKey: keys.overview(ws), queryFn: api.overview, enabled: !!ws });
}

export function useDatasets() {
  const ws = useWorkspaceId();
  return useQuery({ queryKey: keys.datasets(ws), queryFn: api.datasets, enabled: !!ws });
}

export function useDataset(id: string) {
  return useQuery({ queryKey: keys.dataset(id), queryFn: () => api.dataset(id) });
}

export function useRows(id: string, q: Parameters<typeof api.rows>[1]) {
  return useQuery({ queryKey: keys.rows(id, q), queryFn: () => api.rows(id, q), placeholderData: keepPreviousData });
}

export function useInsights(id: string) {
  return useQuery({ queryKey: keys.insights(id), queryFn: () => api.insights(id), staleTime: 5 * 60_000 });
}

export function useAutoCharts(id: string) {
  return useQuery({ queryKey: keys.charts(id), queryFn: () => api.charts(id), staleTime: 5 * 60_000 });
}

export function useTargets(id: string) {
  return useQuery({ queryKey: keys.targets(id), queryFn: () => api.targets(id) });
}

export function useModels(datasetId: string) {
  return useQuery({
    queryKey: keys.models(datasetId),
    queryFn: () => api.models(datasetId),
    refetchInterval: (q) => (q.state.data?.some((m) => pending(m.status)) ? 1500 : false),
  });
}

export function useModel(id: string | null | undefined) {
  return useQuery({
    queryKey: keys.model(id ?? ""),
    queryFn: () => api.model(id!),
    enabled: !!id,
    refetchInterval: (q) => (pending(q.state.data?.status) ? 1500 : false),
  });
}

export function useForecasts(datasetId: string) {
  return useQuery({ queryKey: keys.forecasts(datasetId), queryFn: () => api.forecasts(datasetId) });
}

export function useForecast(id: string | null | undefined) {
  return useQuery({ queryKey: keys.forecast(id ?? ""), queryFn: () => api.forecast(id!), enabled: !!id });
}

export function useConversations(datasetId: string) {
  return useQuery({ queryKey: keys.conversations(datasetId), queryFn: () => api.conversations(datasetId) });
}

export function useConversation(id: string | null | undefined) {
  return useQuery({ queryKey: keys.conversation(id ?? ""), queryFn: () => api.conversation(id!), enabled: !!id });
}

export function useReports(datasetId: string) {
  return useQuery({
    queryKey: keys.reports(datasetId),
    queryFn: () => api.reports(datasetId),
    refetchInterval: (q) => (q.state.data?.some((r) => pending(r.status)) ? 1500 : false),
  });
}

export function useReport(id: string | null | undefined) {
  return useQuery({
    queryKey: keys.report(id ?? ""),
    queryFn: () => api.report(id!),
    enabled: !!id,
    refetchInterval: (q) => (pending(q.state.data?.status) ? 1500 : false),
  });
}

/** Mutation helper that toasts errors and invalidates the given query keys on success. */
export function useAction<TArgs, TResult>(
  fn: (args: TArgs) => Promise<TResult>,
  opts: { invalidate?: readonly (readonly unknown[])[]; success?: string | ((r: TResult) => string); onSuccess?: (r: TResult) => void } = {},
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (r) => {
      opts.invalidate?.forEach((k) => qc.invalidateQueries({ queryKey: k as unknown[] }));
      if (opts.success) toast.success(typeof opts.success === "function" ? opts.success(r) : opts.success);
      opts.onSuccess?.(r);
    },
    onError: (e: Error) => toast.error(e.message),
  });
}
