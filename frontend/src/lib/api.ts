/**
 * Typed client for the DataPilot AI backend (FastAPI, /api/v1).
 * Configure the backend URL with VITE_API_BASE_URL (default http://localhost:8000).
 */

// Empty string = same origin (e.g. behind the nginx proxy in docker-compose); unset = local dev backend.
export const API_BASE = `${((import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "http://localhost:8000").replace(/\/$/, "")}/api/v1`;

const WORKSPACE_KEY = "dp_workspace";

function storageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function storageSet(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* storage unavailable */
  }
}

// Tokens from the removed email/password login are no longer used.
storageSet("dp_token", null);

/** The active workspace, remembered across visits. Sign-in tokens come from Clerk, never storage. */
export const session = {
  get workspaceId() {
    return storageGet(WORKSPACE_KEY);
  },
  set workspaceId(v: string | null) {
    storageSet(WORKSPACE_KEY, v);
  },
};

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Where bearer tokens come from: the auth provider installs Clerk's `getToken()` (a fresh short-lived token per call). */
type TokenGetter = () => Promise<string | null>;
let getToken: TokenGetter = async () => null;
export function setTokenGetter(fn: TokenGetter) {
  getToken = fn;
}

async function headers(extra?: HeadersInit): Promise<Headers> {
  const h = new Headers(extra);
  const token = await getToken();
  if (token) h.set("Authorization", `Bearer ${token}`);
  if (session.workspaceId) h.set("X-Workspace-Id", session.workspaceId);
  return h;
}

async function parseError(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body.detail === "string") return body.detail;
    if (Array.isArray(body.detail)) return body.detail.map((d: { msg: string }) => d.msg.replace(/^Value error, /, "")).join("; ");
  } catch {
    /* not JSON */
  }
  return res.status >= 500 ? "Something went wrong on the server. Please try again." : `Request failed (${res.status})`;
}

async function raw(path: string, init: RequestInit = {}): Promise<Response> {
  let res: Response;
  const h = await headers(init.headers);
  try {
    res = await fetch(`${API_BASE}${path}`, { ...init, headers: h });
  } catch {
    throw new ApiError(0, "Can't reach the DataPilot server. Is the backend running?");
  }
  if (!res.ok) throw new ApiError(res.status, await parseError(res));
  return res;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await raw(path, init);
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: body === undefined ? undefined : JSON.stringify(body),
});

async function download(path: string, fallbackName: string) {
  const res = await raw(path);
  const blob = await res.blob();
  const cd = res.headers.get("Content-Disposition") || "";
  const match = /filename="?([^";]+)"?/.exec(cd);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = match?.[1] || fallbackName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ------------------------------------------------------------------ types */
export type Role = "owner" | "admin" | "member";
export type User = { id: string; name: string; email: string; created_at: string };
export type WorkspaceRef = { id: string; name: string; role: Role };
export type MeResponse = { user: User; workspaces: WorkspaceRef[] };

export type SemanticType = "numeric" | "categorical" | "boolean" | "datetime" | "id" | "text" | "empty";

export type ColumnProfile = {
  name: string;
  dtype: string;
  semantic_type: SemanticType;
  missing: number;
  missing_pct: number;
  unique: number;
  mean?: number;
  median?: number;
  std?: number;
  min?: number | string;
  max?: number | string;
  sum?: number;
  outliers?: number;
  histogram?: { start: number; end: number; count: number }[];
  top_values?: { value: string; count: number }[];
  span_days?: number;
  sample: unknown[];
};

export type Quality = {
  score: number;
  completeness: number;
  uniqueness: number;
  validity: number;
  missing_cells: number;
  duplicate_rows: number;
  constant_columns: number;
};

export type Profile = {
  rows: number;
  columns: number;
  memory_kb: number;
  type_counts: Record<string, number>;
  quality: Quality;
  column_profiles: ColumnProfile[];
  raw_columns?: string[];
};

export type CleaningStep = { step: string; column: string | null; detail: string; affected: number };
export type CleaningOptions = {
  normalize_columns: boolean;
  trim_whitespace: boolean;
  drop_duplicates: boolean;
  coerce_types: boolean;
  drop_empty_columns: boolean;
  missing_strategy: "auto" | "drop_rows" | "none";
};

