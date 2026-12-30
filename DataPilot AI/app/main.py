"""DataPilot AI — FastAPI application entry point.

Run locally:  uvicorn app.main:app --reload
"""

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware

from app import storage
from app.api.routes import auth, chat, datasets, ml, reports, workspaces
from app.core.config import settings
from app.core.db import engine, init_db
from app.services.llm.factory import get_llm

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")

API_PREFIX = "/api/v1"


@asynccontextmanager
async def lifespan(_: FastAPI):
    settings.require_clerk()
    settings.STORAGE_DIR.mkdir(parents=True, exist_ok=True)
    init_db()
    storage.init_remote()
    llm = get_llm()
    logging.getLogger("datapilot").info("LLM provider: %s (%s)", llm.name, llm.model if llm.available else "not configured")
    yield


def create_app() -> FastAPI:
    app = FastAPI(title=settings.APP_NAME, version="2.0.0", lifespan=lifespan, docs_url="/docs", openapi_url=f"{API_PREFIX}/openapi.json")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.CORS_ORIGINS,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.exception_handler(storage.StorageError)
    async def storage_error(_: Request, exc: storage.StorageError):
        logging.getLogger("datapilot").error("Storage error: %s", exc)
        return JSONResponse(status_code=503, content={"detail": f"File storage is unavailable: {exc}"})

    for module in (auth, workspaces, datasets, ml, chat, reports):
        app.include_router(module.router, prefix=API_PREFIX)

    @app.get(f"{API_PREFIX}/health", tags=["system"])
    def health():
        return {"status": "ok"}

    @app.get(f"{API_PREFIX}/system", tags=["system"])
    def system():
        llm = get_llm()
        return {
            "version": app.version,
            "llm": {"provider": llm.name, "model": llm.model if llm.available else None, "available": llm.available},
            "limits": {"max_upload_mb": settings.MAX_UPLOAD_MB, "max_rows": settings.MAX_ROWS},
            "auth": {"provider": "clerk"},
            "storage": {"database": engine.dialect.name, "files": "supabase" if settings.supabase_storage_enabled else "local"},
        }

    return app


app = create_app()
