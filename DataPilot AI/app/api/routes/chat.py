"""Conversations with the data assistant."""

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import clean_df, get_dataset
from app.api.routes.datasets import insights_for
from app.api.routes.ml import load_bundle, model_summaries
from app.core.db import get_db
from app.core.security import WorkspaceContext, get_workspace
from app.models import Conversation, Dataset, Message, MLModel
from app.services import assistant
from app.services.llm.factory import get_llm

router = APIRouter(tags=["assistant"])
HISTORY_LIMIT = 12


def _msg(m: Message) -> dict:
    return {"id": m.id, "role": m.role, "content": m.content, "created_at": m.created_at.isoformat(), **(m.extra or {})}


def _conv(c: Conversation, with_messages: bool = False) -> dict:
    out = {"id": c.id, "dataset_id": c.dataset_id, "title": c.title, "created_at": c.created_at.isoformat()}
    if with_messages:
        out["messages"] = [_msg(m) for m in c.messages]
    return out


def _get_conv(conversation_id: str, ctx: WorkspaceContext, db: Session) -> Conversation:
    c = db.get(Conversation, conversation_id)
    if c is None or c.workspace_id != ctx.workspace_id or c.user_id != ctx.user.id:
        raise HTTPException(status_code=404, detail="Conversation not found")
    return c


@router.get("/datasets/{dataset_id}/conversations")
def list_conversations(ds: Dataset = Depends(get_dataset), ctx: WorkspaceContext = Depends(get_workspace), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(Conversation).where(Conversation.dataset_id == ds.id, Conversation.user_id == ctx.user.id).order_by(Conversation.created_at.desc())
    ).all()
    return [_conv(c) for c in rows]


@router.post("/datasets/{dataset_id}/conversations", status_code=201)
def create_conversation(ds: Dataset = Depends(get_dataset), ctx: WorkspaceContext = Depends(get_workspace), db: Session = Depends(get_db)):
    c = Conversation(workspace_id=ds.workspace_id, dataset_id=ds.id, user_id=ctx.user.id)
    db.add(c)
    db.commit()
    return _conv(c, with_messages=True)


@router.get("/conversations/{conversation_id}")
def get_conversation(conversation_id: str, ctx: WorkspaceContext = Depends(get_workspace), db: Session = Depends(get_db)):
    return _conv(_get_conv(conversation_id, ctx, db), with_messages=True)


@router.delete("/conversations/{conversation_id}", status_code=204)
def delete_conversation(conversation_id: str, ctx: WorkspaceContext = Depends(get_workspace), db: Session = Depends(get_db)):
    db.delete(_get_conv(conversation_id, ctx, db))
    db.commit()


class MessageIn(BaseModel):
    content: str = Field(min_length=1, max_length=4000)


@router.post("/conversations/{conversation_id}/messages")
def send_message(conversation_id: str, body: MessageIn, ctx: WorkspaceContext = Depends(get_workspace), db: Session = Depends(get_db)):
    conv = _get_conv(conversation_id, ctx, db)
    ds = db.get(Dataset, conv.dataset_id)
    user_msg = Message(conversation_id=conv.id, role="user", content=body.content.strip())
    db.add(user_msg)
    if conv.title == "New conversation":
        conv.title = body.content.strip()[:80]
    db.commit()

    history = [{"role": m.role, "content": m.content} for m in conv.messages[-HISTORY_LIMIT:]]

    def load_model(model_id: str) -> dict:
        m = db.get(MLModel, model_id)
        if m is None or m.dataset_id != ds.id:
            raise ValueError(f"Unknown model '{model_id}'")
        return load_bundle(m)

    reply = assistant.answer(
        get_llm(),
        ds.name,
        clean_df(ds),
        ds.profile,
        insights_for(ds),
        history,
        model_summaries(db, ctx.workspace_id, ds.id),
        load_model,
    )
    extra = {k: reply[k] for k in ("steps", "table", "chart", "provider")}
    bot = Message(conversation_id=conv.id, role="assistant", content=reply["content"], extra=extra)
    db.add(bot)
    db.commit()
    return {"user_message": _msg(user_msg), "assistant_message": _msg(bot)}
