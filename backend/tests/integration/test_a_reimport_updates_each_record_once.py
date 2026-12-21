"""Re-importing a sheet pairs each row with its own record.

A product may hold several records on one shelf and carry no printed label
code; the sheet's rows name them in the order the export writes them. Each
row writes one record, and a row beyond the records already here becomes a new
record of the product instead of rewriting one of them. A code-less row of
another brand names a product of its own.
"""

from datetime import date, timedelta
from decimal import Decimal

import pandas as pd
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UserContextDTO
from app.models.item import Item
from app.services.items._import import import_items

pytestmark = pytest.mark.usefixtures('frozen_clock')

_MAPPING = {
    'name': 'Name',
    'sku': 'SKU',
    'quantity': 'Quantity',
    'location': 'Location',
    'brand': 'Brand',
    'expiry_date': 'Expiry',
    'label_code': 'Label Code',
}


def _csv(rows: list[dict]) -> bytes:
    return pd.DataFrame(rows).to_csv(index=False).encode()


def _ctx(user) -> UserContextDTO:
    return UserContextDTO(
        id=user.id, organization_id=user.organization_id, role='admin'
    )


def _row(
    name: str,
    quantity: object,
    *,
    sku: str = '',
    brand: str = '',
    location: str = 'Kitchen Freezer',
    expiry: str = '',
    label: str = '',
) -> dict:
    return {
        'Name': name,
        'SKU': sku,
        'Quantity': quantity,
        'Location': location,
        'Brand': brand,
        'Expiry': expiry,
        'Label Code': label,
    }


async def _upload(
    db: AsyncSession, user, rows: list[dict], mode: str | None = None
) -> dict:
    kwargs = {}
    if mode is not None:
        kwargs['on_label_match'] = mode
    return await import_items(
        db,
        _csv(rows),
        'stock.csv',
        _MAPPING,
        _ctx(user),
        create_missing_locations=False,
        create_missing_categories=False,
        **kwargs,
    )


async def _records(db: AsyncSession, org_id, name: str) -> list[Item]:
    rows = await db.execute(
        select(Item)
        .where(
            Item.organization_id == org_id,
            Item.name == name,
            Item.is_deleted.is_(False),
        )
        .order_by(Item.created_at, Item.id)
    )
    return list(rows.scalars().all())


