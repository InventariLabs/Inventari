"""The "missing staple" alert: a product bought in a rhythm, and overdue.

The rhythm is the average gap between the days, on the organization's clock,
on which the product was added.
"""

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.public_api import core_api
from app.models.item import Item
from app.models.item_history import ItemAction, ItemHistory
from app.models.organization import Organization
from app.models.storage_location import StorageLocation
from app.modules.stats.services import get_smart_alerts_async

pytestmark = [
    pytest.mark.integration,
    pytest.mark.asyncio,
    pytest.mark.usefixtures('frozen_clock'),
]


async def _bought(
    db: AsyncSession,
    org: Organization,
    location: StorageLocation,
    *moments: datetime,
) -> None:
    """One record of oat milk per moment, each with the history of its arrival."""
    for moment in moments:
        item = Item(
            organization_id=org.id,
            storage_location_id=location.id,
            name='Oat milk',
            quantity=Decimal('1'),
            created_at=moment,
        )
        db.add(item)
        await db.flush()
        db.add(
            ItemHistory(
                organization_id=org.id,
                item_id=item.id,
                action=ItemAction.CREATED,
                created_at=moment,
            )
        )
    await db.flush()


async def _staple_alerts(db: AsyncSession, org: Organization) -> list[dict[str, Any]]:
    result = await get_smart_alerts_async(db, org.id)
    return [a for a in result['alerts'] if a['type'] == 'MISSING_STAPLE']


async def _noon(
    db: AsyncSession, org: Organization, days_ago: int, hour: int = 12
) -> datetime:
    today = await core_api.organizations.today_async(db, org.id)
    tz = await core_api.organizations.timezone_async(db, org.id)
    day = today - timedelta(days=days_ago)
    return datetime(day.year, day.month, day.day, hour, tzinfo=tz).astimezone(UTC)


async def test_an_overdue_product_is_named_with_its_rhythm(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_storage_location: StorageLocation,
) -> None:
    db, org = real_async_db_session, async_test_household
    await _bought(
        db,
        org,
        async_test_storage_location,
        await _noon(db, org, 40),
        await _noon(db, org, 33),
        await _noon(db, org, 26),
    )

    [alert] = await _staple_alerts(db, org)

    assert alert['product_name'] == 'Oat milk'
    assert alert['usual_frequency_days'] == 7
    assert alert['last_purchase_days_ago'] == 26


async def test_records_added_on_one_day_state_no_rhythm(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_storage_location: StorageLocation,
) -> None:
    db, org = real_async_db_session, async_test_household
    yesterday = await _noon(db, org, 1)
    await _bought(db, org, async_test_storage_location, yesterday, yesterday)

    assert await _staple_alerts(db, org) == []


async def test_several_records_on_one_day_do_not_shorten_the_rhythm(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_storage_location: StorageLocation,
) -> None:
    """Three records on one day and one 14 days later read "every 14 days"."""
    db, org = real_async_db_session, async_test_household
    first_day = await _noon(db, org, 45)
    await _bought(
        db,
        org,
        async_test_storage_location,
        first_day,
        first_day,
        first_day,
        await _noon(db, org, 31),
    )

    [alert] = await _staple_alerts(db, org)

    assert alert['usual_frequency_days'] == 14


async def test_a_day_is_the_organisations_own(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_storage_location: StorageLocation,
) -> None:
    """Records either side of midnight UTC but on one local day are one day."""
    db, org = real_async_db_session, async_test_household
    org.timezone = 'Pacific/Auckland'
    await db.flush()
    morning = await _noon(db, org, 5, hour=8)
    afternoon = await _noon(db, org, 5, hour=15)
    assert morning.date() != afternoon.date()
    assert (
        morning.astimezone(ZoneInfo(org.timezone)).date()
        == afternoon.astimezone(ZoneInfo(org.timezone)).date()
    )
    await _bought(db, org, async_test_storage_location, morning, afternoon)

    assert await _staple_alerts(db, org) == []
