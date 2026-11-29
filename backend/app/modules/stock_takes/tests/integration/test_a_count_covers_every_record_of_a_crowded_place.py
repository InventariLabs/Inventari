"""A count covers every record standing on a place, however many there are.

The snapshot and the shelf read the posting settles on both list the records
of each counted place. Neither may stop at the size of one read: a record
left out of the snapshot is never counted, and one left out of the shelf
read is taken for a record that has moved away. The place here holds one
record more than a single read of 5 000 returns.

A count a schedule generates reads its place the same way: the item
listing answers a hundred records unless told otherwise, and the count
holds every record of the place, not the first hundred.
"""

from __future__ import annotations

import uuid
from decimal import Decimal

import pytest
from sqlalchemy import func, insert, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.storage_location import StorageLocation
from app.modules.stock_takes.cycle_count_service import (
    create_schedule,
    generate_cycle_count,
)
from app.modules.stock_takes.models import StockTakeItem
from app.modules.stock_takes.stock_take_service import (
    _the_shelf_today,
    create_stock_take_from_storage,
)

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]

_RECORDS = 5_001

#: More than the hundred records the item listing answers by default.
_SCHEDULED_RECORDS = 150


async def _place_holding(
    db: AsyncSession, records: int
) -> tuple[Organization, uuid.UUID, uuid.UUID]:
    """An organization, its admin, and a place holding *records* records."""
    org = Organization(
        name=f'Crowded {uuid.uuid4().hex[:6]}',
        enabled_modules=['core', 'items', 'locations', 'stock_takes'],
    )
    db.add(org)
    await db.flush()
    user = await ModuleTestHelper.create_user_async(
        db, org, email=f'crowded_{uuid.uuid4().hex[:8]}@test.com', role='admin'
    )
    place = StorageLocation(
        organization_id=org.id, created_by=user.id, name='Bin of screws'
    )
    db.add(place)
    await db.flush()
    await db.execute(
        insert(Item),
        [
            {
                'id': uuid.uuid4(),
                'organization_id': org.id,
                'storage_location_id': place.id,
                'name': f'Screw {number:05d}',
                'quantity': Decimal('1'),
            }
            for number in range(records)
        ],
    )
    await db.commit()
    return org, user.id, place.id


async def _rows_of(db: AsyncSession, stock_take_id: uuid.UUID) -> int | None:
    rows: int | None = await db.scalar(
        select(func.count())
        .select_from(StockTakeItem)
        .where(StockTakeItem.stock_take_id == stock_take_id)
    )
    return rows


async def test_every_record_of_the_place_is_counted(
    real_async_db_session: AsyncSession,
) -> None:
    db = real_async_db_session
    org, user_id, place_id = await _place_holding(db, _RECORDS)

    stock_take = await create_stock_take_from_storage(
        db,
        org.id,
        user_id,
        place_id,
        name='Every screw',
        description=None,
        notes=None,
    )

    assert await _rows_of(db, stock_take.id) == _RECORDS
    shelf = await _the_shelf_today(db, org.id, stock_take)
    assert len(shelf) == _RECORDS


async def test_a_scheduled_count_holds_every_record_of_the_place(
    real_async_db_session: AsyncSession,
) -> None:
    db = real_async_db_session
    org, user_id, place_id = await _place_holding(db, _SCHEDULED_RECORDS)
    schedule = await create_schedule(
        db,
        org.id,
        user_id,
        'Screws every week',
        scope_filter={'storage_location_id': str(place_id)},
    )

    stock_take = await generate_cycle_count(db, schedule.id, org.id, user_id)

    assert await _rows_of(db, stock_take.id) == _SCHEDULED_RECORDS
