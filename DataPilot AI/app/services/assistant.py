"""Chat assistant: an LLM that answers questions by calling safe, deterministic dataset tools."""

import json
from collections.abc import Callable

import pandas as pd

from app.services.llm.base import LLMError, LLMProvider, ToolSpec
from app.services.ml import forecast as fc
from app.utils import fmt_num, json_safe, round_sig

MAX_ROWS = 50
OPS = {"==", "!=", ">", ">=", "<", "<=", "in", "contains"}

TOOLS = [
    ToolSpec(
        "get_schema",
        "List every column with its semantic type, missing values and basic stats. Call this first if unsure which columns exist.",
        {"type": "object", "properties": {}, "additionalProperties": False},
    ),
    ToolSpec(
        "describe_column",
        "Detailed statistics for one column (distribution for numbers, top values for categories, range for dates).",
        {"type": "object", "properties": {"column": {"type": "string"}}, "required": ["column"], "additionalProperties": False},
    ),
    ToolSpec(
        "aggregate",
        "Group rows and aggregate a metric, like SQL GROUP BY. Omit group_by for a single overall value. "
        "Use agg='count' to count rows. Supports optional filters and date bucketing when grouping by a date column.",
        {
            "type": "object",
            "properties": {
                "group_by": {"type": "array", "items": {"type": "string"}, "description": "0-2 columns to group by"},
                "metric": {"type": "string", "description": "Numeric column to aggregate (not needed for count)"},
                "agg": {"type": "string", "enum": ["sum", "mean", "median", "min", "max", "count", "nunique"]},
                "filters": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "column": {"type": "string"},
                            "op": {"type": "string", "enum": sorted(OPS)},
                            "value": {},
                        },
                        "required": ["column", "op", "value"],
                    },
                },
                "time_bucket": {"type": "string", "enum": ["day", "week", "month", "quarter", "year"]},
                "sort": {"type": "string", "enum": ["desc", "asc"]},
                "limit": {"type": "integer", "minimum": 1, "maximum": 50},
            },
            "required": ["agg"],
            "additionalProperties": False,
        },
    ),
    ToolSpec(
        "correlations",
        "Strongest correlations between numeric columns, optionally only those involving `column`.",
        {"type": "object", "properties": {"column": {"type": "string"}}, "additionalProperties": False},
    ),
    ToolSpec(
        "list_models",
        "List trained prediction models for this dataset with their target, accuracy metrics and top drivers.",
        {"type": "object", "properties": {}, "additionalProperties": False},
    ),
    ToolSpec(
        "predict",
        "Predict the outcome for a hypothetical record using a trained model. Unspecified inputs use typical values.",
        {
            "type": "object",
            "properties": {"model_id": {"type": "string"}, "inputs": {"type": "object", "description": "feature -> value"}},
            "required": ["model_id", "inputs"],
            "additionalProperties": False,
        },
    ),
    ToolSpec(
        "forecast",
        "Forecast a metric into the future from a date column. agg='count' forecasts the number of rows per period.",
        {
            "type": "object",
            "properties": {
                "date_column": {"type": "string"},
                "metric": {"type": "string"},
                "agg": {"type": "string", "enum": ["sum", "mean", "count"]},
                "freq": {"type": "string", "enum": ["auto", "D", "W", "MS", "QS"]},
                "horizon": {"type": "integer", "minimum": 1, "maximum": 36},
            },
            "required": ["date_column", "agg"],
            "additionalProperties": False,
        },
    ),
]

AGG_WORD = {"sum": "Total", "mean": "Average", "median": "Median", "min": "Minimum", "max": "Maximum", "count": "Number of rows", "nunique": "Distinct"}
BUCKET_FREQ = {"day": "D", "week": "W", "month": "MS", "quarter": "QS", "year": "YS"}

SYSTEM_PROMPT = """You are DataPilot, a senior data analyst helping a small-business owner understand their data.

You are working with the dataset "{name}" ({rows} rows, {cols} columns). Columns: {columns}.

How to work:
- Answer by calling the tools to compute real numbers from the data. Never invent values, columns or trends.
- Prefer one well-chosen aggregate over many calls. Use filters instead of scanning rows.
- For "what will happen" questions, use the forecast tool or a trained model via predict; say clearly that these are estimates.
- If the data cannot answer the question, say so and suggest what data would help.

How to answer:
- Lead with the direct answer in one or two sentences, then supporting detail.
- Use short markdown: bold key numbers, bullet lists, and a small table when comparing groups.
- Format numbers for humans (e.g. 1.2M, 34.5%). Keep it under about 200 words unless asked for more.
- Finish with one practical, data-backed suggestion when it is useful."""


