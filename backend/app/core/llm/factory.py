"""The only place that picks a client class for a connection.

Other code goes through
:func:`app.core.llm.registry.get_client_for_purpose`. Per-provider quirks
(Azure deployment URL, OpenRouter JSON mode) live inside the client.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.llm.enums import LlmProtocol, protocol_for
from app.core.llm.stub_client import STUB_URL_PREFIX, StubClient

if TYPE_CHECKING:
    from app.core.llm.base import LlmClient
    from app.models.ai_connection import AiConnection


def get_client(connection: AiConnection) -> LlmClient:
    """Return the adapter implementing :class:`LlmClient` for *connection*.

    Dispatch is on the wire protocol, not the provider, so a new
    OpenAI-compatible provider needs only a frontend descriptor entry. The QA
    fixture's ``stub://`` connection resolves to the in-process stub.
    """
    base_url = getattr(connection, 'api_base_url', '') or ''
    if isinstance(base_url, str) and base_url.startswith(STUB_URL_PREFIX):
        return StubClient(connection)
    protocol = protocol_for(connection.provider)

    if protocol is None:
        # RuntimeError like every "cannot call with this" in this package: an
        # internal invariant, since the resolver refuses capability mismatches
        # before a client is built.
        raise RuntimeError(
            f'{connection.provider} carries no LLM protocol — it is a reader '
            'key, not a model. Bind it to a purpose that wants the reader; '
            'a purpose that completes needs a model.'
        )

    if protocol == LlmProtocol.GOOGLE:
        from app.core.llm.google_client import GoogleClient

        return GoogleClient(connection)

    if protocol == LlmProtocol.ANTHROPIC:
        from app.core.llm.anthropic_client import AnthropicClient

        return AnthropicClient(connection)

    # OPENAI_COMPATIBLE: every other provider, including the local runtimes
    # and the custom one.
    from app.core.llm.openai_client import OpenAiCompatibleClient

    return OpenAiCompatibleClient(connection)
