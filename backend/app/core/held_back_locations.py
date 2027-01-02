"""Held-back locations: places goods wait in, not live in.

A module can set locations apart (the warehouse's receiving area and
quarantine). A flow that means to keep goods somewhere must not offer them,
and Core must not know the module's settings, so the module registers a
provider at startup. A provider names the location set apart and every one
below it, with a short reason code (``receiving``, ``quarantine``). With none
registered, nothing is held back.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from uuid import UUID

    from sqlalchemy.ext.asyncio import AsyncSession

#: The reason code of a place whose goods are held back.
QUARANTINE_REASON = 'quarantine'

HeldBackProvider = Callable[['AsyncSession', 'UUID'], Awaitable['dict[UUID, str]']]

_providers: dict[str, HeldBackProvider] = {}


def register_held_back_locations(module: str, provider: HeldBackProvider) -> None:
    """Register what one module holds back (called by the owning module)."""
    _providers[module] = provider


async def held_back_locations_async(
    db: AsyncSession, organization_id: UUID
) -> dict[UUID, str]:
    """Every location goods are not kept in, with why.

    When two providers name one location, the first registered wins.
    """
    held: dict[UUID, str] = {}
    for provider in list(_providers.values()):
        for location_id, reason in (await provider(db, organization_id)).items():
            held.setdefault(location_id, reason)
    return held
