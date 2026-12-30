"""Providers that describe the thing an approval request points at.

Only the requesting module knows a document's number or an order's supplier, so
it registers a provider for its own target type at import time. Without one
``target_summary`` is ``None`` and the card shows the identifier.
"""

from collections.abc import Awaitable, Callable, Collection, Mapping, Sequence
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

TargetSummaryProvider = Callable[
    [AsyncSession, UUID, list[UUID]], Awaitable[Mapping[UUID, Any]]
]

_PROVIDERS: dict[str, TargetSummaryProvider] = {}

#: ``(db, org_id, text) -> ids of the targets whose summary matches the text``.
TargetSearchProvider = Callable[[AsyncSession, UUID, str], Awaitable[Collection[UUID]]]

_SEARCH_PROVIDERS: dict[str, TargetSearchProvider] = {}

#: The most lines one request shows; the target's own screen has the rest.
MAX_TARGET_LINES = 200

#: ``(db, org_id, target_id) -> mappings with the fields of ``TargetLineSchema``.
TargetLinesProvider = Callable[
    [AsyncSession, UUID, UUID], Awaitable[Sequence[Mapping[str, Any]]]
]

_LINES_PROVIDERS: dict[str, TargetLinesProvider] = {}


def register_target_summary_provider(
    target_type: str, provider: TargetSummaryProvider
) -> None:
    """Claim the summaries for one target type, replacing any earlier provider."""
    _PROVIDERS[target_type] = provider


def get_target_summary_provider(target_type: str) -> TargetSummaryProvider | None:
    """The provider for a target type, or ``None`` when nobody claimed it."""
    return _PROVIDERS.get(target_type)


def register_target_search_provider(
    target_type: str, provider: TargetSearchProvider
) -> None:
    """Let the queue's search find a target by what its card shows.

    Replaces any earlier provider for the type.
    """
    _SEARCH_PROVIDERS[target_type] = provider


def target_search_providers() -> Mapping[str, TargetSearchProvider]:
    """Every registered search provider, by target type."""
    return dict(_SEARCH_PROVIDERS)


def register_target_lines_provider(
    target_type: str, provider: TargetLinesProvider
) -> None:
    """Claim the lines of one target type, replacing any earlier provider."""
    _LINES_PROVIDERS[target_type] = provider


def get_target_lines_provider(target_type: str) -> TargetLinesProvider | None:
    """The lines provider for a target type, or ``None`` when nobody claimed it."""
    return _LINES_PROVIDERS.get(target_type)
