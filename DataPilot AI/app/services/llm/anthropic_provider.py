"""Claude via the official Anthropic SDK."""

import anthropic

from app.services.llm.base import AgentResult, LLMError, ToolExecutor, ToolSpec, ToolStep

DEFAULT_MODEL = "claude-opus-5-5"
FALLBACK_MODELS = {"claude-opus-5-5", "claude-opus-5", "claude-fable-5-2", "claude-fable-5-1", "claude-sonnet-5-5"}
NO_EFFORT_PREFIXES = ("claude-haiku-4", "claude-sonnet-4-5", "claude-3")
REFUSAL_TEXT = "I can't help with that request. Try rephrasing it as a question about your data."


class AnthropicProvider:
    name = "anthropic"

    def __init__(self, api_key: str | None, model: str | None = None, effort: str = "medium"):
        self.model = model or DEFAULT_MODEL
        self.effort = effort
        self.available = bool(api_key)
        self._client = anthropic.Anthropic(api_key=api_key, max_retries=2, timeout=120.0) if api_key else None

    def _create(self, **kwargs):
        if self._client is None:
            raise LLMError("Anthropic API key is not configured")
        extra: dict = {}
        if self.model in FALLBACK_MODELS:
            # Server-side fallback re-runs a declined request on a fallback model in the same call.
            extra = {"betas": ["server-side-fallback-2026-07-01"], "fallbacks": "default"}
        if not self.model.startswith(NO_EFFORT_PREFIXES):
            extra["output_config"] = {"effort": self.effort}
        try:
            return self._client.beta.messages.create(
                model=self.model, max_tokens=kwargs.pop("max_tokens", 16000), **extra, **kwargs
            )
        except anthropic.AuthenticationError as exc:
            raise LLMError("Anthropic rejected the API key") from exc
        except anthropic.NotFoundError as exc:
            raise LLMError(f"model '{self.model}' isn't available — set LLM_MODEL in the backend .env") from exc
        except anthropic.RateLimitError as exc:
            raise LLMError("Anthropic rate limit reached — try again shortly") from exc
        except anthropic.APIStatusError as exc:
            raise LLMError(f"Anthropic API error ({exc.status_code}): {exc.message}") from exc
        except anthropic.APIConnectionError as exc:
            raise LLMError("Could not reach the Anthropic API") from exc

    @staticmethod
    def _text(response) -> str:
        return "\n".join(b.text for b in response.content if b.type == "text").strip()

    def complete(self, system: str, prompt: str, max_tokens: int = 4000) -> str:
        response = self._create(system=system, messages=[{"role": "user", "content": prompt}], max_tokens=max_tokens)
        if response.stop_reason == "refusal":
            return REFUSAL_TEXT
        return self._text(response)

    def run_tools(self, system: str, history: list[dict], tools: list[ToolSpec], execute: ToolExecutor, max_steps: int = 6) -> AgentResult:
        tool_defs = [{"name": t.name, "description": t.description, "input_schema": t.parameters} for t in tools]
        messages: list[dict] = [{"role": m["role"], "content": m["content"]} for m in history]
        steps: list[ToolStep] = []

        for _ in range(max_steps + 1):
            response = self._create(system=system, messages=messages, tools=tool_defs, tool_choice={"type": "auto"})
            if response.stop_reason == "refusal":
                return AgentResult(text=REFUSAL_TEXT, steps=steps, stop_reason="refusal")
            if response.stop_reason == "pause_turn":
                messages.append({"role": "assistant", "content": response.content})
                continue
            tool_uses = [b for b in response.content if b.type == "tool_use"]
            if response.stop_reason != "tool_use" or not tool_uses:
                return AgentResult(text=self._text(response), steps=steps, stop_reason=response.stop_reason or "end_turn")

            # Keep the full content (incl. thinking blocks) so the conversation stays valid.
            messages.append({"role": "assistant", "content": response.content})
            results = []
            for block in tool_uses:
                args = block.input if isinstance(block.input, dict) else {}
                try:
                    output, is_error = execute(block.name, args), False
                except Exception as exc:  # report tool failures back to the model
                    output, is_error = f"Error: {exc}", True
                steps.append(ToolStep(tool=block.name, input=args, output_preview=output[:400], is_error=is_error))
                results.append({"type": "tool_result", "tool_use_id": block.id, "content": output, "is_error": is_error})
            messages.append({"role": "user", "content": results})

        # Step budget exhausted: ask for a final answer without tools.
        messages.append({"role": "user", "content": "Please give your final answer now using the results above."})
        response = self._create(system=system, messages=messages, tools=tool_defs, tool_choice={"type": "none"})
        return AgentResult(text=self._text(response), steps=steps, stop_reason="max_steps")
