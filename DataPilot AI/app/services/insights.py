"""Deterministic analytics + rule-based, plain-English insight cards."""

import re

import numpy as np
import pandas as pd

from app.services.profiling import columns_by_type
from app.utils import fmt_num, json_safe, round_sig

METRIC_TIERS = [
    re.compile(r"revenue|sales|turnover", re.I),
    re.compile(r"profit|income|amount|spend|cost|margin|value", re.I),
    re.compile(r"units|orders|qty|quantity|total|count|volume", re.I),
    re.compile(r"price|score|rating", re.I),
]
# "Intensive" measures (prices, rates, percentages…) are averaged over time, never summed.
INTENSIVE = re.compile(r"price|rate|pct|percent|ratio|score|rating|age|avg|average|mean|yield|per_|_per|margin|temperature", re.I)


def metric_columns(profile: dict) -> list[str]:
    nums = columns_by_type(profile).get("numeric", [])

    def tier(c: str) -> int:
        return next((i for i, rx in enumerate(METRIC_TIERS) if rx.search(c)), len(METRIC_TIERS))

    return sorted(nums, key=tier)


def time_agg(metric: str) -> str:
    return "mean" if INTENSIVE.search(metric) else "sum"


def dimension_columns(profile: dict, max_card: int = 25) -> list[str]:
    cols = []
    for c in profile.get("column_profiles", []):
        if c["semantic_type"] in {"categorical", "boolean"} and 2 <= c["unique"] <= max_card:
            cols.append(c["name"])
    return cols


def date_columns(profile: dict) -> list[str]:
    cols = [c for c in profile.get("column_profiles", []) if c["semantic_type"] == "datetime"]
    return [c["name"] for c in sorted(cols, key=lambda c: -c["unique"])]


def pick_freq(dates: pd.Series) -> str:
    span = (dates.max() - dates.min()).days
    if span <= 60:
        return "D"
    if span <= 365:
        return "W"
    return "MS"


FREQ_LABEL = {"D": "day", "W": "week", "MS": "month", "QS": "quarter", "YS": "year"}


def drop_partial_last(series: pd.Series | pd.DataFrame, max_date: pd.Timestamp, freq: str):
    """Drop the final bucket when the data stops well before that period ends (e.g. a half month)."""
    if len(series) < 3 or freq == "D":
        return series, False
    start = series.index[-1]
    if freq == "W":  # weekly buckets are labelled by their end date
        start, end = start - pd.Timedelta(days=6), start + pd.Timedelta(days=1)
    else:
        end = start + pd.tseries.frequencies.to_offset(freq)
    coverage = (max_date - start) / (end - start)
    if coverage < 0.8:
        return series.iloc[:-1], True
    return series, False


def correlations(df: pd.DataFrame, cols: list[str], limit: int = 12) -> dict:
    cols = [c for c in cols if df[c].nunique() > 1][:limit]
    if len(cols) < 2:
        return {"columns": cols, "matrix": [], "top_pairs": []}
    corr = df[cols].corr(numeric_only=True)
    pairs = []
    for i, a in enumerate(cols):
        for b in cols[i + 1 :]:
            r = corr.loc[a, b]
            if pd.notna(r) and abs(r) >= 0.3:
                pairs.append({"a": a, "b": b, "value": round(float(r), 3)})
    pairs.sort(key=lambda p: -abs(p["value"]))
    matrix = [[round_sig(float(corr.loc[a, b]), 3) if pd.notna(corr.loc[a, b]) else None for b in cols] for a in cols]
    return {"columns": cols, "matrix": matrix, "top_pairs": pairs[:10]}


def time_trends(df: pd.DataFrame, date_col: str, metrics: list[str]) -> dict | None:
    d = df[[date_col, *metrics]].dropna(subset=[date_col])
    if d[date_col].nunique() < 4:
        return None
    freq = pick_freq(d[date_col])
    resampler = d.set_index(date_col)[metrics].resample(freq)
    grouped = pd.concat(
        [resampler[m].sum(min_count=1) if time_agg(m) == "sum" else resampler[m].mean() for m in metrics], axis=1
    )
    grouped = grouped.dropna(how="all")
    grouped, _ = drop_partial_last(grouped, d[date_col].max(), freq)
    if len(grouped) < 3:
        return None
    series = []
    for m in metrics:
        s = grouped[m].dropna()
        if len(s) < 3:
            continue
        x = np.arange(len(s))
        slope = float(np.polyfit(x, s.values.astype(float), 1)[0])
        mean = float(s.mean()) or 1.0
        last, prev = float(s.iloc[-1]), float(s.iloc[-2])
        change = (last - prev) / abs(prev) * 100 if prev else None
        series.append(
            {
                "metric": m,
                "agg": time_agg(m),
                "slope_per_period": round_sig(slope),
                "slope_pct_of_mean": round(slope / abs(mean) * 100, 2),
                "direction": "up" if slope / abs(mean) > 0.01 else "down" if slope / abs(mean) < -0.01 else "flat",
                "last_value": round_sig(last),
                "previous_value": round_sig(prev),
                "last_change_pct": round(change, 1) if change is not None else None,
                "points": [{"date": idx.isoformat(), "value": round_sig(float(v))} for idx, v in s.items()],
            }
        )
    return {"date_column": date_col, "freq": freq, "period": FREQ_LABEL.get(freq, freq), "series": series}


