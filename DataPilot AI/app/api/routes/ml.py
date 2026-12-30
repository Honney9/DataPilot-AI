"""Prediction models (AutoML + what-if) and forecasts."""

import logging
from datetime import datetime, timezone

import joblib
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import storage
from app.api.deps import clean_df, forecast_out, get_dataset, get_forecast, get_model, model_out
from app.core.db import SessionLocal, get_db
from app.core.security import WorkspaceContext, get_workspace
from app.models import Dataset, Forecast, MLModel
from app.services.ml import automl
from app.services.ml.forecast import ForecastError, forecast
from app.services.ml.whatif import simulate

log = logging.getLogger(__name__)
router = APIRouter(tags=["predictions"])


# ---------------------------------------------------------------- targets
@router.get("/datasets/{dataset_id}/targets")
def target_suggestions(ds: Dataset = Depends(get_dataset)):
    """Columns that can be predicted, with the task each would produce."""
    df = clean_df(ds)
    out = []
    for c in ds.profile["column_profiles"]:
        sem = c["semantic_type"]
        if sem not in {"numeric", "categorical", "boolean"}:
            continue
        if sem == "categorical" and c["unique"] > automl.MAX_CLASSES:
            continue
        out.append({"column": c["name"], "semantic_type": sem, "unique": c["unique"], "task": automl.detect_task(df[c["name"]], sem)})
    return out


# ---------------------------------------------------------------- training
class TrainIn(BaseModel):
    target: str
    features: list[str] | None = None
    task: str | None = Field(default=None, pattern="^(classification|regression)$")
    name: str | None = Field(default=None, max_length=255)


def _train_job(model_id: str) -> None:
    db = SessionLocal()
    try:
        m = db.get(MLModel, model_id)
        ds = db.get(Dataset, m.dataset_id)
        m.status = "running"
        db.commit()
        try:
            result = automl.train(clean_df(ds), ds.profile, m.target, m.features or None, m.task)
            path = storage.model_path(m.workspace_id, m.id)
            joblib.dump(result.bundle, path, compress=3)
            storage.persist(path)
            m.task = result.task
            m.best_algorithm = result.best_algorithm
            m.metrics = result.metrics
            m.leaderboard = result.leaderboard
            m.feature_importance = result.feature_importance
            m.diagnostics = result.diagnostics
            m.feature_schema = result.feature_schema
            m.features = result.features
            m.status = "succeeded"
        except automl.TrainingError as exc:
            m.status, m.error = "failed", str(exc)
        except Exception as exc:  # unexpected — keep the message short for the UI
            log.exception("Training failed")
            m.status, m.error = "failed", f"Unexpected error: {exc}"[:500]
        m.finished_at = datetime.now(timezone.utc)
        db.commit()
    finally:
        db.close()


@router.post("/datasets/{dataset_id}/models", status_code=202)
def train_model(body: TrainIn, background: BackgroundTasks, ds: Dataset = Depends(get_dataset), db: Session = Depends(get_db)):
    if body.target not in {c["name"] for c in ds.profile["column_profiles"]}:
        raise HTTPException(status_code=422, detail=f"Unknown column '{body.target}'")
    m = MLModel(
        workspace_id=ds.workspace_id,
        dataset_id=ds.id,
        name=(body.name or f"Predict {body.target}")[:255],
        target=body.target,
        task=body.task,
        features=body.features or [],
        status="queued",
    )
    db.add(m)
    db.commit()
    background.add_task(_train_job, m.id)
    return model_out(m)


@router.get("/datasets/{dataset_id}/models")
def list_models(ds: Dataset = Depends(get_dataset), db: Session = Depends(get_db)):
    rows = db.scalars(select(MLModel).where(MLModel.dataset_id == ds.id).order_by(MLModel.created_at.desc())).all()
    return [model_out(m) for m in rows]


@router.get("/models/{model_id}")
def get_one_model(m: MLModel = Depends(get_model)):
    return model_out(m, full=True)


