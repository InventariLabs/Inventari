"""Providers that describe the thing an approval request points at.

Only the requesting module knows a document's number or an order's supplier, so
it registers a provider for its own target type at import time. Without one
``target_summary`` is ``None`` and the card shows the identifier.
"""

from collections.abc import Awaitable, Callable, Collection, Mapping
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
