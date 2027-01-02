"""The module's one setting: where a WZ takes its goods from."""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.module_sdk import EntityNotFoundError, ServiceRejectionError
from app.core.public_api import core_api
from app.modules.warehouse.warehouse_api import warehouse_api

from .models import SalesSettings
from .schemas import SettingsIn, SettingsOut

#: Core's reason code for a place whose goods are held back.
QUARANTINE = 'quarantine'


async def check_dispatch_place(
    db: AsyncSession, org_id: UUID, place_id: UUID | None
) -> None:
    """Refuse a place orders cannot ship from: an unknown one, or one in quarantine."""

    if place_id is None:
        return
    if await core_api.locations.get_async(db, org_id, place_id) is None:
        raise EntityNotFoundError('storage')
    held_back = await core_api.locations.held_back_async(db, org_id)
    if held_back.get(place_id) == QUARANTINE:
        raise ServiceRejectionError('sales_dispatch_from_quarantine')


async def get_settings(db: AsyncSession, org_id: UUID) -> SettingsOut:
    row = await db.scalar(
        select(SalesSettings).where(SalesSettings.organization_id == org_id)
    )
    return SettingsOut(
        dispatch_location_id=row.dispatch_location_id if row else None,
        default_dispatch_location_id=await warehouse_api.default_dispatch_location_async(
            db, org_id
        ),
    )


async def save_settings(
    db: AsyncSession, org_id: UUID, data: SettingsIn
) -> SettingsOut:
    await check_dispatch_place(db, org_id, data.dispatch_location_id)
    row = await db.scalar(
        select(SalesSettings)
        .where(SalesSettings.organization_id == org_id)
        .with_for_update()
    )
    if row is None:
        row = SalesSettings(organization_id=org_id)
        db.add(row)
    row.dispatch_location_id = data.dispatch_location_id
    await db.flush()
    return await get_settings(db, org_id)
