"""The signed-in user's profile. Sign-up, sign-in and passwords are handled by Clerk."""

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.core.security import get_current_user
from app.models import Membership, User, Workspace

router = APIRouter(prefix="/auth", tags=["auth"])


def user_payload(db: Session, user: User) -> dict:
    rows = db.execute(
        select(Workspace.id, Workspace.name, Membership.role)
        .join(Membership, Membership.workspace_id == Workspace.id)
        .where(Membership.user_id == user.id)
        .order_by(Membership.created_at)
    ).all()
    return {
        "user": {"id": user.id, "name": user.name, "email": user.email, "created_at": user.created_at.isoformat()},
        "workspaces": [{"id": r.id, "name": r.name, "role": r.role} for r in rows],
    }


@router.get("/me")
def me(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    return user_payload(db, user)


class ProfileIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)


@router.patch("/me")
def update_me(body: ProfileIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    user.name = body.name.strip()
    db.commit()
    return user_payload(db, user)