class DatasetTools:
    def __init__(self, df: pd.DataFrame, profile: dict, models: list[dict], load_model: Callable[[str], dict]):
        self.df = df
        self.profile = profile
        self.columns = {c["name"]: c for c in profile["column_profiles"]}
        self.models = models
        self.load_model = load_model
        self.last_table: dict | None = None
        self.last_chart: dict | None = None

    # --- helpers
    def _col(self, name: str | None) -> str:
        if not name:
            raise ValueError("column is required")
        if name in self.df.columns:
            return name
        lowered = {c.lower(): c for c in self.df.columns}
        if name.lower() in lowered:
            return lowered[name.lower()]
        raise ValueError(f"Unknown column '{name}'. Available: {', '.join(map(str, self.df.columns))}")

    def _filter(self, df: pd.DataFrame, filters: list[dict] | None) -> pd.DataFrame:
        for f in filters or []:
            col, op, val = self._col(f.get("column")), f.get("op"), f.get("value")
            if op not in OPS:
                raise ValueError(f"Unsupported filter op '{op}'")
            s = df[col]
            if pd.api.types.is_datetime64_any_dtype(s) and op not in {"in", "contains"}:
                val = pd.to_datetime(val)
            elif pd.api.types.is_numeric_dtype(s) and op not in {"in", "contains"}:
                val = float(val)
            if op == "==":
                mask = s.astype(str).str.lower() == str(val).lower() if not pd.api.types.is_numeric_dtype(s) else s == val
            elif op == "!=":
                mask = s.astype(str).str.lower() != str(val).lower() if not pd.api.types.is_numeric_dtype(s) else s != val
            elif op == ">":
                mask = s > val
            elif op == ">=":
                mask = s >= val
            elif op == "<":
                mask = s < val
            elif op == "<=":
                mask = s <= val
            elif op == "in":
                vals = {str(v).lower() for v in (val if isinstance(val, list) else [val])}
                mask = s.astype(str).str.lower().isin(vals)
            else:
                mask = s.astype(str).str.contains(str(val), case=False, na=False)
            df = df[mask]
        return df

    # --- tools
    def get_schema(self) -> dict:
        cols = []
        for c in self.profile["column_profiles"]:
            item = {"name": c["name"], "type": c["semantic_type"], "missing": c["missing"], "unique": c["unique"]}
            if c["semantic_type"] == "numeric":
                item.update(min=c.get("min"), max=c.get("max"), mean=c.get("mean"))
            elif c.get("top_values"):
                item["examples"] = [t["value"] for t in c["top_values"][:5]]
            elif c["semantic_type"] == "datetime":
                item.update(min=c.get("min"), max=c.get("max"))
            cols.append(item)
        return {"rows": self.profile["rows"], "columns": cols}

    def describe_column(self, column: str) -> dict:
        c = self.columns[self._col(column)]
        return {k: v for k, v in c.items() if k not in {"sample"}}

    def aggregate(self, agg: str, group_by: list[str] | None = None, metric: str | None = None, filters=None,
                  time_bucket: str | None = None, sort: str = "desc", limit: int = 20) -> dict:
        df = self._filter(self.df, filters)
        group_by = [self._col(g) for g in (group_by or [])][:2]
        limit = max(1, min(int(limit or 20), MAX_ROWS))
        if agg != "count":
            metric = self._col(metric)
            if agg != "nunique" and not pd.api.types.is_numeric_dtype(df[metric]):
                raise ValueError(f"'{metric}' is not numeric; use agg='count' or 'nunique'")
        value_name = f"{agg}_{metric}" if agg != "count" else "count"

        if not group_by:
            value = len(df) if agg == "count" else getattr(df[metric], agg)()
            return {"filtered_rows": int(len(df)), value_name: json_safe(round_sig(float(value), 6))}

        keys = []
        for g in group_by:
            if pd.api.types.is_datetime64_any_dtype(df[g]):
                freq = BUCKET_FREQ.get(time_bucket or "month", "MS")
                keys.append(pd.Grouper(key=g, freq=freq))
            else:
                keys.append(g)
        grouped = df.groupby(keys, observed=True)
        result = grouped.size() if agg == "count" else getattr(grouped[metric], agg)()
        result = result.rename(value_name).reset_index()
        is_time = any(isinstance(k, pd.Grouper) for k in keys)
        if is_time:
            result = result.sort_values(group_by[0])
        else:
            result = result.sort_values(value_name, ascending=(sort == "asc"))
        total_groups = len(result)
        result = result.head(limit)
        for g in group_by:
            if pd.api.types.is_datetime64_any_dtype(result[g]):
                result[g] = result[g].dt.strftime("%Y-%m-%d")
        result[value_name] = result[value_name].map(lambda v: round_sig(float(v), 6))
        rows = json_safe(result.to_dict(orient="records"))

        self.last_table = {"columns": list(result.columns), "rows": rows}
        if len(group_by) == 1 and len(rows) >= 2:
            self.last_chart = {
                "id": f"chat-{group_by[0]}-{value_name}",
                "title": f"{AGG_WORD.get(agg, agg.title())} {metric + ' ' if metric and agg != 'count' else ''}by {group_by[0]}".replace("Number of rows by", "Rows by"),
                "type": "line" if is_time else "bar",
                "x": group_by[0],
                "y": value_name,
                "data": rows,
            }
        return {"filtered_rows": int(len(df)), "groups": total_groups, "shown": len(rows), "rows": rows}

    def correlations(self, column: str | None = None) -> dict:
        nums = [c for c, p in self.columns.items() if p["semantic_type"] == "numeric"]
        if len(nums) < 2:
            return {"pairs": [], "note": "Fewer than two numeric columns"}
        corr = self.df[nums].corr(numeric_only=True)
        pairs = []
        for i, a in enumerate(nums):
            for b in nums[i + 1 :]:
                if column and self._col(column) not in (a, b):
                    continue
                r = corr.loc[a, b]
                if pd.notna(r):
                    pairs.append({"a": a, "b": b, "r": round(float(r), 3)})
        pairs.sort(key=lambda p: -abs(p["r"]))
        return {"pairs": pairs[:12]}

    def list_models(self) -> dict:
        return {"models": self.models or [], "note": None if self.models else "No models trained yet — the user can train one on the Predict page."}

    def predict(self, model_id: str, inputs: dict) -> dict:
        from app.services.ml.automl import predict_rows

        bundle = self.load_model(model_id)
        return {"target": bundle["target"], "task": bundle["task"], "result": predict_rows(bundle, [inputs or {}])[0]}

    def forecast(self, date_column: str, agg: str, metric: str | None = None, freq: str = "auto", horizon: int = 6) -> dict:
        res = fc.forecast(self.df, self._col(date_column), self._col(metric) if metric else None, agg, freq, horizon)
        self.last_chart = {
            "id": "chat-forecast",
            "title": f"Forecast of {metric or 'rows'} ({res['method']})",
            "type": "line",
            "x": "date",
            "y": "value",
            "data": [*res["history"][-24:], *[{"date": p["date"], "forecast": p["value"]} for p in res["forecast"]]],
        }
        return {"method": res["method"], "freq": res["freq"], "backtest_mape": res["metrics"]["mape"], "forecast": res["forecast"], "summary": res["summary"]}

    def execute(self, name: str, args: dict) -> str:
        fn = getattr(self, name, None)
        if name not in {t.name for t in TOOLS} or fn is None:
            raise ValueError(f"Unknown tool '{name}'")
        return json.dumps(json_safe(fn(**args)), default=str)[:12000]


