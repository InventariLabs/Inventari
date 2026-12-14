"""The shelf life a dispatch line asks of the goods it takes.

A line may say how many days its goods must still have when they leave. The dispatch
then takes only records that last that long, and no record without an expiry date: two
records of one batch, or of none, differ in nothing else the draw could go by.
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import date, timedelta
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.public_api import core_api

_NAMESPACE = 'warehouse'
_KEY = 'min_days_left'


def shelf_life_meta(days: int) -> dict[str, dict[str, object]]:
    """The ``meta_data`` of a line whose goods must have *days* left."""

    return {_NAMESPACE: {_KEY: days}}


async def line_expires_from(
    db: AsyncSession, org_id: UUID, meta_data: Mapping[str, object] | None
) -> date | None:
    """The earliest expiry a line's goods may have if they leave today, or ``None``."""

    own = (meta_data or {}).get(_NAMESPACE)
    days = own.get(_KEY) if isinstance(own, dict) else None
    if not days:
        return None
    today = await core_api.organizations.today_async(db, org_id)
    return today + timedelta(days=days)
