"""Period-guard registry, so Core never imports the warehouse module.

The warehouse module owns period locks and registers its guard here at
startup; Core's stock-changing paths call it. Unregistered,
:func:`check_period_not_closed` is a no-op.

Once registered it answers for every organization, also one that has since
switched the module off: only reopening undoes a closed month.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from datetime import date
    from uuid import UUID

    from sqlalchemy.ext.asyncio import AsyncSession

PeriodGuardFn = Callable[['AsyncSession', 'UUID', 'date'], Awaitable[None]]

_guard: PeriodGuardFn | None = None


def register_period_guard(fn: PeriodGuardFn) -> None:
    """Register the period-guard implementation (called by the owning module)."""
    global _guard
    _guard = fn


def clear_period_guard() -> None:
    """Reset the registry — test isolation only."""
    global _guard
    _guard = None


async def check_period_not_closed(
    db: AsyncSession, organization_id: UUID, doc_date: date
) -> None:
    """Invoke the registered period guard, if any.

    Raises ``PeriodClosedError`` (``app.core.exceptions``) when *doc_date* is
    rejected.
    """
    if _guard is None:
        return
    await _guard(db, organization_id, doc_date)
