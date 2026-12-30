import io
import json
import os
import threading

import pandas as pd
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import storage
from app.api.deps import clean_df, dataset_out, get_dataset, raw_df
from app.core.config import settings
from app.core.db import get_db
from app.core.security import WorkspaceContext, get_workspace
from app.models import Dataset
from app.services.charts import ChartError, auto_charts, build_chart
from app.services.cleaning import CleaningOptions, clean_dataframe
from app.services.ingestion import ALLOWED_EXTENSIONS, IngestionError, read_table
from app.services.insights import compute_insights
from app.services.profiling import profile_dataframe
from app.utils import frame_records

router = APIRouter(prefix="/datasets", tags=["datasets"])

_INSIGHTS: dict[tuple[str, float], dict] = {}
_INSIGHTS_LOCK = threading.Lock()


def insights_for(ds: Dataset) -> dict:
    path = storage.clean_path(ds.workspace_id, ds.id)
    key = (ds.id, path.stat().st_mtime if storage.ensure_local(path) else 0)
    with _INSIGHTS_LOCK:
        if key in _INSIGHTS:
            return _INSIGHTS[key]
    result = compute_insights(clean_df(ds), ds.profile)
    with _INSIGHTS_LOCK:
        if len(_INSIGHTS) > 32:
            _INSIGHTS.clear()
        _INSIGHTS[key] = result
    return result


def _apply_cleaning(ds: Dataset, raw: pd.DataFrame, options: CleaningOptions) -> None:
    clean, log = clean_dataframe(raw, options)
    profile = profile_dataframe(clean)
    profile["raw_columns"] = [str(c) for c in raw.columns]
    storage.save_frame(clean, storage.clean_path(ds.workspace_id, ds.id))
    ds.profile = profile
    ds.cleaning_log = log
    ds.cleaning_options = options.to_dict()
    ds.n_rows = profile["rows"]
    ds.n_cols = profile["columns"]
    ds.quality_score = profile["quality"]["score"]


@router.post("", status_code=201)
async def upload_dataset(
    file: UploadFile = File(...),
    name: str | None = Form(default=None),
    options: str | None = Form(default=None, description="JSON-encoded cleaning options"),
    ctx: WorkspaceContext = Depends(get_workspace),
    db: Session = Depends(get_db),
):
    filename = os.path.basename(file.filename or "dataset.csv")
    ext = os.path.splitext(filename)[1].lower() or ".csv"
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(status_code=415, detail="Upload a CSV or Excel file (.csv, .xlsx, .xls)")
    content = await file.read(settings.MAX_UPLOAD_MB * 1024 * 1024 + 1)
    if len(content) > settings.MAX_UPLOAD_MB * 1024 * 1024:
        raise HTTPException(status_code=413, detail=f"File is larger than {settings.MAX_UPLOAD_MB} MB")
    try:
        raw, sampled = read_table(content, ext, settings.MAX_ROWS)
    except IngestionError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    try:
        opts = CleaningOptions.from_dict(json.loads(options) if options else None)
    except (json.JSONDecodeError, TypeError) as exc:
        raise HTTPException(status_code=422, detail=f"Invalid cleaning options: {exc}")

    ds = Dataset(
        workspace_id=ctx.workspace_id,
        created_by=ctx.user.id,
        name=(name or os.path.splitext(filename)[0]).strip()[:255] or "Untitled dataset",
        original_filename=filename[:255],
        file_ext=ext,
        size_bytes=len(content),
        sampled=sampled,
    )
    db.add(ds)
    db.flush()
    storage.raw_path(ds.workspace_id, ds.id, ext).write_bytes(content)
    storage.save_frame(raw, storage.raw_parquet_path(ds.workspace_id, ds.id))
    _apply_cleaning(ds, raw, opts)
    db.commit()
    return dataset_out(ds, full=True)


@router.get("")
def list_datasets(ctx: WorkspaceContext = Depends(get_workspace), db: Session = Depends(get_db)):
    rows = db.scalars(select(Dataset).where(Dataset.workspace_id == ctx.workspace_id).order_by(Dataset.created_at.desc())).all()
    return [dataset_out(d) for d in rows]


@router.get("/{dataset_id}")
def get_one(ds: Dataset = Depends(get_dataset)):
    return dataset_out(ds, full=True)


class DatasetPatch(BaseModel):
    name: str = Field(min_length=1, max_length=255)


@router.patch("/{dataset_id}")
def rename(body: DatasetPatch, ds: Dataset = Depends(get_dataset), db: Session = Depends(get_db)):
    ds.name = body.name.strip()
    db.commit()
    return dataset_out(ds)


@router.delete("/{dataset_id}", status_code=204)
def delete(ds: Dataset = Depends(get_dataset), db: Session = Depends(get_db)):
    from app.models import MLModel

    for m in db.scalars(select(MLModel).where(MLModel.dataset_id == ds.id)).all():
        storage.remove_file(storage.model_path(ds.workspace_id, m.id))
    storage.delete_dataset_files(ds.workspace_id, ds.id)
    db.delete(ds)
    db.commit()


@router.post("/{dataset_id}/clean")
def reclean(body: dict, ds: Dataset = Depends(get_dataset), db: Session = Depends(get_db)):
    _apply_cleaning(ds, raw_df(ds), CleaningOptions.from_dict(body))
    db.commit()
    return dataset_out(ds, full=True)


@router.get("/{dataset_id}/rows")
def rows(
    view: str = Query("clean", pattern="^(clean|raw)$"),
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=500),
    sort: str | None = None,
    desc: bool = False,
    search: str | None = None,
    ds: Dataset = Depends(get_dataset),
):
    df = clean_df(ds) if view == "clean" else raw_df(ds)
    if search:
        mask = pd.Series(False, index=df.index)
        for col in df.columns:
            mask |= df[col].astype(str).str.contains(search, case=False, na=False, regex=False)
        df = df[mask]
    if sort and sort in df.columns:
        df = df.sort_values(sort, ascending=not desc, na_position="last")
    total = len(df)
    chunk = df.iloc[(page - 1) * page_size : page * page_size]
    return {
        "columns": [{"name": str(c), "dtype": str(df[c].dtype)} for c in df.columns],
        "rows": frame_records(chunk),
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.get("/{dataset_id}/download")
def download(view: str = Query("clean", pattern="^(clean|raw)$"), ds: Dataset = Depends(get_dataset)):
    df = clean_df(ds) if view == "clean" else raw_df(ds)
    buf = io.StringIO()
    df.to_csv(buf, index=False)
    buf.seek(0)
    safe = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in ds.name)[:60] or "dataset"
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="{safe}_{view}.csv"'},
    )


@router.get("/{dataset_id}/insights")
def insights(ds: Dataset = Depends(get_dataset)):
    return insights_for(ds)


@router.get("/{dataset_id}/charts")
def charts(ds: Dataset = Depends(get_dataset)):
    return auto_charts(clean_df(ds), ds.profile)


class ChartIn(BaseModel):
    x: str
    y: str | None = None
    agg: str = "sum"
    type: str = "bar"
    bucket: str = "auto"
    limit: int = Field(default=20, ge=2, le=50)


@router.post("/{dataset_id}/charts")
def custom_chart(body: ChartIn, ds: Dataset = Depends(get_dataset)):
    try:
        return build_chart(clean_df(ds), body.x, body.y, body.agg, body.type, body.bucket, body.limit)
    except ChartError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
