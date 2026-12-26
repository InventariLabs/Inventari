"""Who may add tasks to To do.

The warehouse reads its own documents; other modules (purchase orders,
production, counts, customer-specific ones) register a provider under their name
at import time. It is called only while its module is enabled for the
organization.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import WorkItemDTO, WorkItemQueryDTO

#: ``(db, org_id, query) -> (tasks due by query.date_to, how many there are in all)``.
#: The tasks come soonest first and at most ``query.limit``; the count covers
#: every task the module has, so a longer queue says so.
WorkItemProvider = Callable[
    [AsyncSession, UUID, WorkItemQueryDTO],
    Awaitable[tuple[list[WorkItemDTO], int]],
]

_PROVIDERS: dict[str, WorkItemProvider] = {}


def register_work_item_provider(module: str, provider: WorkItemProvider) -> None:
    """Register the module's provider; registering again replaces it."""
    _PROVIDERS[module] = provider


def work_item_providers() -> dict[str, WorkItemProvider]:
    """The registered providers, by the module that owns each."""
    return dict(_PROVIDERS)
