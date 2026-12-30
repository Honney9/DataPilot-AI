from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import dataset_out, forecast_out, model_out, report_out
from app.core.db import get_db
from app.core.security import WorkspaceContext, get_current_user, get_workspace
from app.models import Dataset, Forecast, Membership, MLModel, Report, User, Workspace

router = APIRouter(prefix="/workspaces", tags=["workspaces"])


class WorkspaceIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)


class MemberIn(BaseModel):
    email: EmailStr
    role: str = Field(default="member", pattern="^(admin|member)$")


def _require_admin(ctx: WorkspaceContext):
    if ctx.role not in {"owner", "admin"}:
        raise HTTPException(status_code=403, detail="Only workspace owners and admins can do this")


@router.post("", status_code=201)
def create_workspace(body: WorkspaceIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    ws = Workspace(name=body.name.strip())
    db.add(ws)
    db.flush()
    db.add(Membership(user_id=user.id, workspace_id=ws.id, role="owner"))
    db.commit()
    return {"id": ws.id, "name": ws.name, "role": "owner"}


@router.patch("/current")
def rename_workspace(body: WorkspaceIn, ctx: WorkspaceContext = Depends(get_workspace), db: Session = Depends(get_db)):
    _require_admin(ctx)
    ws = db.get(Workspace, ctx.workspace_id)
    ws.name = body.name.strip()
    db.commit()
    return {"id": ws.id, "name": ws.name, "role": ctx.role}


@router.get("/current/overview")
def overview(ctx: WorkspaceContext = Depends(get_workspace), db: Session = Depends(get_db)):
    wid = ctx.workspace_id

    def count(model):
        return db.scalar(select(func.count()).select_from(model).where(model.workspace_id == wid)) or 0

    datasets = db.scalars(select(Dataset).where(Dataset.workspace_id == wid).order_by(Dataset.created_at.desc()).limit(6)).all()
    models = db.scalars(select(MLModel).where(MLModel.workspace_id == wid).order_by(MLModel.created_at.desc()).limit(5)).all()
    forecasts = db.scalars(select(Forecast).where(Forecast.workspace_id == wid).order_by(Forecast.created_at.desc()).limit(5)).all()
    reports = db.scalars(select(Report).where(Report.workspace_id == wid).order_by(Report.created_at.desc()).limit(5)).all()
    names = {d.id: d.name for d in db.scalars(select(Dataset).where(Dataset.workspace_id == wid)).all()}
    return {
        "counts": {"datasets": count(Dataset), "models": count(MLModel), "forecasts": count(Forecast), "reports": count(Report)},
        "total_rows": db.scalar(select(func.coalesce(func.sum(Dataset.n_rows), 0)).where(Dataset.workspace_id == wid)),
        "recent_datasets": [dataset_out(d) for d in datasets],
        "recent_models": [{**model_out(m), "dataset_name": names.get(m.dataset_id)} for m in models],
        "recent_forecasts": [{**forecast_out(f, full=False), "dataset_name": names.get(f.dataset_id)} for f in forecasts],
        "recent_reports": [{**report_out(r), "dataset_name": names.get(r.dataset_id)} for r in reports],
    }


@router.get("/current/members")
def members(ctx: WorkspaceContext = Depends(get_workspace), db: Session = Depends(get_db)):
    rows = db.execute(
        select(User.id, User.name, User.email, Membership.role, Membership.created_at)
        .join(Membership, Membership.user_id == User.id)
        .where(Membership.workspace_id == ctx.workspace_id)
        .order_by(Membership.created_at)
    ).all()
    return [{"id": r.id, "name": r.name, "email": r.email, "role": r.role, "joined_at": r.created_at.isoformat()} for r in rows]


@router.post("/current/members", status_code=201)
def add_member(body: MemberIn, ctx: WorkspaceContext = Depends(get_workspace), db: Session = Depends(get_db)):
    _require_admin(ctx)
    user = db.scalar(select(User).where(func.lower(User.email) == body.email.lower()))
    if user is None:
        raise HTTPException(status_code=404, detail="No account with that email yet — ask them to sign up first")
    exists = db.scalar(select(Membership).where(Membership.user_id == user.id, Membership.workspace_id == ctx.workspace_id))
    if exists:
        raise HTTPException(status_code=409, detail="That person is already a member")
    db.add(Membership(user_id=user.id, workspace_id=ctx.workspace_id, role=body.role))
    db.commit()
    return {"id": user.id, "name": user.name, "email": user.email, "role": body.role}


@router.delete("/current/members/{user_id}", status_code=204)
def remove_member(user_id: str, ctx: WorkspaceContext = Depends(get_workspace), db: Session = Depends(get_db)):
    _require_admin(ctx)
    m = db.scalar(select(Membership).where(Membership.user_id == user_id, Membership.workspace_id == ctx.workspace_id))
    if m is None:
        raise HTTPException(status_code=404, detail="Member not found")
    if m.role == "owner":
        raise HTTPException(status_code=400, detail="The workspace owner can't be removed")
    db.delete(m)
    db.commit()
