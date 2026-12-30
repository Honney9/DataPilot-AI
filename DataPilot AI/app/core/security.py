"""Request-scoped auth dependencies. Sign-in is handled entirely by Clerk."""

from dataclasses import dataclass

from fastapi import Depends, Header, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core import clerk
from app.core.db import get_db
from app.models import Membership, User, Workspace

_bearer = HTTPBearer(auto_error=False)


def _unauthorized(detail: str = "Not authenticated") -> HTTPException:
    return HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=detail, headers={"WWW-Authenticate": "Bearer"})


def create_user_with_workspace(db: Session, *, email: str, name: str, clerk_user_id: str) -> User:
    """Create a user plus their first workspace (they become its owner). Commits."""
    user = User(email=email.lower(), name=name, clerk_user_id=clerk_user_id)
    ws = Workspace(name=f"{name.split()[0]}'s workspace" if name.strip() else "My workspace")
    db.add_all([user, ws])
    db.flush()
    db.add(Membership(user_id=user.id, workspace_id=ws.id, role="owner"))
    db.commit()
    return user


def get_current_user(
    creds: HTTPAuthorizationCredentials | None = Depends(_bearer),
    db: Session = Depends(get_db),
) -> User:
    """Resolve (and on first sight, provision) the local user behind a Clerk session token."""
    if creds is None:
        raise _unauthorized()
    try:
        claims = clerk.verify_session_token(creds.credentials)
    except clerk.ClerkError as exc:
        raise _unauthorized(str(exc))
    clerk_id = claims["sub"]
    user = db.scalar(select(User).where(User.clerk_user_id == clerk_id))
    if user is not None:
        return user

    try:
        email, name = clerk.fetch_user_profile(clerk_id)
    except clerk.ClerkError as exc:
        raise HTTPException(status_code=503, detail=str(exc))
    try:
        return create_user_with_workspace(db, email=email, name=name, clerk_user_id=clerk_id)
    except IntegrityError:
        # A parallel request provisioned the same user first, or the email belongs to another Clerk account.
        db.rollback()
        user = db.scalar(select(User).where(User.clerk_user_id == clerk_id))
        if user is None:
            raise HTTPException(status_code=409, detail="This email is already linked to another account")
        return user


@dataclass
class WorkspaceContext:
    user: User
    workspace_id: str
    role: str


def get_workspace(
    x_workspace_id: str | None = Header(default=None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> WorkspaceContext:
    """Resolve the active workspace from the `X-Workspace-Id` header (or the user's first workspace)."""
    stmt = select(Membership).where(Membership.user_id == user.id)
    if x_workspace_id:
        stmt = stmt.where(Membership.workspace_id == x_workspace_id)
    membership = db.scalars(stmt.order_by(Membership.created_at)).first()
    if membership is None:
        raise HTTPException(status_code=403, detail="You do not have access to this workspace")
    return WorkspaceContext(user=user, workspace_id=membership.workspace_id, role=membership.role)