export type DatasetSummary = {
  id: string;
  name: string;
  original_filename: string;
  file_ext: string;
  size_bytes: number;
  rows: number;
  columns: number;
  sampled: boolean;
  quality_score: number;
  created_at: string;
};
export type Dataset = DatasetSummary & { profile: Profile; cleaning_log: CleaningStep[]; cleaning_options: CleaningOptions };

export type RowsPage = { columns: { name: string; dtype: string }[]; rows: Record<string, unknown>[]; total: number; page: number; page_size: number };

export type ChartType = "bar" | "line" | "area" | "pie" | "scatter" | "histogram";
export type ChartSpec = {
  id: string;
  title: string;
  type: ChartType;
  x: string;
  y: string;
  data: Record<string, string | number | null>[];
  description?: string;
  agg?: string;
};

export type InsightCard = { id: string; kind: string; title: string; body: string; tone: "positive" | "negative" | "neutral" | "warning"; metric?: string };
export type TrendSeries = {
  metric: string;
  direction: "up" | "down" | "flat";
  slope_pct_of_mean: number;
  last_value: number;
  previous_value: number;
  last_change_pct: number | null;
  points: { date: string; value: number }[];
};
export type Segment = {
  dimension: string;
  metric: string;
  overall_mean: number;
  spread_pct: number;
  top: { value: string; mean: number; count: number };
  bottom: { value: string; mean: number; count: number };
  groups: { value: string; mean: number; count: number }[];
};
export type Insights = {
  summary: { rows: number; columns: number; quality: Quality; metrics: string[]; dimensions: string[]; date_columns: string[] };
  cards: InsightCard[];
  stats: { name: string; mean: number; median: number; std: number; min: number; max: number; sum: number; outliers: number; missing: number }[];
  correlations: { columns: string[]; matrix: (number | null)[][]; top_pairs: { a: string; b: string; value: number }[] };
  trends: { date_column: string; freq: string; period: string; series: TrendSeries[] } | null;
  segments: Segment[];
  outliers: { column: string; count: number; pct: number }[];
};

export type JobStatus = "queued" | "running" | "succeeded" | "failed";
export type FeatureField =
  | { name: string; type: "numeric"; integer: boolean; min: number; max: number; p5: number; p95: number; default: number }
  | { name: string; type: "categorical"; options: string[]; default: string }
  | { name: string; type: "datetime"; min: string | null; max: string | null; default: string | null };

export type ModelSummary = {
  id: string;
  dataset_id: string;
  name: string;
  target: string;
  task: "classification" | "regression" | null;
  status: JobStatus;
  error: string | null;
  best_algorithm: string | null;
  metrics: Record<string, number | null>;
  created_at: string;
  finished_at: string | null;
  dataset_name?: string;
};
export type ModelDetail = ModelSummary & {
  features: string[];
  leaderboard: { algorithm: string; score: number | null; std: number | null; seconds?: number; rank: number; error?: string }[];
  feature_importance: { feature: string; importance: number }[];
  diagnostics: {
    train_rows: number;
    test_rows: number;
    cv_folds: number;
    warnings: string[];
    training_seconds?: number;
    confusion_matrix?: { labels: string[]; matrix: number[][] };
    class_distribution?: { label: string; count: number }[];
    positive_class?: string | null;
    actual_vs_predicted?: { actual: number; predicted: number }[];
  };
  feature_schema: FeatureField[];
};
export type TargetSuggestion = { column: string; semantic_type: SemanticType; unique: number; task: "classification" | "regression" };

export type Prediction = {
  prediction: string | number;
  probabilities?: Record<string, number>;
  confidence?: number;
  lower?: number;
  upper?: number;
};
export type WhatIf = {
  task: "classification" | "regression";
  target: string;
  target_class: string | null;
  scenario: Record<string, unknown>;
  baseline: Prediction & { score: number };
  result: Prediction & { score: number };
  sensitivity: { feature: string; type: string; current: unknown; impact: number; points: { value: string | number; score: number }[] }[];
};

