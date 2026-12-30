"""Database engine, session factory and declarative base.

DATABASE_URL may be SQLite (default) or Postgres, e.g. Supabase:
    postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres
"""

from collections.abc import Generator

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.core.config import settings


class Base(DeclarativeBase):
    pass


def normalize_url(url: str) -> str:
    """Accept the plain `postgresql://` / `postgres://` URLs Supabase shows and use the psycopg 3 driver."""
    for prefix in ("postgres://", "postgresql://"):
        if url.startswith(prefix):
            return "postgresql+psycopg://" + url[len(prefix):]
    return url


def _make_engine(url: str):
    url = normalize_url(url)
    kwargs: dict = {"pool_pre_ping": True}
    if url.startswith("sqlite"):
        kwargs["connect_args"] = {"check_same_thread": False}
    elif url.startswith("postgresql"):
        connect_args: dict = {"connect_timeout": 10}
        if "supabase" in url and "sslmode=" not in url:
            connect_args["sslmode"] = "require"
        if ":6543/" in url:
            # Supabase transaction pooler doesn't support prepared statements.
            connect_args["prepare_threshold"] = None
        kwargs["connect_args"] = connect_args
        # Free-plan poolers allow few connections; keep the pool small and recycle idle ones.
        kwargs.update(pool_size=5, max_overflow=5, pool_recycle=300)
    return create_engine(url, **kwargs)


engine = _make_engine(settings.DATABASE_URL)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def init_db() -> None:
    from app import models  # noqa: F401  (register tables)

    try:
        Base.metadata.create_all(bind=engine)
    except OperationalError as exc:
        host = engine.url.host or ""
        if host.startswith("db.") and host.endswith(".supabase.co"):
            raise RuntimeError(
                "Can't reach Supabase's direct connection (it is IPv6-only on the Free plan). In the Supabase "
                "dashboard click Connect -> 'Session pooler' and use that URL as DATABASE_URL instead "
                "(user 'postgres.<project-ref>', host '...pooler.supabase.com')."
            ) from exc
        raise
    _migrate()
    _enable_rls()


def _migrate() -> None:
    """Tiny forward-only migrations for databases created by older versions."""
    insp = inspect(engine)
    if "users" in insp.get_table_names():
        cols = {c["name"] for c in insp.get_columns("users")}
        with engine.begin() as conn:
            if "clerk_user_id" not in cols:
                conn.execute(text("ALTER TABLE users ADD COLUMN clerk_user_id VARCHAR(64)"))
                conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_users_clerk_user_id ON users (clerk_user_id)"))
            if "password_hash" in cols:  # built-in email/password login was removed; Clerk handles sign-in
                conn.execute(text("ALTER TABLE users DROP COLUMN password_hash"))


def _enable_rls() -> None:
    """On Postgres, turn on Row Level Security for every app table.

    Supabase exposes the `public` schema through its REST API to anyone holding the project's
    publishable/anon key. With RLS on and no policies, that API can't read or write these tables,
    while the backend (connecting as the table owner) is unaffected.
    """
    if engine.dialect.name != "postgresql":
        return
    with engine.begin() as conn:
        for table in Base.metadata.sorted_tables:
            conn.execute(text(f'ALTER TABLE "{table.name}" ENABLE ROW LEVEL SECURITY'))
