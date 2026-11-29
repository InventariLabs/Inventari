"""A record nobody gave a card holds still while the count posts over it.

A record without a product card joins no group of stock, so locking the
groups the count settles does not hold it: its own row is the only lock it
has. The count takes the rows of the records it counted before it reads the
shelf for the last time, so a movement on such a record arriving after that
read waits for the count and lands on what the count wrote, instead of being
written over by it.
"""

from __future__ import annotations

import asyncio
import contextlib
import uuid
from decimal import Decimal
from typing import Any

import pytest
from sqlalchemy import insert, select, update
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.config import settings
from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.storage_location import StorageLocation
from app.modules.stock_takes import stock_take_service
from app.modules.stock_takes.models import StockTake, StockTakeItem, StockTakeStatus
from app.modules.stock_takes.schemas import StockTakeComplete

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


def _async_test_url() -> str:
    return settings.DATABASE_URL.replace('postgresql://', 'postgresql+asyncpg://', 1)


async def test_a_movement_after_the_last_read_lands_on_the_count(
    real_async_db_session: AsyncSession,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    db = real_async_db_session
    org = Organization(
        name=f'No card {uuid.uuid4().hex[:6]}',
        enabled_modules=['core', 'items', 'locations', 'stock_takes'],
    )
    db.add(org)
    await db.flush()
    user = await ModuleTestHelper.create_user_async(
        db, org, email=f'nocard_{uuid.uuid4().hex[:8]}@test.com', role='admin'
    )
    place = StorageLocation(organization_id=org.id, created_by=user.id, name='Drawer')
    db.add(place)
    await db.flush()
    record_id = uuid.uuid4()
    await db.execute(
        insert(Item).values(
            id=record_id,
            organization_id=org.id,
            storage_location_id=place.id,
            name='Loose washers',
            quantity=Decimal('10'),
        )
    )
    stock_take = StockTake(
        user_id=user.id,
        organization_id=org.id,
        storage_location_id=place.id,
        name='The drawer',
        status=StockTakeStatus.IN_PROGRESS,
    )
    db.add(stock_take)
    await db.flush()
    db.add(
        StockTakeItem(
            stock_take_id=stock_take.id,
            item_id=record_id,
            item_name='Loose washers',
            system_quantity=Decimal('10'),
            counted_quantity=Decimal('8'),
        )
    )
    await db.commit()
    org_id, user_id, stock_take_id = org.id, user.id, stock_take.id

    engine = create_async_engine(_async_test_url(), echo=False, poolclass=NullPool)
    factory = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)

    async def two_more_arrive() -> None:
        async with factory() as other:
            await other.execute(
                update(Item)
                .where(Item.id == record_id)
                .values(quantity=Item.quantity + Decimal('2'))
            )
            await other.commit()

    arrivals: list[asyncio.Task[None]] = []
    real_refusal = stock_take_service._refuse_if_the_stock_moved
    reads = 0

    async def refusal_then_two_arrive(*args: Any, **kwargs: Any) -> None:
        nonlocal reads
        await real_refusal(*args, **kwargs)
        reads += 1
        if reads == 2:
            # The last read has passed; the arrival gets a moment to land
            # before the count writes, and lands at once if nothing holds it.
            arrivals.append(asyncio.create_task(two_more_arrive()))
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(asyncio.shield(arrivals[0]), timeout=1)

    monkeypatch.setattr(
        stock_take_service, '_refuse_if_the_stock_moved', refusal_then_two_arrive
    )

    try:
        async with factory() as counting:
            take = await counting.get(StockTake, stock_take_id)
            assert take is not None
            await stock_take_service.finalize_stock_take(
                counting,
                take,
                StockTakeComplete(apply_adjustments=True),
                org_id,
                user_id,
            )
            await counting.commit()
        assert arrivals, 'the count never read the shelf under its lock'
        await arrivals[0]
        async with factory() as verify:
            quantity = await verify.scalar(
                select(Item.quantity).where(Item.id == record_id)
            )
    finally:
        await engine.dispose()

    assert quantity == Decimal('10'), (
        f'the record holds {quantity}: the two that arrived were written over'
    )