@router.delete("/models/{model_id}", status_code=204)
def delete_model(m: MLModel = Depends(get_model), db: Session = Depends(get_db)):
    storage.remove_file(storage.model_path(m.workspace_id, m.id))
    db.delete(m)
    db.commit()


def load_bundle(m: MLModel) -> dict:
    if m.status != "succeeded":
        raise HTTPException(status_code=409, detail="This model hasn't finished training")
    path = storage.model_path(m.workspace_id, m.id)
    if not storage.ensure_local(path):
        raise HTTPException(status_code=410, detail="Model file is missing — retrain the model")
    return joblib.load(path)


class PredictIn(BaseModel):
    inputs: dict = Field(default_factory=dict)


@router.post("/models/{model_id}/predict")
def predict(body: PredictIn, m: MLModel = Depends(get_model)):
    bundle = load_bundle(m)
    return {"target": m.target, "task": m.task, **automl.predict_rows(bundle, [body.inputs])[0]}


class WhatIfIn(BaseModel):
    scenario: dict = Field(default_factory=dict)
    target_class: str | None = None


@router.post("/models/{model_id}/whatif")
def whatif(body: WhatIfIn, m: MLModel = Depends(get_model)):
    return simulate(load_bundle(m), body.scenario, body.target_class)


# ---------------------------------------------------------------- forecasts
class ForecastIn(BaseModel):
    date_column: str
    value_column: str | None = None
    agg: str = Field(default="sum", pattern="^(sum|mean|median|count|min|max)$")
    freq: str = Field(default="auto", pattern="^(auto|D|W|MS|QS)$")
    horizon: int = Field(default=12, ge=1, le=365)


@router.post("/datasets/{dataset_id}/forecasts", status_code=201)
def create_forecast(body: ForecastIn, ds: Dataset = Depends(get_dataset), db: Session = Depends(get_db)):
    try:
        res = forecast(clean_df(ds), body.date_column, body.value_column, body.agg, body.freq, body.horizon)
    except ForecastError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    f = Forecast(
        workspace_id=ds.workspace_id,
        dataset_id=ds.id,
        date_column=body.date_column,
        value_column=body.value_column or "",
        agg=body.agg if body.value_column else "count",
        freq=res["freq"],
        horizon=res["horizon"],
        method=res["method"],
        metrics=res["metrics"],
        summary=res["summary"],
        result={k: res[k] for k in ("history", "forecast", "backtest", "seasonal_periods")},
    )
    db.add(f)
    db.commit()
    return forecast_out(f)


@router.get("/datasets/{dataset_id}/forecasts")
def list_forecasts(ds: Dataset = Depends(get_dataset), db: Session = Depends(get_db)):
    rows = db.scalars(select(Forecast).where(Forecast.dataset_id == ds.id).order_by(Forecast.created_at.desc())).all()
    return [forecast_out(f, full=False) for f in rows]


@router.get("/forecasts/{forecast_id}")
def get_one_forecast(f: Forecast = Depends(get_forecast)):
    return forecast_out(f)


@router.delete("/forecasts/{forecast_id}", status_code=204)
def delete_forecast(f: Forecast = Depends(get_forecast), db: Session = Depends(get_db)):
    db.delete(f)
    db.commit()


def model_summaries(db: Session, ctx_workspace: str, dataset_id: str) -> list[dict]:
    rows = db.scalars(
        select(MLModel).where(MLModel.dataset_id == dataset_id, MLModel.workspace_id == ctx_workspace, MLModel.status == "succeeded")
        .order_by(MLModel.created_at.desc())
    ).all()
    return [
        {
            "model_id": m.id,
            "target": m.target,
            "task": m.task,
            "algorithm": m.best_algorithm,
            "metrics": m.metrics,
            "top_drivers": [i["feature"] for i in m.feature_importance[:5]],
            "inputs": [f["name"] for f in m.feature_schema],
        }
        for m in rows
    ]


__all__ = ["router", "load_bundle", "model_summaries", "WorkspaceContext", "get_workspace"]
