"""Provider-agnostic LLM interface."""

from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Protocol


@dataclass
class ToolSpec:
    name: str
    description: str
    parameters: dict  # JSON schema for the input object


@dataclass
class ToolStep:
    tool: str
    input: dict
    output_preview: str
    is_error: bool = False


@dataclass
class AgentResult:
    text: str
    steps: list[ToolStep] = field(default_factory=list)
    stop_reason: str = "end_turn"


# Executes a tool call: (name, input) -> result text. Raise to signal a tool error.
ToolExecutor = Callable[[str, dict], str]


class LLMProvider(Protocol):
    name: str
    model: str
    available: bool

    def complete(self, system: str, prompt: str, max_tokens: int = 4000) -> str:
        """Single-turn text completion."""
        ...

    def run_tools(
        self,
        system: str,
        history: list[dict],
        tools: list[ToolSpec],
        execute: ToolExecutor,
        max_steps: int = 6,
    ) -> AgentResult:
        """Run an agentic tool-use loop. `history` is [{role: user|assistant, content: str}], last item = user."""
        ...


class LLMError(RuntimeError):
    pass