@pytest.mark.integration
@pytest.mark.asyncio
class TestAReimportPairsEachRowWithItsRecord:
    async def test_two_records_on_one_shelf_keep_their_quantities(
        self, real_async_db_session, async_test_user, async_test_storage_location
    ):
        """The unchanged sheet updates the stocked and the empty record once each."""
        db = real_async_db_session
        rows = [
            _row('QA Stock Product', '5'),
            _row('QA Stock Product', '0'),
        ]
        first = await _upload(db, async_test_user, rows, mode='add')
        await db.commit()
        assert first['imported'] == 2, first
        before = await _records(db, async_test_user.organization_id, 'QA Stock Product')
        assert sorted(item.quantity for item in before) == [Decimal('0'), Decimal('5')]

        result = await _upload(db, async_test_user, rows)
        await db.commit()

        assert (result['updated'], result['failed'], result['imported']) == (2, 0, 0), (
            result
        )
        after = await _records(db, async_test_user.organization_id, 'QA Stock Product')
        assert len(after) == 2
        assert sorted(item.quantity for item in after) == [Decimal('0'), Decimal('5')]

    async def test_a_second_batch_row_becomes_a_new_record(
        self, real_async_db_session, async_test_user, async_test_storage_location
    ):
        """A new expiry row under an existing one adds a record, not overwrites."""
        db = real_async_db_session
        old_expiry = date.today() + timedelta(days=200)
        new_expiry = date.today() + timedelta(days=500)
        first = await _upload(
            db,
            async_test_user,
            [
                _row(
                    'QA Flour',
                    '20',
                    expiry=old_expiry.isoformat(),
                )
            ],
            mode='add',
        )
        await db.commit()
        assert first['imported'] == 1, first

        result = await _upload(
            db,
            async_test_user,
            [
                _row(
                    'QA Flour',
                    '20',
                    expiry=old_expiry.isoformat(),
                ),
                _row(
                    'QA Flour',
                    '10',
                    sku='QA-2',
                    expiry=new_expiry.isoformat(),
                ),
            ],
        )
        await db.commit()

        assert (result['updated'], result['imported'], result['failed']) == (
            1,
            1,
            0,
        ), result
        records = await _records(db, async_test_user.organization_id, 'QA Flour')
        assert len(records) == 2
        assert sorted(item.quantity for item in records) == [
            Decimal('10'),
            Decimal('20'),
        ]
        assert {item.expiry_date for item in records} == {old_expiry, new_expiry}

    async def test_a_sheet_listing_a_product_twice_adds_their_sum(
        self, real_async_db_session, async_test_user, async_test_storage_location
    ):
        """Rows 2 and 3 over one record of 20 leave two records of 2 and 3, not 3."""
        db = real_async_db_session
        first = await _upload(
            db,
            async_test_user,
            [_row('QA Sugar', '20', sku='QA-3')],
            mode='add',
        )
        await db.commit()
        assert first['imported'] == 1, first

        result = await _upload(
            db,
            async_test_user,
            [
                _row('QA Sugar', '2', sku='QA-3'),
                _row('QA Sugar', '3', sku='QA-3'),
            ],
        )
        await db.commit()

        assert (result['updated'], result['imported'], result['failed']) == (
            1,
            1,
            0,
        ), result
        records = await _records(db, async_test_user.organization_id, 'QA Sugar')
        assert sorted(item.quantity for item in records) == [
            Decimal('2'),
            Decimal('3'),
        ]

    async def test_several_records_on_one_shelf_take_their_edits(
        self, real_async_db_session, async_test_user, async_test_storage_location
    ):
        """A full export of a code-less product updates every record it names."""
        db = real_async_db_session
        first = await _upload(
            db,
            async_test_user,
            [
                _row('QA Pasta', '1'),
                _row('QA Pasta', '2'),
                _row('QA Pasta', '3'),
            ],
            mode='add',
        )
        await db.commit()
        assert first['imported'] == 3, first
        before = await _records(db, async_test_user.organization_id, 'QA Pasta')
        assert sorted(item.quantity for item in before) == [
            Decimal('1'),
            Decimal('2'),
            Decimal('3'),
        ]

        result = await _upload(
            db,
            async_test_user,
            [
                _row('QA Pasta', '25'),
                _row('QA Pasta', '2'),
                _row('QA Pasta', '3'),
            ],
        )
        await db.commit()

        assert (result['updated'], result['failed'], result['imported']) == (3, 0, 0), (
            result
        )
        after = await _records(db, async_test_user.organization_id, 'QA Pasta')
        assert len(after) == 3
        assert sorted(item.quantity for item in after) == [
            Decimal('2'),
            Decimal('3'),
            Decimal('25'),
        ]

    async def test_a_codeless_row_of_another_brand_is_a_new_product(
        self, real_async_db_session, async_test_user, async_test_storage_location
    ):
        """Milk/Beta does not overwrite Milk/Alpha; overwrite founds its product."""
        db = real_async_db_session
        first = await _upload(
            db,
            async_test_user,
            [_row('QA Milk', '6', brand='Alpha')],
            mode='add',
        )
        await db.commit()
        assert first['imported'] == 1, first

        result = await _upload(
            db,
            async_test_user,
            [_row('QA Milk', '2', brand='Beta')],
        )
        await db.commit()

        assert (result['imported'], result['updated'], result['failed']) == (
            1,
            0,
            0,
        ), result
        records = await _records(db, async_test_user.organization_id, 'QA Milk')
        assert sorted((item.brand, item.quantity) for item in records) == [
            ('Alpha', Decimal('6')),
            ('Beta', Decimal('2')),
        ]

    async def test_leave_alone_adds_a_codeless_row_of_another_brand(
        self, real_async_db_session, async_test_user, async_test_storage_location
    ):
        """A row of another brand is new in Leave alone too, not skipped."""
        db = real_async_db_session
        first = await _upload(
            db,
            async_test_user,
            [_row('QA Milk', '6', brand='Alpha')],
            mode='add',
        )
        await db.commit()
        assert first['imported'] == 1, first

        result = await _upload(
            db,
            async_test_user,
            [_row('QA Milk', '2', brand='Beta')],
            mode='skip',
        )
        await db.commit()

        assert (result['imported'], result['skipped'], result['failed']) == (
            1,
            0,
            0,
        ), result
        records = await _records(db, async_test_user.organization_id, 'QA Milk')
        assert sorted((item.brand, item.quantity) for item in records) == [
            ('Alpha', Decimal('6')),
            ('Beta', Decimal('2')),
        ]
