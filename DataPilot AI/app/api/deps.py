"""Shared API dependencies and serializers."""

import threading
from collections import OrderedDict
from pathlib import Path

import pandas as pd
from fastapi import Depends, HTTPException
from sqlalchemy.orm import Session

from app import storage
from app.core.db import get_db
from app.core.security import WorkspaceContext, get_workspace
from app.models import Dataset, Forecast, MLModel, Report

_CACHE: "OrderedDict[tuple[str, float], pd.DataFrame]" = OrderedDict()
_LOCK = threading.Lock()
_CACHE_SIZE = 8


def read_cached(path: Path) -> pd.DataFrame:
    if not storage.ensure_local(path):
        raise HTTPException(status_code=410, detail="Dataset file is missing on the server")
    key = (str(path), path.stat().st_mtime)
    with _LOCK:
        if key in _CACHE:
            _CACHE.move_to_end(key)
            return _CACHE[key]
    df = storage.load_frame(path)
    with _LOCK:
        _CACHE[key] = df
        while len(_CACHE) > _CACHE_SIZE:
            _CACHE.popitem(last=False)
    return df


def clean_df(ds: Dataset) -> pd.DataFrame:
    return read_cached(storage.clean_path(ds.workspace_id, ds.id)).copy()


def raw_df(ds: Dataset) -> pd.DataFrame:
    return read_cached(storage.raw_parquet_path(ds.workspace_id, ds.id)).copy()


def _owned(db: Session, model, obj_id: str, ctx: WorkspaceContext, label: str):
    obj = db.get(model, obj_id)
    if obj is None or obj.workspace_id != ctx.workspace_id:
        raise HTTPException(status_code=404, detail=f"{label} not found")
    return obj


def get_dataset(dataset_id: str, ctx: WorkspaceContext = Depends(get_workspace), db: Session = Depends(get_db)) -> Dataset:
    return _owned(db, Dataset, dataset_id, ctx, "Dataset")


def get_model(model_id: str, ctx: WorkspaceContext = Depends(get_workspace), db: Session = Depends(get_db)) -> MLModel:
    return _owned(db, MLModel, model_id, ctx, "Model")


def get_forecast(forecast_id: str, ctx: WorkspaceContext = Depends(get_workspace), db: Session = Depends(get_db)) -> Forecast:
    return _owned(db, Forecast, forecast_id, ctx, "Forecast")


def get_report(report_id: str, ctx: WorkspaceContext = Depends(get_workspace), db: Session = Depends(get_db)) -> Report:
    return _owned(db, Report, report_id, ctx, "Report")


# ---------------------------------------------------------------- serializers
def dataset_out(ds: Dataset, full: bool = False) -> dict:
    out = {
        "id": ds.id,
        "name": ds.name,
        "original_filename": ds.original_filename,
        "file_ext": ds.file_ext,
        "size_bytes": ds.size_bytes,
        "rows": ds.n_rows,
        "columns": ds.n_cols,
        "sampled": ds.sampled,
        "quality_score": ds.quality_score,
        "created_at": ds.created_at.isoformat(),
    }
    if full:
        out.update(profile=ds.profile, cleaning_log=ds.cleaning_log, cleaning_options=ds.cleaning_options)
    return out


def model_out(m: MLModel, full: bool = False) -> dict:
    out = {
        "id": m.id,
        "dataset_id": m.dataset_id,
        "name": m.name,
        "target": m.target,
        "task": m.task,
        "status": m.status,
        "error": m.error,
        "best_algorithm": m.best_algorithm,
        "metrics": m.metrics,
        "created_at": m.created_at.isoformat(),
        "finished_at": m.finished_at.isoformat() if m.finished_at else None,
    }
    if full:
        out.update(
            features=m.features,
            leaderboard=m.leaderboard,
            feature_importance=m.feature_importance,
            diagnostics=m.diagnostics,
            feature_schema=m.feature_schema,
        )
    return out


def forecast_out(f: Forecast, full: bool = True) -> dict:
    out = {
        "id": f.id,
        "dataset_id": f.dataset_id,
        "date_column": f.date_column,
        "value_column": f.value_column,
        "agg": f.agg,
        "freq": f.freq,
        "horizon": f.horizon,
        "method": f.method,
        "metrics": f.metrics,
        "summary": f.summary,
        "created_at": f.created_at.isoformat(),
    }
    if full:
        out["result"] = f.result
    return out


def report_out(r: Report, full: bool = False) -> dict:
    out = {
        "id": r.id,
        "dataset_id": r.dataset_id,
        "title": r.title,
        "status": r.status,
        "error": r.error,
        "created_at": r.created_at.isoformat(),
        "finished_at": r.finished_at.isoformat() if r.finished_at else None,
    }
    if full:
        out["content"] = r.content
    return out
