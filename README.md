# DataPilot AI

**Analytics, forecasting and predictions for small businesses — from a spreadsheet, in minutes.**

Upload a CSV or Excel export. DataPilot cleans and profiles it, explains what drives your numbers, forecasts what comes next, trains prediction models on any outcome, lets you test decisions in a what-if simulator, answers questions in plain English, and produces a branded PDF report.

---

## Features

| | |
|---|---|
| **Automatic cleaning** | Deduplication, type detection (numbers like `$1,200`, dates), tidy column names, smart null handling. Non-destructive: outliers are flagged, not clipped, every change is logged, and the original upload is kept. |
| **Data profiling** | Semantic column types, distributions, top values and a 0–100 data-quality score. |
| **Insights** | Rule-based, plain-English findings: period-over-period trends, segment drivers, correlations, unusual values. |
| **Explore** | Chart builder (group by, aggregate, time buckets) plus auto-suggested charts; PNG export and data-table view. |
| **Predict (AutoML)** | Pick a target column. DataPilot detects classification vs regression, cross-validates Logistic/Ridge, Random Forest and Gradient Boosting, keeps the best, and reports held-out metrics, permutation feature importance, a confusion matrix or actual-vs-predicted plot, and leakage/imbalance warnings. Score new cases from a form. |
| **What-if simulator** | Move the top drivers and see the predicted outcome and sensitivity curves update live. |
| **Forecast** | Holt-Winters, linear trend and seasonal-naive models are back-tested on your recent history; the most accurate one forecasts with a 95% range. Incomplete final periods are excluded automatically. |
| **AI assistant** | An LLM answers questions by calling safe, deterministic tools (aggregate, filter, correlate, forecast, predict) — no generated code is executed — and shows the calculations it ran. |
| **Reports** | Executive summary, findings, recommendations and limitations written from computed facts, rendered to a branded PDF with charts. |
| **Accounts & workspaces** | Sign-in with [Clerk](https://clerk.com) (email, social logins, 2FA), multiple workspaces, member roles, all data scoped per workspace. |

Everything except the assistant and the AI-written report narrative works **without** an LLM key (reports fall back to rule-based text).

## Architecture

```
React (Vite, TS, Tailwind, shadcn/ui, Recharts, React Query)
        │  REST /api/v1  (Clerk session token + X-Workspace-Id)
FastAPI ─┬─ services/ingestion · cleaning · profiling · insights · charts
         ├─ services/ml/automl · forecast · whatif        (scikit-learn, statsmodels)
         ├─ services/assistant  ──► services/llm/{anthropic, openai_compat, none}
         ├─ services/reports    (matplotlib + ReportLab)
         └─ SQLAlchemy (SQLite / Postgres)  +  file storage (parquet, joblib, pdf)
```

```
DataPilot AI/            # backend (FastAPI)
  app/main.py            # app factory, routers under /api/v1
  app/core/              # settings, database, auth
  app/api/routes/        # auth, workspaces, datasets, ml (models + forecasts), chat, reports
  app/services/          # all analytics / ML / LLM logic (framework-free, unit-tested)
  tests/                 # pytest suite (services + API)
frontend/                # React app (landing page + product)
  src/pages/             # Landing, auth, app/*, dataset/*
  src/lib/               # API client, auth, React Query hooks, formatting
  public/samples/        # synthetic demo datasets ("Try a sample")
docker-compose.yml
```

## Quick start (local)

**Backend** — Python 3.11+

```bash
cd "DataPilot AI"
python -m venv .venv
.venv\Scripts\activate            # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env              # set the Clerk keys; optionally Supabase and an LLM key
uvicorn app.main:app --reload     # http://localhost:8000/docs
```

**Frontend** — Node 22.18+

```bash
cd frontend
npm install
cp .env.example .env              # set VITE_CLERK_PUBLISHABLE_KEY (same key as the backend)
npm run dev                       # http://localhost:5173
```

The frontend calls `http://localhost:8000` by default. Set `VITE_API_BASE_URL` to point elsewhere (an empty value means "same origin").

**Docker**

```bash
cp "DataPilot AI/.env.example" "DataPilot AI/.env"            # then set the Clerk keys
docker compose --env-file "DataPilot AI/.env" up --build      # http://localhost:8080
```

`--env-file` passes `CLERK_PUBLISHABLE_KEY` to the frontend build. Rebuild after changing the key.

## Configuration (`DataPilot AI/.env`)

| Variable | Default | Purpose |
|---|---|---|
| `CLERK_PUBLISHABLE_KEY` / `CLERK_SECRET_KEY` | — | **Required.** Clerk sign-in (see below). |
| `DATABASE_URL` | `sqlite:///./datapilot.db` | Any SQLAlchemy URL, e.g. Supabase Postgres (see below). |
| `STORAGE_DIR` | `./storage` | Uploaded files, cleaned parquet, models, PDFs (a local cache when Supabase Storage is on). |
| `SUPABASE_URL` / `SUPABASE_SECRET_KEY` | — | Keep files in a private Supabase Storage bucket. |
| `SUPABASE_BUCKET` | `datapilot` | Bucket name (created automatically). |
| `CORS_ORIGINS` | localhost dev ports | JSON list of allowed origins. |
| `MAX_UPLOAD_MB` / `MAX_ROWS` | `50` / `200000` | Upload limits (larger files are randomly sampled). |
| `LLM_PROVIDER` | `auto` | `auto`, `anthropic`, `openai`, `groq`, `openrouter`, `gemini`, `ollama`, `none`. `auto` picks the first provider with a key. |
| `LLM_MODEL` | provider default | Override the model (Anthropic default: `claude-opus-5-5`; Groq default: `openai/gpt-oss-120b`). |
| `LLM_BASE_URL` | — | Custom OpenAI-compatible endpoint. |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, `GEMINI_API_KEY` | — | Provider keys. |

The active provider is shown in **Settings → AI assistant** and at `GET /api/v1/system`.

## Storing data in Supabase (Free plan)

DataPilot keeps **records** (users, workspaces, datasets, models, forecasts, reports, chats) in a SQL database and **files** (cleaned parquet, trained models, PDFs) on disk. Supabase can hold both:

1. Create a project at [supabase.com](https://supabase.com) and save the database password.
2. **Database:** click **Connect** and copy the **Session pooler** connection string (it works over IPv4; the direct connection is IPv6-only on the Free plan). Replace `[YOUR-PASSWORD]` and URL-encode any special characters.
3. **Files:** under **Project Settings → API Keys**, copy the Project URL and a **secret key** (`sb_secret_…`; the legacy `service_role` key also works).
4. Add to `DataPilot AI/.env`:
   ```env
   DATABASE_URL=postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres
   SUPABASE_URL=https://<ref>.supabase.co
   SUPABASE_SECRET_KEY=sb_secret_...
   ```
5. `pip install -r requirements.txt`, then start the backend. Tables are created on startup and **Row Level Security** is enabled on all of them, so Supabase's public REST API can't read them. The backend connects as the table owner and is unaffected. A private bucket named `datapilot` is also created. `GET /api/v1/system` shows `"storage": {"database": "postgresql", "files": "supabase"}`.

How files work: every file is written locally, then uploaded to the bucket. A file that is missing locally (new container, redeploy, another PC) is downloaded again on first use. Original uploads (`raw.csv` / `.xlsx`) stay local only, because `raw.parquet` holds the same data and this saves Free-plan space.

Free-plan limits to keep in mind: 500 MB database, 1 GB file storage, 50 MB per file, 5 GB egress per month. A project is **paused after 7 days without activity**; restore it from the dashboard. The secret key bypasses all security, so keep it in the backend `.env` only and never in `frontend/.env`.

## Authentication (Clerk)

All sign-up and sign-in is handled by [Clerk](https://clerk.com): email and password, social logins, email verification, password reset and two-factor authentication. Both servers refuse to work without the keys and say which one is missing.

1. Create an application in the Clerk dashboard and copy its **Publishable key** (`pk_…`) and **Secret key** (`sk_…`).
2. Backend `DataPilot AI/.env`:
   ```env
   CLERK_PUBLISHABLE_KEY=pk_test_...
   CLERK_SECRET_KEY=sk_test_...
   ```
3. Frontend `frontend/.env`:
   ```env
   VITE_CLERK_PUBLISHABLE_KEY=pk_test_...   # same key as the backend
   ```
4. Restart both servers.

How it works: Clerk's `<SignIn>`/`<SignUp>` render on `/login` and `/signup`. The frontend sends Clerk's short-lived session token with every API call, and the backend verifies it against Clerk's public keys (RS256, expiry, issuer, authorized origin). The first time a Clerk user is seen, DataPilot fetches their name and email from Clerk and creates their account and workspace. Workspaces, members and roles stay in DataPilot. DataPilot never sees or stores passwords.

## Testing

```bash
cd "DataPilot AI" && pytest            # services + API (temp DB, fake Clerk keys, no network or LLM needed)
cd frontend && npm run lint && npm run build
```

## API overview

All routes are under `/api/v1`; interactive docs at `/docs`.

| Area | Endpoints |
|---|---|
| Auth | `GET/PATCH /auth/me` (sign-in itself happens in Clerk) |
| Workspace | `GET /workspaces/current/overview`, members CRUD, `POST /workspaces` |
| Datasets | `POST /datasets` (multipart), `GET /datasets`, `GET/PATCH/DELETE /datasets/{id}`, `POST /datasets/{id}/clean`, `GET /datasets/{id}/rows`, `GET /datasets/{id}/download` |
| Analytics | `GET /datasets/{id}/insights`, `GET/POST /datasets/{id}/charts` |
| Predictions | `GET /datasets/{id}/targets`, `POST/GET /datasets/{id}/models`, `GET/DELETE /models/{id}`, `POST /models/{id}/predict`, `POST /models/{id}/whatif` |
| Forecasts | `POST/GET /datasets/{id}/forecasts`, `GET/DELETE /forecasts/{id}` |
| Assistant | `GET/POST /datasets/{id}/conversations`, `GET/DELETE /conversations/{id}`, `POST /conversations/{id}/messages` |
| Reports | `POST/GET /datasets/{id}/reports`, `GET/DELETE /reports/{id}`, `GET /reports/{id}/pdf` |

## Roadmap

Billing and plan limits · scheduled reports by email · connectors (Google Sheets, Shopify, QuickBooks) · batch scoring of new files · Alembic migrations.
