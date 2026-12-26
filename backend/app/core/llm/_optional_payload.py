"""Body keys that are an optimisation, and what to do when one is refused.

``response_format`` (structured output), ``reasoning`` and ``thinking`` (two
spellings of "do not think out loud") are not the request itself. Most providers
ignore a key they do not know, some answer 400; dropping the key beats losing
the request, since the answer still passes the parser and the retry. Shared
with the Anthropic adapter, which sends ``thinking`` too.
"""

from __future__ import annotations

import time
from typing import Any, Protocol

from app.core.llm._outbound import route_base_url

__all__ = [
    'OPTIONAL_PAYLOAD_KEYS',
    'rejected_optional_key',
    'remember_rejected_key',
    'remembered_rejections',
]

OPTIONAL_PAYLOAD_KEYS = ('response_format', 'reasoning', 'thinking')

#: Words that mean "I do not know that key" without saying which one.
_REJECTION_WORDS = ('unknown', 'unsupported', 'unrecognized', 'not supported')

#: Which to give up first when the provider will not say which key it means:
#: the reasoning switches cost the least, structured output goes last.
_GIVE_UP_ORDER = ('thinking', 'reasoning', 'response_format')


class _HttpAnswer(Protocol):
    """As much of a response as this decision needs."""

    @property
    def status_code(self) -> int: ...

    @property
    def text(self) -> str: ...


def rejected_optional_key(response: _HttpAnswer, payload: dict[str, Any]) -> str | None:
    """The optional key this 400 is complaining about, if it is one of ours.

    Read off the provider's own words: retrying on every 400 would mask a
    malformed request, and stripping a key never named would add a failure.
    """
    if response.status_code != 400:
        return None
    error_text = response.text.lower()

    named = [
        key for key in OPTIONAL_PAYLOAD_KEYS if key in payload and key in error_text
    ]
    if named:
        return named[0]
    # Structured output is often refused under its inner name.
    if 'json_schema' in error_text and 'response_format' in payload:
        return 'response_format'
    # A refusal that names nothing: one guess; a second 400 reaches the caller.
    if any(word in error_text for word in _REJECTION_WORDS):
        return next((key for key in _GIVE_UP_ORDER if key in payload), None)
    return None


#: How long a refusal is trusted. It can go stale: an OpenRouter model id is a
#: pool of hosts that disagree on unknown keys.
_REJECTION_TTL_SECONDS = 3600.0

#: The memory is per process (``WEB_CONCURRENCY``, 4 by default), so a route
#: pays the wasted call once per worker per hour, and again after an eviction or
#: restart. Sharing it through Redis would add a round trip and a way to fail to
#: every LLM call to save those few.
#:
#: Ceiling on remembered route/key pairs. Address and model are free text, so
#: the keyspace is unbounded; in practice an entry needs a billed 400 and stays
#: in the tens. There are three keys, so 86 routes refusing all of them would
#: fill it. Past it the oldest goes first, whatever its organization, which
#: costs one question asked again.
#:
#: Core decision: modules get this memory through the client APIs and cannot
#: change what counts as the same route (:func:`route_base_url`) or keep their
#: own refusals apart, so two spellings of one route share one memory.
_MAX_MEMORY_ENTRIES = 256

#: (connection identity, payload key) → monotonic time of the last refusal.
_refused_since: dict[tuple[tuple[Any, ...], str], float] = {}


def _connection_key(connection: Any) -> tuple[Any, ...]:
    """One memory per route: organization or row, provider, address and model.

    Model and address are in a saved row's key too, because both can be edited
    and the refusal belongs to them. The address is the one actually sent to
    (:func:`route_base_url`). A draft ("test connection" before saving) has no
    row id and is keyed by organization, so one org's strict host never
    silences another's key.

    A tuple, not a joined string: free text could make two routes one key.
    """
    row_id = getattr(connection, 'id', None)
    owner = (
        ('row', row_id)
        if row_id
        else ('draft', getattr(connection, 'organization_id', None))
    )
    return (
        *owner,
        getattr(connection, 'provider', '') or '',
        route_base_url(connection),
        getattr(connection, 'model_name', '') or '',
    )


def remember_rejected_key(connection: Any, key: str) -> None:
    """Remember that this connection's route refused *key*.

    Writing drops expired entries, then the oldest past the ceiling.
    """
    now = time.monotonic()
    for entry, since in list(_refused_since.items()):
        if now - since >= _REJECTION_TTL_SECONDS:
            del _refused_since[entry]
    while len(_refused_since) >= _MAX_MEMORY_ENTRIES:
        _refused_since.pop(next(iter(_refused_since)))
    _refused_since[(_connection_key(connection), key)] = now


def remembered_rejections(connection: Any) -> frozenset[str]:
    """Keys this connection's route refused recently enough to trust."""
    now = time.monotonic()
    owner = _connection_key(connection)
    return frozenset(
        key
        for (conn, key), since in list(_refused_since.items())
        if conn == owner and now - since < _REJECTION_TTL_SECONDS
    )
