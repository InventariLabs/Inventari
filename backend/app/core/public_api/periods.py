"""Public Core API for inventory period guards.

Delegates to the period-guard registry (:mod:`app.core.period_guard`), where the
``warehouse`` module registers its implementation at startup; without that module the
guard is a no-op. Every path that mutates stock has to ask it, not only documents.
"""

from __future__ import annotations

from datetime import date
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import (
    PeriodClosedError,  # re-exported for convenience
)
from app.core.period_guard import check_period_not_closed
from app.core.public_api._access import reads


class CorePeriodsAPI:
    """Public Core API namespace for inventory period guards."""

    @reads
    async def check_not_closed_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        doc_date: date,
    ) -> None:
        """Raise ``PeriodClosedError`` if the given date falls in a closed period.

        It is a subclass of ``ValueError``: routers must catch it explicitly and map it
        to ``HTTP 409`` with code ``PERIOD_CLOSED``. For real-time item mutations pass
        the organization's day (``core_api.organizations.today_async``), never the
        server's ``date.today()``; for a document, its scheduled_date.
        """
        await check_period_not_closed(db, organization_id, doc_date)


__all__ = ['CorePeriodsAPI', 'PeriodClosedError']
