"""How long one model call may take, by the kind of provider behind it.

Clients take their timeout from here, never as a literal: a model on the
user's own graphics card takes minutes, and a short limit reports it as an
unreachable provider.
"""

from __future__ import annotations

from app.core.llm.enums import LlmProvider

#: Runtimes on hardware the user owns. Only these get the long limit: a cloud
#: endpoint silent for a minute is a broken call holding a request slot.
LOCAL_RUNTIMES = frozenset(
    {LlmProvider.OLLAMA.value, LlmProvider.LM_STUDIO.value, LlmProvider.VLLM.value}
)


def request_timeout(provider: str | None) -> float:
    """Seconds a completion call may take for a connection of *provider*.

    An unknown or missing provider gets the shorter, remote limit.
    """
    from app.config import settings

    if provider in LOCAL_RUNTIMES:
        return float(settings.LLM_LOCAL_REQUEST_TIMEOUT_SECONDS)
    return float(settings.LLM_REQUEST_TIMEOUT_SECONDS)