def fallback_answer(question: str, insights: dict, reason: str) -> str:
    lines = [f"_{reason}_", "", "Here's what the automatic analysis found:"]
    for card in insights.get("cards", [])[:5]:
        lines.append(f"- **{card['title']}** — {card['body']}")
    return "\n".join(lines)


def answer(
    llm: LLMProvider,
    dataset_name: str,
    df: pd.DataFrame,
    profile: dict,
    insights: dict,
    history: list[dict],
    models: list[dict],
    load_model: Callable[[str], dict],
) -> dict:
    tools = DatasetTools(df, profile, models, load_model)
    if not llm.available:
        return {
            "content": fallback_answer(
                history[-1]["content"],
                insights,
                "The AI assistant isn't connected yet. Add an API key (e.g. ANTHROPIC_API_KEY) to the backend .env to ask free-form questions.",
            ),
            "steps": [],
            "table": None,
            "chart": None,
            "provider": "none",
        }

    system = SYSTEM_PROMPT.format(
        name=dataset_name,
        rows=fmt_num(profile["rows"]),
        cols=profile["columns"],
        columns=", ".join(f"{c['name']} ({c['semantic_type']})" for c in profile["column_profiles"]),
    )
    try:
        result = llm.run_tools(system, history, TOOLS, tools.execute, max_steps=6)
    except LLMError as exc:
        return {
            "content": fallback_answer(history[-1]["content"], insights, f"The AI provider is unavailable right now ({exc})."),
            "steps": [],
            "table": None,
            "chart": None,
            "provider": llm.name,
        }
    return {
        "content": result.text or "I couldn't produce an answer for that — try rephrasing the question.",
        "steps": [{"tool": s.tool, "input": s.input, "is_error": s.is_error} for s in result.steps],
        "table": tools.last_table,
        "chart": tools.last_chart,
        "provider": llm.name,
    }
