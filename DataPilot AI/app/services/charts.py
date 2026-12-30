"""Chart specifications for the frontend (rendered with Recharts)."""

import numpy as np
import pandas as pd

from app.services.insights import date_columns, dimension_columns, metric_columns, pick_freq
from app.utils import frame_records, round_sig

AGGS = {"sum", "mean", "median", "count", "min", "max"}
BUCKETS = {"auto": None, "day": "D", "week": "W", "month": "MS", "quarter": "QS", "year": "YS"}


class ChartError(ValueError):
    pass


def _spec(id_: str, title: str, type_: str, x: str, y: str, data: list[dict], description: str = "", **extra) -> dict:
    return {"id": id_, "title": title, "type": type_, "x": x, "y": y, "data": data, "description": description, **extra}


def histogram(df: pd.DataFrame, col: str, bins: int = 20) -> dict:
    v = df[col].dropna().astype(float)
    counts, edges = np.histogram(v, bins=min(bins, max(v.nunique(), 1)))
    data = [
        {"bin": f"{round_sig(edges[i], 3)}–{round_sig(edges[i + 1], 3)}", "count": int(counts[i])}
        for i in range(len(counts))
    ]
    return _spec(f"hist-{col}", f"Distribution of {col}", "histogram", "bin", "count", data, f"How {col} values are spread")


def build_chart(
    df: pd.DataFrame,
    x: str,
    y: str | None = None,
    agg: str = "sum",
    chart_type: str = "bar",
    bucket: str = "auto",
    limit: int = 20,
) -> dict:
    if x not in df.columns:
        raise ChartError(f"Unknown column '{x}'")
    if y and y not in df.columns:
        raise ChartError(f"Unknown column '{y}'")
    if agg not in AGGS:
        raise ChartError(f"Unsupported aggregation '{agg}'")
    if chart_type == "histogram":
        if not pd.api.types.is_numeric_dtype(df[x]):
            raise ChartError("Histograms need a numeric column")
        return histogram(df, x)

    x_is_date = pd.api.types.is_datetime64_any_dtype(df[x])
    x_is_num = pd.api.types.is_numeric_dtype(df[x]) and not pd.api.types.is_bool_dtype(df[x])
    y_is_num = bool(y) and pd.api.types.is_numeric_dtype(df[y])

    if y and not y_is_num and agg != "count":
        agg = "count"

    # Scatter: numeric vs numeric, sampled.
    many_x = x_is_num and df[x].nunique() > 30
    if chart_type == "scatter" or (many_x and y_is_num and chart_type not in {"line", "area"}):
        if not (x_is_num and y_is_num):
            raise ChartError("Scatter plots need two numeric columns")
        d = df[[x, y]].dropna()
        if len(d) > 800:
            d = d.sample(800, random_state=0)
        return _spec(f"scatter-{x}-{y}", f"{y} vs {x}", "scatter", x, y, frame_records(d), f"Each dot is one row ({len(d)} shown)")

    value_name = y if (y and agg != "count") else "count"
    if x_is_date:
        freq = BUCKETS.get(bucket) or pick_freq(df[x].dropna())
        d = df.dropna(subset=[x]).set_index(x)
        if y and agg != "count":
            s = getattr(d[y].resample(freq), agg)()
        else:
            s = d.resample(freq).size()
        s = s.rename(value_name).reset_index()
        s[x] = s[x].dt.strftime("%Y-%m-%d")
        t = chart_type if chart_type in {"line", "area", "bar"} else "line"
        title = f"{agg.title()} of {y} over time" if value_name != "count" else f"Rows over time"
        return _spec(f"{t}-{x}-{y}-{agg}", title, t, x, value_name, frame_records(s), agg=agg)

    # Categorical (or low-cardinality numeric) x.
    if y and agg != "count":
        g = df.groupby(x, observed=True)[y].agg(agg).rename(value_name)
    else:
        g = df.groupby(x, observed=True).size().rename(value_name)
    g = g.sort_values(ascending=False)
    other = None
    if len(g) > limit:
        other = g.iloc[limit:]
        g = g.iloc[:limit]
    data = [{x: str(k), value_name: round_sig(float(v))} for k, v in g.items()]
    if other is not None and agg in {"sum", "count"}:
        data.append({x: "Other", value_name: round_sig(float(other.sum()))})
    t = chart_type if chart_type in {"bar", "pie", "line", "area"} else "bar"
    title = f"{agg.title()} of {y} by {x}" if value_name != "count" else f"Rows by {x}"
    return _spec(f"{t}-{x}-{y}-{agg}", title, t, x, value_name, data, agg=agg)


def auto_charts(df: pd.DataFrame, profile: dict) -> list[dict]:
    charts: list[dict] = []
    metrics = metric_columns(profile)
    dims = dimension_columns(profile, max_card=30)
    dates = date_columns(profile)

    def add(fn):
        try:
            charts.append(fn())
        except Exception:
            pass

    if dates and metrics:
        add(lambda: {**build_chart(df, dates[0], metrics[0], "sum", "area"), "description": f"Total {metrics[0]} per period"})
    if dims and metrics:
        add(lambda: {**build_chart(df, dims[0], metrics[0], "mean", "bar"), "description": f"Average {metrics[0]} for each {dims[0]}"})
    if dims:
        d = dims[1] if len(dims) > 1 else dims[0]
        n_unique = df[d].nunique()
        add(lambda: {**build_chart(df, d, None, "count", "pie" if n_unique <= 6 else "bar"), "description": f"How rows split across {d}"})
    if metrics:
        add(lambda: histogram(df, metrics[0]))
    if len(metrics) >= 2:

        def strongest_pair() -> dict:
            corr = df[metrics[:8]].corr(numeric_only=True).abs()
            arr = corr.to_numpy(copy=True)  # writable copy (pandas copy-on-write makes .values read-only)
            np.fill_diagonal(arr, 0)
            i, j = np.unravel_index(np.nanargmax(arr), arr.shape)
            return build_chart(df, corr.index[i], corr.columns[j], chart_type="scatter")

        add(strongest_pair)
    if len(dims) > 1 and len(metrics) > 1:
        add(lambda: {**build_chart(df, dims[1], metrics[1], "mean", "bar"), "description": f"Average {metrics[1]} for each {dims[1]}"})
    # Deduplicate by id
    seen, out = set(), []
    for c in charts:
        if c["id"] not in seen:
            seen.add(c["id"])
            out.append(c)
    return out
