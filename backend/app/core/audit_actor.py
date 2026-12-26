"""Who the journal should say acted, when it was not a person.

An API key authenticates as its owner, so without this its entries read like
the owner's, and nothing would say what a revoked key did. The key is known
only where the request is authenticated (``identity_service``) and the journal
is written from many call sites, so the actor travels beside the request:
:func:`set_api_key_actor`, :func:`current_actor`, and
:func:`audit_actor_scope` around every request.
"""

from __future__ import annotations

from collections.abc import AsyncGenerator
from contextvars import ContextVar

#: The ``meta_data`` key of the actor, reserved for the journal's writer.
ACTOR_KEY = 'actor'

#: ``actor.type`` for an API key. A person's request writes no actor at all.
ACTOR_TYPE_API_KEY = 'api_key'

_actor: ContextVar[dict[str, str] | None] = ContextVar('audit_actor', default=None)

#: Whether the key belongs to an assistant account; not part of ``_actor``,
#: which is journalled as it is. Background tasks copy the context, so they
#: keep it.
_assistant: ContextVar[bool] = ContextVar('assistant_is_acting', default=False)


def set_api_key_actor(
    key_prefix: str, key_name: str = '', *, is_assistant: bool = False
) -> None:
    """Record that the request in flight authenticated with an API key.

    The name is copied into entries, so it outlives a revoked key.
    """
    actor = {'type': ACTOR_TYPE_API_KEY, 'key_prefix': key_prefix}
    if key_name:
        actor['key_name'] = key_name
    _actor.set(actor)
    _assistant.set(is_assistant)


def assistant_is_acting() -> bool:
    """Whether the work in flight was asked for with an assistant's key."""
    return _assistant.get()


def current_actor() -> dict[str, str] | None:
    """The credential behind the request in flight.

    ``None`` for a person, and outside a request (scheduler, CLI job).
    """
    return _actor.get()


def current_api_key_name() -> str | None:
    """The key's name, or its prefix if unnamed, for a product's history.

    ``None`` for a person.
    """
    actor = _actor.get()
    if actor is None:
        return None
    return actor.get('key_name') or actor.get('key_prefix')


async def audit_actor_scope() -> AsyncGenerator[None]:
    """One actor context per request: empty at the start, dropped at the end.

    Declared on the app, since any endpoint may write to the journal.
    """
    token = _actor.set(None)
    assistant_token = _assistant.set(False)
    try:
        yield
    finally:
        _assistant.reset(assistant_token)
        _actor.reset(token)
