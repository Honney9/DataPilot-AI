"""Any OpenAI-compatible chat-completions API: OpenAI, Groq, OpenRouter, Gemini (OpenAI endpoint), Ollama."""

import json

import openai

from app.services.llm.base import AgentResult, LLMError, ToolExecutor, ToolSpec, ToolStep

PRESETS = {
    "openai": {"base_url": None, "model": "gpt-4o-mini"},
    "groq": {"base_url": "https://api.groq.com/openai/v1", "model": "openai/gpt-oss-120b"},
    "openrouter": {"base_url": "https://openrouter.ai/api/v1", "model": "meta-llama/llama-3.3-70b-instruct"},
    "gemini": {"base_url": "https://generativelanguage.googleapis.com/v1beta/openai/", "model": "gemini-2.0-flash"},
    "ollama": {"base_url": "http://localhost:11434/v1", "model": "llama3.1"},
}


class OpenAICompatProvider:
    def __init__(self, name: str, api_key: str | None, model: str | None = None, base_url: str | None = None):
        preset = PRESETS.get(name, PRESETS["openai"])
        self.name = name
        self.model = model or preset["model"]
        key = api_key or ("ollama" if name == "ollama" else None)
        self.available = bool(key)
        self._client = (
            openai.OpenAI(api_key=key, base_url=base_url or preset["base_url"], max_retries=2, timeout=120.0) if key else None
        )

    def _create(self, **kwargs):
        if self._client is None:
            raise LLMError(f"{self.name} API key is not configured")
        try:
            return self._client.chat.completions.create(model=self.model, **kwargs)
        except openai.AuthenticationError as exc:
            raise LLMError(f"{self.name} rejected the API key") from exc
        except openai.RateLimitError as exc:
            raise LLMError(f"{self.name} rate limit reached — try again shortly") from exc
        except openai.NotFoundError as exc:
            raise LLMError(f"model '{self.model}' isn't available on {self.name} — set LLM_MODEL in the backend .env") from exc
        except openai.APIStatusError as exc:
            raise LLMError(f"{self.name} API error ({exc.status_code})") from exc
        except openai.APIConnectionError as exc:
            raise LLMError(f"Could not reach the {self.name} API") from exc

    def complete(self, system: str, prompt: str, max_tokens: int = 4000) -> str:
        r = self._create(
            messages=[{"role": "system", "content": system}, {"role": "user", "content": prompt}], max_tokens=max_tokens
        )
        return (r.choices[0].message.content or "").strip()

    def run_tools(self, system: str, history: list[dict], tools: list[ToolSpec], execute: ToolExecutor, max_steps: int = 6) -> AgentResult:
        tool_defs = [
            {"type": "function", "function": {"name": t.name, "description": t.description, "parameters": t.parameters}}
            for t in tools
        ]
        messages: list[dict] = [{"role": "system", "content": system}, *history]
        steps: list[ToolStep] = []

        for _ in range(max_steps):
            r = self._create(messages=messages, tools=tool_defs, tool_choice="auto", max_tokens=4000)
            msg = r.choices[0].message
            calls = msg.tool_calls or []
            if not calls:
                return AgentResult(text=(msg.content or "").strip(), steps=steps)
            messages.append(
                {
                    "role": "assistant",
                    "content": msg.content or "",
                    "tool_calls": [
                        {"id": c.id, "type": "function", "function": {"name": c.function.name, "arguments": c.function.arguments}}
                        for c in calls
                    ],
                }
            )
            for c in calls:
                try:
                    args = json.loads(c.function.arguments or "{}")
                    if not isinstance(args, dict):
                        raise ValueError("tool arguments must be an object")
                    output, is_error = execute(c.function.name, args), False
                except Exception as exc:
                    args, output, is_error = {}, f"Error: {exc}", True
                steps.append(ToolStep(tool=c.function.name, input=args, output_preview=output[:400], is_error=is_error))
                messages.append({"role": "tool", "tool_call_id": c.id, "content": output})

        messages.append({"role": "user", "content": "Please give your final answer now using the results above."})
        r = self._create(messages=messages, max_tokens=4000)
        return AgentResult(text=(r.choices[0].message.content or "").strip(), steps=steps, stop_reason="max_steps")
