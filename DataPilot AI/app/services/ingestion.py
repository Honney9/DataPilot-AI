"""Load uploaded CSV / Excel files into DataFrames."""

import csv
import io

import pandas as pd

ALLOWED_EXTENSIONS = {".csv", ".tsv", ".txt", ".xlsx", ".xls"}
NA_VALUES = ["", "NA", "N/A", "n/a", "NaN", "nan", "null", "NULL", "#N/A", "<NA>", "-NaN"]


class IngestionError(ValueError):
    pass


def _sniff_delimiter(sample: str) -> str:
    try:
        return csv.Sniffer().sniff(sample, delimiters=",;\t|").delimiter
    except csv.Error:
        return ","


def read_table(content: bytes, ext: str, max_rows: int) -> tuple[pd.DataFrame, bool]:
    """Return (dataframe, sampled). Raises IngestionError with a user-friendly message."""
    ext = ext.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise IngestionError("Unsupported file type. Upload a CSV or Excel (.xlsx/.xls) file.")
    if not content:
        raise IngestionError("The file is empty.")

    try:
        if ext in {".xlsx", ".xls"}:
            df = _read_excel(content)
        else:
            df = _read_csv(content)
    except IngestionError:
        raise
    except Exception as exc:  # pandas raises many types
        raise IngestionError(f"Could not read the file: {exc}") from exc

    df = df.dropna(how="all").dropna(axis=1, how="all")
    # Drop pandas' "Unnamed: n" index columns that are just a row counter.
    for col in [c for c in df.columns if str(c).startswith("Unnamed:")]:
        s = pd.to_numeric(df[col], errors="coerce")
        if s.notna().all() and (s.diff().dropna() == 1).all():
            df = df.drop(columns=col)

    if df.empty or len(df.columns) == 0:
        raise IngestionError("No data found in the file.")

    df.columns = _dedupe_columns([str(c).strip() or f"column_{i + 1}" for i, c in enumerate(df.columns)])

    sampled = False
    if len(df) > max_rows:
        df = df.sample(n=max_rows, random_state=42).sort_index()
        sampled = True
    return df.reset_index(drop=True), sampled


def _read_csv(content: bytes) -> pd.DataFrame:
    for encoding in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            text = content.decode(encoding)
            break
        except UnicodeDecodeError:
            continue
    else:
        raise IngestionError("Could not detect the file's text encoding.")
    sep = _sniff_delimiter(text[:65536])
    # Note: "None" is deliberately *not* treated as missing — it is often a real category
    # (e.g. parent_education = "None").
    return pd.read_csv(io.StringIO(text), sep=sep, low_memory=False, keep_default_na=False, na_values=NA_VALUES)


def _read_excel(content: bytes) -> pd.DataFrame:
    with pd.ExcelFile(io.BytesIO(content)) as xls:
        # Pick the first sheet that actually has data.
        for sheet in xls.sheet_names:
            df = xls.parse(sheet)
            if not df.dropna(how="all").empty:
                return df
    raise IngestionError("All sheets in the workbook are empty.")


def _dedupe_columns(cols: list[str]) -> list[str]:
    seen: dict[str, int] = {}
    out = []
    for c in cols:
        if c in seen:
            seen[c] += 1
            out.append(f"{c}_{seen[c]}")
        else:
            seen[c] = 0
            out.append(c)
    return out
