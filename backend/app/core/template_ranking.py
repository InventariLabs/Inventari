"""Template-ranking registry, so Core never imports the recipes module.

Ordering product templates by recipe usage needs the recipes module's data,
and recipes is the caller, so it registers its ranker here. With none, the
caller falls back to the alphabetical listing.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from uuid import UUID

    from sqlalchemy.ext.asyncio import AsyncSession

TemplateRankerFn = Callable[['AsyncSession', 'UUID', int], Awaitable[list[Any]]]

_ranker: TemplateRankerFn | None = None


def register_template_ranker(fn: TemplateRankerFn) -> None:
    """Register the usage-based ranker (called by the owning module)."""
    global _ranker
    _ranker = fn


def clear_template_ranker() -> None:
    """Reset the registry — test isolation only."""
    global _ranker
    _ranker = None


async def rank_templates_by_usage(
    db: AsyncSession, org_id: UUID, limit: int = 200
) -> list[Any] | None:
    """Templates ordered by recipe usage, or ``None`` when no ranker is registered."""
    if _ranker is None:
        return None
    return await _ranker(db, org_id, limit)
