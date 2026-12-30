"""Column type inference and dataset profiling."""

import re
import warnings

import numpy as np
import pandas as pd

from app.utils import json_safe, round_sig

BOOL_TOKENS = {"true", "false", "yes", "no", "y", "n", "t", "f", "1", "0"}
ID_NAME = re.compile(r"(^id$|_id$|^id_|uuid|guid|code$|number$|^no$)", re.IGNORECASE)
NUMERIC_JUNK = re.compile(r"[,\s₹$€£¥%]")


def _as_str(s: pd.Series) -> pd.Series:
    return s.dropna().astype(str).str.strip()


def try_numeric(s: pd.Series) -> pd.Series:
    """Coerce strings like '1,234', '$12.50', '45%' to numbers (NaN where impossible)."""
    if pd.api.types.is_numeric_dtype(s):
        return s
    return pd.to_numeric(s.astype(str).str.replace(NUMERIC_JUNK, "", regex=True).replace({"": None, "nan": None, "None": None}), errors="coerce")


def try_datetime(s: pd.Series) -> pd.Series:
    if pd.api.types.is_datetime64_any_dtype(s):
        return s
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        parsed = pd.to_datetime(s, errors="coerce", format="mixed")
    return parsed


def infer_semantic_type(s: pd.Series, name: str = "") -> str:
    """One of: numeric, categorical, boolean, datetime, id, text, empty."""
    nonnull = s.dropna()
    n = len(nonnull)
    if n == 0:
        return "empty"

    if pd.api.types.is_bool_dtype(s):
        return "boolean"
    if pd.api.types.is_datetime64_any_dtype(s):
        return "datetime"

    nunique = nonnull.nunique()
    unique_ratio = nunique / n

    if pd.api.types.is_numeric_dtype(s):
        if nunique <= 2 and set(nonnull.unique()).issubset({0, 1}):
            return "boolean"
        is_int = pd.api.types.is_integer_dtype(s) or bool((nonnull % 1 == 0).all())
        if is_int and unique_ratio == 1 and n > 20 and ID_NAME.search(name or ""):
            return "id"
        return "numeric"

    text = _as_str(s)
    lowered = text.str.lower()
    if nunique <= 2 and set(lowered.unique()).issubset(BOOL_TOKENS):
        return "boolean"

    sample = text.sample(min(len(text), 500), random_state=0) if len(text) > 500 else text
    if try_numeric(sample).notna().mean() >= 0.95:
        return "numeric"
    # Only consider date parsing when the values look like dates (contain digits and a separator).
    if sample.str.contains(r"\d").mean() > 0.9 and sample.str.contains(r"[-/:. ]").mean() > 0.9:
        if try_datetime(sample).notna().mean() >= 0.9:
            return "datetime"

    avg_len = text.str.len().mean()
    if avg_len > 60:
        return "text"
    if unique_ratio > 0.95 and n > 20:
        return "id" if avg_len <= 40 else "text"
    return "categorical"


def _histogram(values: pd.Series, bins: int = 12) -> list[dict]:
    v = values.dropna().astype(float)
    if v.empty:
        return []
    if v.nunique() == 1:
        return [{"start": float(v.iloc[0]), "end": float(v.iloc[0]), "count": int(len(v))}]
    counts, edges = np.histogram(v, bins=bins)
    return [
        {"start": round_sig(float(edges[i])), "end": round_sig(float(edges[i + 1])), "count": int(counts[i])}
        for i in range(len(counts))
    ]


def iqr_bounds(v: pd.Series) -> tuple[float, float]:
    q1, q3 = v.quantile(0.25), v.quantile(0.75)
    iqr = q3 - q1
    return float(q1 - 1.5 * iqr), float(q3 + 1.5 * iqr)


def count_outliers(v: pd.Series) -> int:
    """IQR outliers. Returns 0 when the middle 50% is a single value (e.g. mostly-zero columns),
    where IQR would flag every non-typical value."""
    v = v.dropna()
    if v.nunique() < 10 or v.quantile(0.75) == v.quantile(0.25):
        return 0
    lo, hi = iqr_bounds(v)
    return int(((v < lo) | (v > hi)).sum())


def profile_column(s: pd.Series, name: str) -> dict:
    n = len(s)
    missing = int(s.isna().sum())
    semantic = infer_semantic_type(s, name)
    info: dict = {
        "name": name,
        "dtype": str(s.dtype),
        "semantic_type": semantic,
        "missing": missing,
        "missing_pct": round(missing / n * 100, 2) if n else 0,
        "unique": int(s.nunique(dropna=True)),
    }

    nonnull = s.dropna()
    if semantic == "numeric":
        v = try_numeric(nonnull).dropna().astype(float)
        if not v.empty:
            info.update(
                mean=round_sig(v.mean()),
                median=round_sig(v.median()),
                std=round_sig(v.std()) if len(v) > 1 else 0.0,
                min=round_sig(v.min()),
                max=round_sig(v.max()),
                q1=round_sig(v.quantile(0.25)),
                q3=round_sig(v.quantile(0.75)),
                sum=round_sig(v.sum()),
                zeros=int((v == 0).sum()),
                outliers=count_outliers(v),
                histogram=_histogram(v),
            )
    elif semantic == "datetime":
        d = try_datetime(nonnull).dropna()
        if not d.empty:
            info.update(min=d.min().isoformat(), max=d.max().isoformat(), span_days=int((d.max() - d.min()).days))
    if semantic in {"categorical", "boolean", "id", "text"}:
        top = nonnull.astype(str).value_counts().head(10)
        info["top_values"] = [{"value": k, "count": int(c)} for k, c in top.items()]
        if semantic == "text":
            info["avg_length"] = round(float(nonnull.astype(str).str.len().mean()), 1)

    info["sample"] = json_safe(nonnull.head(5).tolist())
    return info


def quality_score(df: pd.DataFrame, columns: list[dict]) -> dict:
    rows, cols = df.shape
    cells = max(rows * cols, 1)
    missing_cells = int(df.isna().sum().sum())
    duplicates = int(df.duplicated().sum())
    constant = sum(1 for c in columns if c["unique"] <= 1)

    completeness = 1 - missing_cells / cells
    uniqueness = 1 - duplicates / max(rows, 1)
    validity = 1 - constant / max(cols, 1)
    score = round(100 * (0.5 * completeness + 0.3 * uniqueness + 0.2 * validity))
    return {
        "score": int(max(0, min(100, score))),
        "completeness": round(completeness * 100, 1),
        "uniqueness": round(uniqueness * 100, 1),
        "validity": round(validity * 100, 1),
        "missing_cells": missing_cells,
        "duplicate_rows": duplicates,
        "constant_columns": constant,
    }


def profile_dataframe(df: pd.DataFrame) -> dict:
    columns = [profile_column(df[c], str(c)) for c in df.columns]
    quality = quality_score(df, columns)
    type_counts: dict[str, int] = {}
    for c in columns:
        type_counts[c["semantic_type"]] = type_counts.get(c["semantic_type"], 0) + 1
    return json_safe(
        {
            "rows": int(len(df)),
            "columns": int(len(df.columns)),
            "memory_kb": round(float(df.memory_usage(deep=True).sum()) / 1024, 1),
            "type_counts": type_counts,
            "quality": quality,
            "column_profiles": columns,
        }
    )


def columns_by_type(profile: dict) -> dict[str, list[str]]:
    out: dict[str, list[str]] = {}
    for c in profile.get("column_profiles", []):
        out.setdefault(c["semantic_type"], []).append(c["name"])
    return out
