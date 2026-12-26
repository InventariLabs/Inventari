"""Core LLM infrastructure, vertical-neutral: connections, clients, purposes.

Feature code gets a client through
:func:`app.core.llm.registry.get_client_for_purpose`, never by branching on a
``provider`` string.
"""

from app.core.llm.enums import LlmCapability, LlmProvider

__all__ = ['LlmProvider', 'LlmCapability']
