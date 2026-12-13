"""One definition of "expired", shared by every count that shows it.

The overview tile counted `expiry_date <= today` while the list behind it
counted `expiry_date < today`, so an item best-before today appeared in the
tile and not in the list it opened — 64 against 63.

"Best before 15.08" means 15.08 is still fine, so the list was right: an item
whose expiry date is today is *expiring soon*, not expired.
"""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ContractViolationError
from app.core.public_api import core_api
from app.models.item import Item
from app.services.items._query_get import get_items

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


async def _make_item(
    db: AsyncSession,
    org_id,
    storage_id,
    *,
    name: str,
    expiry_date: date | None = None,
    quantity: Decimal = Decimal('1'),
) -> Item:
    item = Item(
        organization_id=org_id,
        storage_location_id=storage_id,
        name=name,
        quantity=quantity,
        expiry_date=expiry_date,
    )
    db.add(item)
    await db.flush()
    return item


@pytest.mark.asyncio
class TestExpiryPredicate:
    async def test_item_expiring_today_is_not_expired_in_either_path(
        self,
        real_async_db_session: AsyncSession,
        async_test_storage_location,
    ):
        """The overview tile and the list it opens count the same items."""
        db = real_async_db_session
        org_id = async_test_storage_location.organization_id
        loc_id = async_test_storage_location.id
        today = await core_api.organizations.today_async(db, org_id)

        await _make_item(
            db, org_id, loc_id, name='Best before today', expiry_date=today
        )
        await _make_item(
            db,
            org_id,
            loc_id,
            name='Already expired',
            expiry_date=today - timedelta(days=1),
        )
        await db.commit()

        overview = await core_api.queries.get_overview_async(db, org_id)

        listed, total = await db.run_sync(
            lambda s: get_items(
                db=s,
                organization_id=org_id,
                only_expired=True,
                today=today,
            )
        )

        assert overview.expired == 1
        assert total == overview.expired
        assert [i.name for i in listed] == ['Already expired']

    async def test_expiring_list_matches_the_tile_it_opens(
        self,
        real_async_db_session: AsyncSession,
        async_test_storage_location,
    ):
        """The expiring list had a horizon but no floor, so it also showed
        items whose date had already passed — the tile said 2, the list 3."""
        db = real_async_db_session
        org_id = async_test_storage_location.organization_id
        loc_id = async_test_storage_location.id
        today = await core_api.organizations.today_async(db, org_id)

        await _make_item(
            db, org_id, loc_id, name='Best before today', expiry_date=today
        )
        await _make_item(
            db,
            org_id,
            loc_id,
            name='Best before Friday',
            expiry_date=today + timedelta(days=3),
        )
        await _make_item(
            db,
            org_id,
            loc_id,
            name='Already expired',
            expiry_date=today - timedelta(days=1),
        )
        await db.commit()

        overview = await core_api.queries.get_overview_async(db, org_id)

        listed, total = await db.run_sync(
            lambda s: get_items(
                db=s,
                organization_id=org_id,
                expiring_days=7,
                today=today,
            )
        )

        assert total == overview.expiring_soon
        assert sorted(i.name for i in listed) == [
            'Best before Friday',
            'Best before today',
        ]

    async def test_item_expiring_today_counts_as_expiring_soon(
        self,
        real_async_db_session: AsyncSession,
        async_test_storage_location,
    ):
        """It must land in a bucket, not fall out of both."""
        db = real_async_db_session
        org_id = async_test_storage_location.organization_id
        loc_id = async_test_storage_location.id

        await _make_item(
            db, org_id, loc_id, name='Best before today', expiry_date=date.today()
        )
        await db.commit()

        overview = await core_api.queries.get_overview_async(db, org_id)

        assert overview.expired == 0
        assert overview.expiring_soon == 1

    async def test_a_record_left_at_zero_counts_in_no_expiry_figure(
        self,
        real_async_db_session: AsyncSession,
        async_test_storage_location,
    ):
        """A row at quantity 0 holds nothing, so its date is not stock going off.

        The two tiles, the list each one opens and the place's own expiring
        line answer with one number. A record the shelf still carries at 0 —
        created or set to 0 through the API — stays in the products list,
        whose record count is a count of records, not of stock.
        """
        db = real_async_db_session
        org_id = async_test_storage_location.organization_id
        loc_id = async_test_storage_location.id
        today = await core_api.organizations.today_async(db, org_id)

        await _make_item(
            db,
            org_id,
            loc_id,
            name='Emptied packet',
            expiry_date=today + timedelta(days=1),
            quantity=Decimal('0'),
        )
        await _make_item(
            db,
            org_id,
            loc_id,
            name='Eaten yogurt',
            expiry_date=today - timedelta(days=2),
            quantity=Decimal('0'),
        )
        await _make_item(
            db, org_id, loc_id, name='Milk', expiry_date=today + timedelta(days=1)
        )
        await _make_item(
            db, org_id, loc_id, name='Cheddar', expiry_date=today - timedelta(days=2)
        )
        await db.commit()

        overview = await core_api.queries.get_overview_async(db, org_id)
        expired, expired_total = await db.run_sync(
            lambda s: get_items(
                db=s,
                organization_id=org_id,
                only_expired=True,
                today=today,
            )
        )
        expiring, expiring_total = await db.run_sync(
            lambda s: get_items(
                db=s,
                organization_id=org_id,
                expiring_days=7,
                today=today,
            )
        )
        by_storage = await core_api.queries.get_stats_by_storage_async(db, org_id)

        assert (overview.expired, overview.expiring_soon) == (1, 1)
        assert (expired_total, expiring_total) == (1, 1)
        assert [i.name for i in expired] == ['Cheddar']
        assert [i.name for i in expiring] == ['Milk']
        place = next(r for r in by_storage if r.location_id == loc_id)
        assert place.expiring_soon == 1
        # The two used-up records are still on the shelf, and the products
        # list behind the record counts still shows them.
        assert place.items_count == overview.total_items == 4

    async def test_a_list_cut_by_expiry_refuses_to_guess_the_day(
        self,
        real_async_db_session: AsyncSession,
        async_test_storage_location,
    ):
        """Which day it is belongs to the organization, and nobody else knows it.

        The expiry predicates never fall back to the server's ``date.today()``: a
        caller that passes no day has nothing to fall back on, so it cannot cut
        the list on the server's date and pass every test run in UTC.
        """
        org_id = async_test_storage_location.organization_id

        for filters in (
            {'only_expired': True},
            {'expiring_days': 7},
            {'needs_attention': True},
        ):
            with pytest.raises(ContractViolationError):
                await real_async_db_session.run_sync(
                    lambda s, filters=filters: get_items(
                        db=s, organization_id=org_id, **filters
                    )
                )