export type ForecastPoint = { date: string; value: number; lower: number; upper: number };
export type ForecastSummary = {
  id: string;
  dataset_id: string;
  date_column: string;
  value_column: string;
  agg: string;
  freq: string;
  horizon: number;
  method: string;
  metrics: {
    mae: number;
    mape: number | null;
    accuracy_pct: number | null;
    backtest_periods: number;
    dropped_partial_period?: boolean;
    candidates: { method: string; mae: number | null; mape: number | null }[];
  };
  summary: {
    period: string;
    next_value: number;
    last_value: number;
    next_vs_last_pct: number | null;
    total_forecast: number;
    total_previous_same_length: number | null;
    growth_pct: number | null;
  };
  created_at: string;
  dataset_name?: string;
};
export type ForecastDetail = ForecastSummary & {
  result: {
    history: { date: string; value: number }[];
    forecast: ForecastPoint[];
    backtest: { date: string; actual: number; predicted: number }[];
    seasonal_periods: number | null;
  };
};

export type ChatTable = { columns: string[]; rows: Record<string, unknown>[] };
export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  created_at: string;
  steps?: { tool: string; input: Record<string, unknown>; is_error: boolean }[];
  table?: ChatTable | null;
  chart?: ChartSpec | null;
  provider?: string;
};
export type Conversation = { id: string; dataset_id: string; title: string; created_at: string; messages?: ChatMessage[] };

export type ReportSummary = {
  id: string;
  dataset_id: string;
  title: string;
  status: JobStatus;
  error: string | null;
  created_at: string;
  finished_at: string | null;
  dataset_name?: string;
};
export type ReportContent = {
  title: string;
  generated_at: string;
  dataset_name: string;
  narrative_source: string;
  kpis: { label: string; value: string }[];
  executive_summary: string;
  key_findings: string[];
  recommendations: string[];
  risks: string[];
};
export type ReportDetail = ReportSummary & { content: ReportContent };

export type Overview = {
  counts: { datasets: number; models: number; forecasts: number; reports: number };
  total_rows: number;
  recent_datasets: DatasetSummary[];
  recent_models: ModelSummary[];
  recent_forecasts: ForecastSummary[];
  recent_reports: ReportSummary[];
};
export type Member = { id: string; name: string; email: string; role: Role; joined_at: string };
export type SystemInfo = {
  version: string;
  llm: { provider: string; model: string | null; available: boolean };
  limits: { max_upload_mb: number; max_rows: number };
};

