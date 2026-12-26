"""Enums for LLM providers, wire protocols and capabilities.

The string values are persisted in ``ai_connections.provider`` and mirrored in
``frontend/src/types/ai.ts``: renaming one is a breaking change.

``LlmProvider`` is what the user picks; ``LlmProtocol`` is what the client
speaks, and the factory dispatches on the protocol (``protocol_for``).
"""

from __future__ import annotations

from enum import StrEnum


class LlmProvider(StrEnum):
    # Cloud — native SDK adapters or distinct auth
    OPENAI = 'openai'
    ANTHROPIC = 'anthropic'
    GOOGLE = 'google'

    # Aggregator
    OPENROUTER = 'openrouter'

    # Specialist / regional — OpenAI-compatible HTTP, only base_url differs
    GROQ = 'groq'
    DEEPSEEK = 'deepseek'
    MISTRAL = 'mistral'
    TOGETHER = 'together'
    XAI = 'xai'
    MINIMAX = 'minimax'
    GLM = 'glm'
    MIMO = 'mimo'

    # Local runtimes — OpenAI-compatible /v1 servers
    OLLAMA = 'ollama'
    LM_STUDIO = 'lm_studio'
    VLLM = 'vllm'

    # Escape hatch — user-supplied base_url + key
    OPENAI_COMPATIBLE = 'custom'

    # Reader service — a page-fetch key, not an LLM endpoint. No client is
    # built for it (``protocol_for`` answers ``None``) and the connection
    # test probes the reader directly instead of listing models.
    JINA = 'jina'


class LlmProtocol(StrEnum):
    """The actual wire protocol an adapter speaks. Many providers map to one."""

    OPENAI_COMPATIBLE = 'openai_compatible'
    ANTHROPIC = 'anthropic'
    GOOGLE = 'google'


_OPENAI_COMPATIBLE_PROVIDERS: frozenset[str] = frozenset(
    {
        LlmProvider.OPENAI.value,
        LlmProvider.OPENROUTER.value,
        LlmProvider.GROQ.value,
        LlmProvider.DEEPSEEK.value,
        LlmProvider.MISTRAL.value,
        LlmProvider.TOGETHER.value,
        LlmProvider.XAI.value,
        LlmProvider.MINIMAX.value,
        LlmProvider.GLM.value,
        LlmProvider.MIMO.value,
        LlmProvider.OLLAMA.value,
        LlmProvider.LM_STUDIO.value,
        LlmProvider.VLLM.value,
        LlmProvider.OPENAI_COMPATIBLE.value,
    }
)


def protocol_for(provider: str) -> LlmProtocol | None:
    """Return the wire protocol for *provider*.

    Unknown providers default to OPENAI_COMPATIBLE, the de-facto standard.
    The Jina reader is not a model and answers ``None``: the client factory
    refuses it, and the create form asks it for no base URL.
    """
    if provider == LlmProvider.JINA.value:
        return None
    if provider == LlmProvider.ANTHROPIC.value:
        return LlmProtocol.ANTHROPIC
    if provider == LlmProvider.GOOGLE.value:
        return LlmProtocol.GOOGLE
    return LlmProtocol.OPENAI_COMPATIBLE


class LlmCapability(StrEnum):
    """What a connection can do, stored as a JSONB list on ``AiConnection``.

    The registry resolver refuses a connection that lacks the purpose's
    required capability.
    """

    VISION = 'vision'
    TEXT = 'text'
    # A page-fetch key for an external reader: a purpose with this capability
    # builds no LlmClient, the consumer reads the key and fetches itself.
    URL_FETCH = 'url_fetch'
    # Future: EMBEDDING, TTS, STT
