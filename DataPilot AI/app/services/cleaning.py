"""Deterministic, non-destructive data cleaning. Every change is recorded in a log."""

from dataclasses import asdict, dataclass

import pandas as pd

from app.services.profiling import count_outliers, infer_semantic_type, iqr_bounds, try_datetime, try_numeric
from app.utils import snake_case


@dataclass
class CleaningOptions:
    normalize_columns: bool = True
    trim_whitespace: bool = True
    drop_duplicates: bool = True
    coerce_types: bool = True
    drop_empty_columns: bool = True
    empty_column_threshold: float = 0.95  # drop if >= 95% missing
    missing_strategy: str = "auto"  # auto | drop_rows | none

    @classmethod
    def from_dict(cls, data: dict | None) -> "CleaningOptions":
        data = data or {}
        fields = {k: v for k, v in data.items() if k in cls.__dataclass_fields__}
        return cls(**fields)

    def to_dict(self) -> dict:
        return asdict(self)


# Text that means "no value". Matched after trimming, ignoring case ("Unknown", "error" and "n/a" count too).
# "None" is deliberately absent: it is often a real category (e.g. Discount = "None").
MISSING_TOKENS = {"", "NA", "N/A", "NULL", "-", "?", "ERROR", "UNKNOWN"}


def _log(log: list, step: str, detail: str, column: str | None = None, affected: int = 0) -> None:
    log.append({"step": step, "column": column, "detail": detail, "affected": int(affected)})


def clean_dataframe(raw: pd.DataFrame, options: CleaningOptions | None = None) -> tuple[pd.DataFrame, list[dict]]:
    opts = options or CleaningOptions()
    df = raw.copy()
    log: list[dict] = []

    if opts.normalize_columns:
        new_cols, seen = [], set()
        for c in df.columns:
            base = snake_case(c)
            name, i = base, 2
            while name in seen:
                name, i = f"{base}_{i}", i + 1
            seen.add(name)
            new_cols.append(name)
        renamed = sum(1 for a, b in zip(df.columns, new_cols) if a != b)
        df.columns = new_cols
        if renamed:
            _log(log, "rename_columns", f"Standardised {renamed} column names to snake_case", affected=renamed)

    if opts.trim_whitespace:
        for col in df.select_dtypes(include=["object", "string"]).columns:
            s = df[col]
            mask = s.notna()
            stripped = s[mask].astype(str).str.strip()
            changed = int((stripped != s[mask].astype(str)).sum())
            df.loc[mask, col] = stripped
            blanks = df[col].notna() & df[col].astype(str).str.upper().isin(MISSING_TOKENS)
            if blanks.any():
                df.loc[blanks, col] = None
                _log(log, "standardise_missing", f"Converted {int(blanks.sum())} placeholder values to missing", col, blanks.sum())
            if changed:
                _log(log, "trim_whitespace", f"Trimmed whitespace in {changed} values", col, changed)

    if opts.drop_empty_columns:
        for col in list(df.columns):
            pct = df[col].isna().mean()
            if pct >= opts.empty_column_threshold:
                df = df.drop(columns=col)
                _log(log, "drop_column", f"Dropped column ({pct:.0%} missing)", col, 1)

    if opts.coerce_types:
        for col in df.columns:
            s = df[col]
            if not (pd.api.types.is_object_dtype(s) or pd.api.types.is_string_dtype(s)):
                continue
            semantic = infer_semantic_type(s, col)
            if semantic == "numeric":
                converted = try_numeric(s)
                lost = int(s.notna().sum() - converted.notna().sum())
                df[col] = converted
                _log(log, "convert_type", "Converted text to numbers" + (f" ({lost} unparseable values set to missing)" if lost else ""), col, s.notna().sum())
            elif semantic == "datetime":
                converted = try_datetime(s)
                lost = int(s.notna().sum() - converted.notna().sum())
                df[col] = converted
                _log(log, "convert_type", "Parsed dates" + (f" ({lost} unparseable values set to missing)" if lost else ""), col, s.notna().sum())

    if opts.drop_duplicates:
        before = len(df)
        df = df.drop_duplicates().reset_index(drop=True)
        removed = before - len(df)
        if removed:
            _log(log, "drop_duplicates", f"Removed {removed} duplicate rows", affected=removed)

    if opts.missing_strategy == "drop_rows":
        before = len(df)
        df = df.dropna().reset_index(drop=True)
        if before - len(df):
            _log(log, "drop_missing_rows", f"Removed {before - len(df)} rows with missing values", affected=before - len(df))
    elif opts.missing_strategy == "auto":
        for col in df.columns:
            n_missing = int(df[col].isna().sum())
            if not n_missing:
                continue
            s = df[col]
            if pd.api.types.is_numeric_dtype(s) and not pd.api.types.is_bool_dtype(s):
                fill = s.median()
                df[col] = s.fillna(fill)
                _log(log, "fill_missing", f"Filled {n_missing} missing values with the median ({fill:,.4g})", col, n_missing)
            elif pd.api.types.is_datetime64_any_dtype(s):
                _log(log, "missing_dates", f"Left {n_missing} missing dates as-is", col, 0)
            else:
                df[col] = s.astype(object).where(s.notna(), "Unknown")
                _log(log, "fill_missing", f"Filled {n_missing} missing values with 'Unknown'", col, n_missing)

    # Outliers are reported, not modified.
    for col in df.select_dtypes(include="number").columns:
        if pd.api.types.is_bool_dtype(df[col]):
            continue
        v = df[col].dropna()
        n_out = count_outliers(v)
        lo, hi = iqr_bounds(v)
        if n_out:
            _log(log, "flag_outliers", f"{n_out} potential outliers outside [{lo:,.4g}, {hi:,.4g}] (kept unchanged)", col, 0)

    if not log:
        _log(log, "no_changes", "No cleaning needed — the data already looks tidy")
    return df, log