/* ------------------------------------------------------------------ endpoints */
export const api = {
  // auth
  me: () => request<MeResponse>("/auth/me"),
  updateMe: (name: string) => request<MeResponse>("/auth/me", json("PATCH", { name })),
  system: () => request<SystemInfo>("/system"),

  // workspace
  overview: () => request<Overview>("/workspaces/current/overview"),
  createWorkspace: (name: string) => request<WorkspaceRef>("/workspaces", json("POST", { name })),
  renameWorkspace: (name: string) => request<WorkspaceRef>("/workspaces/current", json("PATCH", { name })),
  members: () => request<Member[]>("/workspaces/current/members"),
  addMember: (email: string, role: "admin" | "member") => request<Member>("/workspaces/current/members", json("POST", { email, role })),
  removeMember: (id: string) => request<void>(`/workspaces/current/members/${id}`, { method: "DELETE" }),

  // datasets
  datasets: () => request<DatasetSummary[]>("/datasets"),
  dataset: (id: string) => request<Dataset>(`/datasets/${id}`),
  uploadDataset: async (file: File, opts: { name?: string; options?: Partial<CleaningOptions> }, onProgress?: (pct: number) => void) => {
    // XHR (not fetch) so we get upload progress events.
    const h = await headers();
    return new Promise<Dataset>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `${API_BASE}/datasets`);
      h.forEach((value, key) => xhr.setRequestHeader(key, value));
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(Math.round((e.loaded / e.total) * 100));
      xhr.onload = () => {
        let body: { detail?: string } & Dataset;
        try {
          body = JSON.parse(xhr.responseText);
        } catch {
          return reject(new ApiError(xhr.status, "Unexpected server response"));
        }
        if (xhr.status >= 200 && xhr.status < 300) resolve(body);
        else reject(new ApiError(xhr.status, typeof body.detail === "string" ? body.detail : "Upload failed"));
      };
      xhr.onerror = () => reject(new ApiError(0, "Can't reach the DataPilot server. Is the backend running?"));
      const fd = new FormData();
      fd.append("file", file);
      if (opts.name) fd.append("name", opts.name);
      if (opts.options) fd.append("options", JSON.stringify(opts.options));
      xhr.send(fd);
    });
  },
  renameDataset: (id: string, name: string) => request<DatasetSummary>(`/datasets/${id}`, json("PATCH", { name })),
  deleteDataset: (id: string) => request<void>(`/datasets/${id}`, { method: "DELETE" }),
  reclean: (id: string, options: Partial<CleaningOptions>) => request<Dataset>(`/datasets/${id}/clean`, json("POST", options)),
  rows: (id: string, q: { view: "clean" | "raw"; page: number; page_size: number; sort?: string; desc?: boolean; search?: string }) => {
    const p = new URLSearchParams({ view: q.view, page: String(q.page), page_size: String(q.page_size) });
    if (q.sort) p.set("sort", q.sort);
    if (q.desc) p.set("desc", "true");
    if (q.search) p.set("search", q.search);
    return request<RowsPage>(`/datasets/${id}/rows?${p}`);
  },
  downloadDataset: (id: string, view: "clean" | "raw") => download(`/datasets/${id}/download?view=${view}`, `dataset_${view}.csv`),
  insights: (id: string) => request<Insights>(`/datasets/${id}/insights`),
  charts: (id: string) => request<ChartSpec[]>(`/datasets/${id}/charts`),
  buildChart: (id: string, body: { x: string; y?: string | null; agg: string; type: string; bucket?: string; limit?: number }) =>
    request<ChartSpec>(`/datasets/${id}/charts`, json("POST", body)),

  // predictions
  targets: (id: string) => request<TargetSuggestion[]>(`/datasets/${id}/targets`),
  models: (datasetId: string) => request<ModelSummary[]>(`/datasets/${datasetId}/models`),
  trainModel: (datasetId: string, body: { target: string; features?: string[]; name?: string }) =>
    request<ModelSummary>(`/datasets/${datasetId}/models`, json("POST", body)),
  model: (id: string) => request<ModelDetail>(`/models/${id}`),
  deleteModel: (id: string) => request<void>(`/models/${id}`, { method: "DELETE" }),
  predict: (id: string, inputs: Record<string, unknown>) =>
    request<Prediction & { target: string; task: string }>(`/models/${id}/predict`, json("POST", { inputs })),
  whatif: (id: string, scenario: Record<string, unknown>, target_class?: string | null) =>
    request<WhatIf>(`/models/${id}/whatif`, json("POST", { scenario, target_class })),

  // forecasts
  forecasts: (datasetId: string) => request<ForecastSummary[]>(`/datasets/${datasetId}/forecasts`),
  createForecast: (datasetId: string, body: { date_column: string; value_column?: string | null; agg: string; freq: string; horizon: number }) =>
    request<ForecastDetail>(`/datasets/${datasetId}/forecasts`, json("POST", body)),
  forecast: (id: string) => request<ForecastDetail>(`/forecasts/${id}`),
  deleteForecast: (id: string) => request<void>(`/forecasts/${id}`, { method: "DELETE" }),

  // assistant
  conversations: (datasetId: string) => request<Conversation[]>(`/datasets/${datasetId}/conversations`),
  createConversation: (datasetId: string) => request<Conversation>(`/datasets/${datasetId}/conversations`, json("POST")),
  conversation: (id: string) => request<Conversation>(`/conversations/${id}`),
  deleteConversation: (id: string) => request<void>(`/conversations/${id}`, { method: "DELETE" }),
  sendMessage: (id: string, content: string) =>
    request<{ user_message: ChatMessage; assistant_message: ChatMessage }>(`/conversations/${id}/messages`, json("POST", { content })),

  // reports
  reports: (datasetId: string) => request<ReportSummary[]>(`/datasets/${datasetId}/reports`),
  createReport: (datasetId: string, body: { title?: string; include_models: boolean; include_forecasts: boolean }) =>
    request<ReportSummary>(`/datasets/${datasetId}/reports`, json("POST", body)),
  report: (id: string) => request<ReportDetail>(`/reports/${id}`),
  deleteReport: (id: string) => request<void>(`/reports/${id}`, { method: "DELETE" }),
  downloadReport: (id: string) => download(`/reports/${id}/pdf`, "report.pdf"),
};
