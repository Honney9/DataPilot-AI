"""Small shared helpers."""

import json
import math
import re
from datetime import date, datetime
from typing import Any

import numpy as np
import pandas as pd


def json_safe(value: Any) -> Any:
    """Recursively convert numpy / pandas values to JSON-serialisable Python values (NaN/inf -> None)."""
    if isinstance(value, dict):
        return {str(k): json_safe(v) for k, v in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [json_safe(v) for v in value]
    if isinstance(value, (np.bool_, bool)):
        return bool(value)
    if isinstance(value, (np.integer,)):
        return int(value)
    if isinstance(value, (np.floating, float)):
        f = float(value)
        return None if math.isnan(f) or math.isinf(f) else f
    if isinstance(value, (pd.Timestamp, datetime, date)):
        return None if pd.isna(value) else value.isoformat()
    if isinstance(value, np.datetime64):
        return None if np.isnat(value) else pd.Timestamp(value).isoformat()
    if value is pd.NA or value is pd.NaT:
        return None
    if isinstance(value, np.ndarray):
        return json_safe(value.tolist())
    return value


def frame_records(df: pd.DataFrame) -> list[dict]:
    return json_safe(df.to_dict(orient="records"))


def round_sig(value: float | None, digits: int = 4) -> float | None:
    if value is None or (isinstance(value, float) and (math.isnan(value) or math.isinf(value))):
        return None
    if value == 0:
        return 0.0
    return float(f"{value:.{digits}g}")


def fmt_num(value: float | None) -> str:
    """Human-friendly number: 1234567 -> '1.23M'."""
    if value is None:
        return "—"
    v = float(value)
    for div, suffix in ((1e9, "B"), (1e6, "M"), (1e3, "K")):
        if abs(v) >= div:
            return f"{v / div:.2f}".rstrip("0").rstrip(".") + suffix
    if v.is_integer():
        return f"{int(v):,}"
    return f"{v:,.2f}"


def snake_case(name: str) -> str:
    s = re.sub(r"[^0-9a-zA-Z]+", "_", str(name).strip())
    s = re.sub(r"([a-z0-9])([A-Z])", r"\1_\2", s).lower().strip("_")
    return s or "column"


def safe_json_loads(text: str) -> dict:
    """Parse JSON that may be wrapped in markdown fences or surrounding prose."""
    if not text:
        return {}
    cleaned = re.sub(r"```(?:json)?", "", text).strip()
    match = re.search(r"\{.*\}", cleaned, re.DOTALL)
    if match:
        cleaned = match.group()
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        return {}
