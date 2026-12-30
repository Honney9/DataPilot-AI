"""Application settings, loaded from environment variables / .env."""

from functools import lru_cache
from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=BASE_DIR / ".env", extra="ignore")

    APP_NAME: str = "DataPilot AI"
    ENV: str = "development"

    # Persistence
    DATABASE_URL: str = f"sqlite:///{(BASE_DIR / 'datapilot.db').as_posix()}"
    STORAGE_DIR: Path = BASE_DIR / "storage"  # local files (a cache when Supabase Storage is on)

    # Supabase Storage (optional). When both are set, files are also kept in a private bucket.
    SUPABASE_URL: str | None = None  # https://<project-ref>.supabase.co
    SUPABASE_SECRET_KEY: str | None = None  # sb_secret_... (or the legacy service_role key) — server only!
    SUPABASE_BUCKET: str = "datapilot"
    SUPABASE_MAX_FILE_MB: int = 50  # Free plan per-file upload limit

    # Clerk authentication (required): all sign-in is handled by Clerk.
    CLERK_PUBLISHABLE_KEY: str | None = None
    CLERK_SECRET_KEY: str | None = None
    CLERK_JWKS_URL: str | None = None  # optional override; derived from the publishable key by default
    CLERK_AUTHORIZED_PARTIES: list[str] | None = None  # allowed `azp` origins; defaults to CORS_ORIGINS

    # HTTP
    CORS_ORIGINS: list[str] = Field(
        default_factory=lambda: ["http://localhost:5173", "http://127.0.0.1:5173", "http://localhost:8080"]
    )

    # Uploads
    MAX_UPLOAD_MB: int = 50
    MAX_ROWS: int = 200_000

    # LLM — provider is one of: auto | anthropic | openai | groq | openrouter | gemini | ollama | none
    LLM_PROVIDER: str = "auto"
    LLM_MODEL: str | None = None
    LLM_BASE_URL: str | None = None
    ANTHROPIC_API_KEY: str | None = None
    OPENAI_API_KEY: str | None = None
    GROQ_API_KEY: str | None = None
    OPENROUTER_API_KEY: str | None = None
    GEMINI_API_KEY: str | None = None

    def require_clerk(self) -> None:
        """Fail fast with a readable message when the Clerk keys are missing."""
        missing = [k for k in ("CLERK_PUBLISHABLE_KEY", "CLERK_SECRET_KEY") if not getattr(self, k)]
        if missing:
            raise RuntimeError(
                f"{' and '.join(missing)} must be set in DataPilot AI/.env. DataPilot uses Clerk for sign-in: "
                "copy the keys from the Clerk dashboard (API keys page)."
            )

    @property
    def supabase_storage_enabled(self) -> bool:
        return bool(self.SUPABASE_URL and self.SUPABASE_SECRET_KEY)


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
