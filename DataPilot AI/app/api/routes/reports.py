import logging
from datetime import datetime, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import storage
from app.api.deps import forecast_out, get_dataset, get_report, model_out, report_out
from app.api.routes.datasets import insights_for
from app.core.db import SessionLocal, get_db
from app.models import Dataset, Forecast, MLModel, Report
from app.services.llm.factory import get_llm
from app.services.reports import build_content, render_pdf

log = logging.getLogger(__name__)
router = APIRouter(tags=["reports"])


class ReportIn(BaseModel):
    title: str | None = Field(default=None, max_length=255)
    include_models: bool = True
    include_forecasts: bool = True


def _report_job(report_id: str, include_models: bool, include_forecasts: bool) -> None:
    db = SessionLocal()
    try:
        r = db.get(Report, report_id)
        ds = db.get(Dataset, r.dataset_id)
        r.status = "running"
        db.commit()
        try:
            models, forecasts = [], []
            if include_models:
                rows = db.scalars(
                    select(MLModel).where(MLModel.dataset_id == ds.id, MLModel.status == "succeeded").order_by(MLModel.created_at.desc()).limit(2)
                ).all()
                models = [model_out(m, full=True) for m in rows]
            if include_forecasts:
                rows = db.scalars(select(Forecast).where(Forecast.dataset_id == ds.id).order_by(Forecast.created_at.desc()).limit(2)).all()
                forecasts = [forecast_out(f) for f in rows]
            content = build_content(r.title, {"name": ds.name}, ds.profile, insights_for(ds), models, forecasts, get_llm())
            pdf_path = storage.report_path(r.workspace_id, r.id)
            render_pdf(content, pdf_path)
            storage.persist(pdf_path)
            r.content = content
            r.status = "succeeded"
        except Exception as exc:
            log.exception("Report generation failed")
            r.status, r.error = "failed", str(exc)[:500]
        r.finished_at = datetime.now(timezone.utc)
        db.commit()
    finally:
        db.close()


@router.post("/datasets/{dataset_id}/reports", status_code=202)
def create_report(body: ReportIn, background: BackgroundTasks, ds: Dataset = Depends(get_dataset), db: Session = Depends(get_db)):
    r = Report(workspace_id=ds.workspace_id, dataset_id=ds.id, title=(body.title or f"{ds.name} — Business Report").strip()[:255])
    db.add(r)
    db.commit()
    background.add_task(_report_job, r.id, body.include_models, body.include_forecasts)
    return report_out(r)


@router.get("/datasets/{dataset_id}/reports")
def list_reports(ds: Dataset = Depends(get_dataset), db: Session = Depends(get_db)):
    rows = db.scalars(select(Report).where(Report.dataset_id == ds.id).order_by(Report.created_at.desc())).all()
    return [report_out(r) for r in rows]


@router.get("/reports/{report_id}")
def get_one(r: Report = Depends(get_report)):
    return report_out(r, full=True)


@router.get("/reports/{report_id}/pdf")
def download_pdf(r: Report = Depends(get_report)):
    path = storage.report_path(r.workspace_id, r.id)
    if r.status != "succeeded" or not storage.ensure_local(path):
        raise HTTPException(status_code=404, detail="The PDF isn't ready yet")
    safe = "".join(ch if ch.isalnum() or ch in "-_ " else "_" for ch in r.title)[:80].strip() or "report"
    return FileResponse(path, media_type="application/pdf", filename=f"{safe}.pdf")


@router.delete("/reports/{report_id}", status_code=204)
def delete_report(r: Report = Depends(get_report), db: Session = Depends(get_db)):
    storage.remove_file(storage.report_path(r.workspace_id, r.id))
    db.delete(r)
    db.commit()
