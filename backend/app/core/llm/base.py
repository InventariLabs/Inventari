"""Protocol and request/response dataclasses of the Core LLM layer.

A structural ``Protocol``, so adapters need not inherit from Core. The
dataclasses stay flat: they cross the network as JSON.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Protocol, runtime_checkable


@dataclass
class LlmRequest:
    """A single call into an LLM client.

    ``temperature`` and ``max_tokens`` override the connection's defaults.
    """

    prompt: str
    images: list[bytes] | None = None
    system_prompt: str | None = None
    json_schema: dict[str, Any] | None = None
    temperature: float | None = None
    max_tokens: int | None = None
    # Ask the provider to skip chain-of-thought. Reasoning models bill it inside
    # ``completion_tokens``, so a fixed ``max_tokens`` budget can end with empty
    # or truncated content.
    disable_reasoning: bool = False


@dataclass
class LlmResponse:
    """A single response from an LLM client.

    ``usage`` is never None (``prompt_tokens``, ``completion_tokens``,
    ``total_tokens``). ``raw`` keeps the provider's response for debugging or
    chain-of-thought text; keep it small.

    ``finish_reason`` separates an answer from a budget spent on thinking. It is
    the provider's own word (``length``, ``stop``, ``max_tokens``,
    ``MAX_TOKENS``), or ``None`` when the provider gave none.
    """

    content: str
    usage: dict[str, int] = field(default_factory=dict)
    raw: Any = None
    finish_reason: str | None = None


@runtime_checkable
class LlmClient(Protocol):
    """Adapter contract: ``complete`` for chat, ``list_models`` for connection
    testing and model discovery. Satisfied structurally, without inheritance.
    """

    @property
    def connection_name(self) -> str | None:
        """The :class:`AiConnection`'s name, so a failure message can say which
        one answered; ``None`` when built without a connection row.
        """

    @property
    def model_name(self) -> str | None:
        """The model the connection points at, or ``None`` when unknown."""

    @property
    def connection_provider(self) -> str | None:
        """The provider behind this client (``ollama``, ``openrouter``, …), for
        per-provider cost in the usage ledger; ``None`` without a connection row.
        """

    async def complete(self, request: LlmRequest) -> LlmResponse: ...

    async def list_models(self) -> list[str]: ...
