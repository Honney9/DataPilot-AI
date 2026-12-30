"""Select an LLM provider from settings."""

from functools import lru_cache

from app.core.config import settings
from app.services.llm.anthropic_provider import AnthropicProvider
from app.services.llm.base import AgentResult, LLMError, LLMProvider, ToolExecutor, ToolSpec
from app.services.llm.openai_compat import OpenAICompatProvider


class NullProvider:
    """Used when no LLM is configured. Callers fall back to deterministic, rule-based output."""

    name = "none"
    model = "none"
    available = False

    def complete(self, system: str, prompt: str, max_tokens: int = 4000) -> str:
        raise LLMError("No LLM provider is configured")

    def run_tools(self, system: str, history: list[dict], tools: list[ToolSpec], execute: ToolExecutor, max_steps: int = 6) -> AgentResult:
        raise LLMError("No LLM provider is configured")


def _key_for(name: str) -> str | None:
    return {
        "anthropic": settings.ANTHROPIC_API_KEY,
        "openai": settings.OPENAI_API_KEY,
        "groq": settings.GROQ_API_KEY,
        "openrouter": settings.OPENROUTER_API_KEY,
        "gemini": settings.GEMINI_API_KEY,
        "ollama": "ollama",
    }.get(name)


def build_provider(name: str) -> LLMProvider:
    name = name.lower().strip()
    if name == "auto":
        for candidate in ("anthropic", "openai", "groq", "openrouter", "gemini"):
            if _key_for(candidate):
                return build_provider(candidate)
        return NullProvider()
    if name in {"none", "", "off"}:
        return NullProvider()
    if name == "anthropic":
        return AnthropicProvider(settings.ANTHROPIC_API_KEY, settings.LLM_MODEL)
    return OpenAICompatProvider(name, _key_for(name), settings.LLM_MODEL, settings.LLM_BASE_URL)


@lru_cache
def get_llm() -> LLMProvider:
    return build_provider(settings.LLM_PROVIDER)