def segments(df: pd.DataFrame, dims: list[str], metrics: list[str]) -> list[dict]:
    out = []
    for metric in metrics[:2]:
        overall = df[metric].mean()
        if not overall or pd.isna(overall):
            continue
        for dim in dims[:6]:
            g = df.groupby(dim, observed=True)[metric].agg(["mean", "count"])
            g = g[g["count"] >= max(3, len(df) * 0.01)]
            if len(g) < 2:
                continue
            top, bottom = g["mean"].idxmax(), g["mean"].idxmin()
            spread = (g["mean"].max() - g["mean"].min()) / abs(overall) * 100
            out.append(
                {
                    "dimension": dim,
                    "metric": metric,
                    "overall_mean": round_sig(float(overall)),
                    "top": {"value": str(top), "mean": round_sig(float(g.loc[top, "mean"])), "count": int(g.loc[top, "count"])},
                    "bottom": {"value": str(bottom), "mean": round_sig(float(g.loc[bottom, "mean"])), "count": int(g.loc[bottom, "count"])},
                    "spread_pct": round(float(spread), 1),
                    "groups": [
                        {"value": str(k), "mean": round_sig(float(r["mean"])), "count": int(r["count"])}
                        for k, r in g.sort_values("mean", ascending=False).head(12).iterrows()
                    ],
                }
            )
    out.sort(key=lambda s: -s["spread_pct"])
    return out[:8]


def _cards(profile: dict, corr: dict, trends: dict | None, segs: list[dict]) -> list[dict]:
    cards: list[dict] = []
    q = profile["quality"]

    if trends:
        for s in trends["series"][:3]:
            if s["direction"] == "flat":
                body = f"{s['metric']} has been broadly stable per {trends['period']}."
                tone = "neutral"
            else:
                verb = "growing" if s["direction"] == "up" else "declining"
                body = (
                    f"{s['metric']} is {verb} by about {abs(s['slope_pct_of_mean']):.1f}% of its average each {trends['period']}."
                )
                if s["last_change_pct"] is not None:
                    body += f" The latest {trends['period']} was {s['last_change_pct']:+.1f}% vs the one before."
                tone = "positive" if s["direction"] == "up" else "negative"
            cards.append({"kind": "trend", "title": f"{s['metric']} trend", "body": body, "tone": tone, "metric": s["metric"]})

    for seg in segs[:3]:
        if seg["spread_pct"] < 10:
            continue
        cards.append(
            {
                "kind": "segment",
                "title": f"{seg['dimension']} drives {seg['metric']}",
                "body": (
                    f"Average {seg['metric']} is highest for {seg['dimension']} = '{seg['top']['value']}' "
                    f"({fmt_num(seg['top']['mean'])}) and lowest for '{seg['bottom']['value']}' "
                    f"({fmt_num(seg['bottom']['mean'])}) — a {seg['spread_pct']:.0f}% spread relative to the overall average."
                ),
                "tone": "neutral",
                "metric": seg["metric"],
            }
        )

    for p in corr["top_pairs"][:3]:
        strength = "strong" if abs(p["value"]) >= 0.7 else "moderate"
        direction = "rise together" if p["value"] > 0 else "move in opposite directions"
        cards.append(
            {
                "kind": "correlation",
                "title": f"{p['a']} ↔ {p['b']}",
                "body": f"A {strength} correlation (r = {p['value']:+.2f}): these two {direction}. Correlation is not causation, but it is a useful lead.",
                "tone": "neutral",
            }
        )

    outlier_cols = sorted(
        [c for c in profile["column_profiles"] if c.get("outliers")], key=lambda c: -c["outliers"]
    )[:2]
    for c in outlier_cols:
        pct = c["outliers"] / max(profile["rows"], 1) * 100
        if pct < 1:
            continue
        cards.append(
            {
                "kind": "outlier",
                "title": f"Unusual values in {c['name']}",
                "body": f"{c['outliers']} rows ({pct:.1f}%) fall well outside the typical range of {c['name']}. Check them for data-entry errors or exceptional cases.",
                "tone": "warning",
            }
        )

    if q["score"] < 80:
        cards.append(
            {
                "kind": "quality",
                "title": "Data quality needs attention",
                "body": f"Quality score is {q['score']}/100 — {q['completeness']}% complete with {q['duplicate_rows']} duplicate rows. Predictions will be more reliable after filling gaps.",
                "tone": "warning",
            }
        )
    else:
        cards.append(
            {
                "kind": "quality",
                "title": "Data is analysis-ready",
                "body": f"Quality score is {q['score']}/100 ({q['completeness']}% complete). Good foundation for modelling.",
                "tone": "positive",
            }
        )
    for i, c in enumerate(cards):
        c["id"] = f"card-{i}"
    return cards


def compute_insights(df: pd.DataFrame, profile: dict) -> dict:
    metrics = metric_columns(profile)
    dims = dimension_columns(profile)
    dates = date_columns(profile)

    corr = correlations(df, metrics)
    trends = time_trends(df, dates[0], metrics[:4]) if dates and metrics else None
    segs = segments(df, dims, metrics) if metrics and dims else []
    stats = [
        {k: c.get(k) for k in ("name", "mean", "median", "std", "min", "max", "sum", "outliers", "missing")}
        for c in profile["column_profiles"]
        if c["semantic_type"] == "numeric"
    ]
    outliers = [
        {"column": c["name"], "count": c["outliers"], "pct": round(c["outliers"] / max(profile["rows"], 1) * 100, 2)}
        for c in profile["column_profiles"]
        if c.get("outliers")
    ]
    return json_safe(
        {
            "summary": {
                "rows": profile["rows"],
                "columns": profile["columns"],
                "quality": profile["quality"],
                "metrics": metrics,
                "dimensions": dims,
                "date_columns": dates,
            },
            "cards": _cards(profile, corr, trends, segs),
            "stats": stats,
            "correlations": corr,
            "trends": trends,
            "segments": segs,
            "outliers": sorted(outliers, key=lambda o: -o["count"]),
        }
    )
