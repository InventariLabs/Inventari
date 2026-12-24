"""A re-imported export finds the record it names, even after an edit.

The export carries the record's own id, so a row whose brand or other columns
changed still writes onto that record. Without such an id, a code-less row
that fits several records is paired by expiry or refused instead of landing on
an arbitrary one, and a labelled row claims its record before the others pair
by position.
"""

import io
from datetime import date, timedelta
from decimal import Decimal
from uuid import UUID

import pandas as pd
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UserContextDTO
from app.models.item import Item
from app.services.items._import import import_items
from app.services.items.export_service import export_items_to_xlsx

pytestmark = pytest.mark.usefixtures('frozen_clock')


def _csv(rows: list[dict]) -> bytes:
    return pd.DataFrame(rows).to_csv(index=False).encode()


def _ctx(user) -> UserContextDTO:
    return UserContextDTO(id=user.id, organization_id=user.organization_id)


async def _records(db: AsyncSession, org_id, name: str) -> list[Item]:
    rows = await db.execute(
        select(Item)
        .where(
            Item.organization_id == org_id,
            Item.name == name,
            Item.is_deleted.is_(False),
        )
        .order_by(Item.id)
    )
    return list(rows.scalars().all())


async def _export_sheet(db: AsyncSession, user) -> pd.DataFrame:
    await db.commit()
    ctx = _ctx(user)
    response = await db.run_sync(lambda s: export_items_to_xlsx(s, ctx))
    chunks = [chunk async for chunk in response.body_iterator]
    raw = b''.join(c if isinstance(c, bytes) else c.encode() for c in chunks)
    return pd.read_excel(io.BytesIO(raw), sheet_name='Inventory')


@pytest.mark.integration
@pytest.mark.asyncio
class TestAnExportedRowKeepsItsRecord:
    async def test_an_edited_brand_reaches_the_record_the_export_named(
        self, real_async_db_session, async_test_user, async_test_storage_location
    ):
        db = real_async_db_session
        user = async_test_user
        ctx = _ctx(user)
        first = await import_items(
            db,
            _csv(
                [
                    {
                        'Name': 'QA Jar',
                        'Quantity': '6',
                        'Brand': 'Alpha',
                    }
                ]
            ),
            'stock.csv',
            {'name': 'Name', 'quantity': 'Quantity', 'brand': 'Brand'},
            ctx,
            create_missing_locations=False,
            create_missing_categories=False,
        )
        await db.commit()
        assert (first['imported'], first['updated']) == (1, 0), first
        [item] = await _records(db, user.organization_id, 'QA Jar')

        sheet = await _export_sheet(db, user)
        row = sheet.set_index('Name').loc['QA Jar'].to_dict()
        row['Name'] = 'QA Jar'
        assert row['Position ID'] == str(item.id)
        row['Brand'] = 'Gamma'
        row['Quantity'] = 25

        result = await import_items(
            db,
            _csv([row]),
            'stock.csv',
            {
                'name': 'Name',
                'quantity': 'Quantity',
                'brand': 'Brand',
                'record_id': 'Position ID',
                'label_code': 'Label Code',
                'sku': 'SKU',
            },
            ctx,
            create_missing_locations=False,
            create_missing_categories=False,
        )
        await db.commit()

        assert (result['updated'], result['imported'], result['failed']) == (
            1,
            0,
            0,
        ), result['errors']
        records = await _records(db, user.organization_id, 'QA Jar')
        assert len(records) == 1
        assert records[0].quantity == Decimal('25.000')
        assert records[0].brand == 'Gamma'


@pytest.mark.integration
@pytest.mark.asyncio
class TestASingleRowPicksTheRightRecord:
    async def test_a_count_skips_the_used_up_record_on_the_shelf(
        self, real_async_db_session, async_test_user, async_test_storage_location
    ):
        db = real_async_db_session
        org_id = async_test_user.organization_id
        shelf = async_test_storage_location
        db.add_all(
            [
                Item(
                    id=UUID('00000000-0000-0000-0000-000000000001'),
                    organization_id=org_id,
                    storage_location_id=shelf.id,
                    name='QA Shelf Product',
                    quantity=Decimal('0'),
                ),
                Item(
                    id=UUID('00000000-0000-0000-0000-000000000002'),
                    organization_id=org_id,
                    storage_location_id=shelf.id,
                    name='QA Shelf Product',
                    quantity=Decimal('5'),
                ),
            ]
        )
        await db.commit()

        result = await import_items(
            db,
            _csv(
                [
                    {
                        'Name': 'QA Shelf Product',
                        'Quantity': '8',
                        'Location': shelf.name,
                    }
                ]
            ),
            'stock.csv',
            {'name': 'Name', 'quantity': 'Quantity', 'location': 'Location'},
            _ctx(async_test_user),
        )
        await db.commit()

        assert (result['updated'], result['failed']) == (1, 0), result
        records = await _records(db, org_id, 'QA Shelf Product')
        assert sorted(record.quantity for record in records) == [
            Decimal('0.000'),
            Decimal('8.000'),
        ]

    async def test_an_edited_batch_reaches_the_batch_its_expiry_names(
        self, real_async_db_session, async_test_user, async_test_storage_location
    ):
        db = real_async_db_session
        org_id = async_test_user.organization_id
        shelf = async_test_storage_location
        first_expiry = date.today() + timedelta(days=100)
        second_expiry = date.today() + timedelta(days=200)
        db.add_all(
            [
                Item(
                    id=UUID('00000000-0000-0000-0000-000000000011'),
                    organization_id=org_id,
                    storage_location_id=shelf.id,
                    name='QA Batch Product',
                    quantity=Decimal('10'),
                    expiry_date=second_expiry,
                ),
                Item(
                    id=UUID('00000000-0000-0000-0000-000000000012'),
                    organization_id=org_id,
                    storage_location_id=shelf.id,
                    name='QA Batch Product',
                    quantity=Decimal('20'),
                    expiry_date=first_expiry,
                ),
            ]
        )
        await db.commit()

        result = await import_items(
            db,
            _csv(
                [
                    {
                        'Name': 'QA Batch Product',
                        'Quantity': '25',
                        'Location': shelf.name,
                        'Expiry': first_expiry.isoformat(),
                    }
                ]
            ),
            'stock.csv',
            {
                'name': 'Name',
                'quantity': 'Quantity',
                'location': 'Location',
                'expiry_date': 'Expiry',
            },
            _ctx(async_test_user),
        )
        await db.commit()

        assert (result['updated'], result['failed']) == (1, 0), result
        records = await _records(db, org_id, 'QA Batch Product')
        assert sorted((record.quantity, record.expiry_date) for record in records) == [
            (Decimal('10.000'), second_expiry),
            (Decimal('25.000'), first_expiry),
        ]

    async def test_a_single_row_fitting_two_batches_is_refused(
        self, real_async_db_session, async_test_user, async_test_storage_location
    ):
        db = real_async_db_session
        org_id = async_test_user.organization_id
        shelf = async_test_storage_location
        db.add_all(
            [
                Item(
                    id=UUID('00000000-0000-0000-0000-000000000021'),
                    organization_id=org_id,
                    storage_location_id=shelf.id,
                    name='QA Twin Product',
                    quantity=Decimal('10'),
                ),
                Item(
                    id=UUID('00000000-0000-0000-0000-000000000022'),
                    organization_id=org_id,
                    storage_location_id=shelf.id,
                    name='QA Twin Product',
                    quantity=Decimal('20'),
                ),
            ]
        )
        await db.commit()

        result = await import_items(
            db,
            _csv(
                [
                    {
                        'Name': 'QA Twin Product',
                        'Quantity': '25',
                        'Location': shelf.name,
                    }
                ]
            ),
            'stock.csv',
            {'name': 'Name', 'quantity': 'Quantity', 'location': 'Location'},
            _ctx(async_test_user),
        )
        await db.commit()

        assert (result['updated'], result['failed']) == (0, 1), result
        records = await _records(db, org_id, 'QA Twin Product')
        assert sorted(record.quantity for record in records) == [
            Decimal('10.000'),
            Decimal('20.000'),
        ]


@pytest.mark.integration
@pytest.mark.asyncio
class TestALabelledRowClaimsItsRecordFirst:
    async def test_an_unlabelled_row_first_does_not_take_the_labelled_record(
        self, real_async_db_session, async_test_user, async_test_storage_location
    ):
        db = real_async_db_session
        org_id = async_test_user.organization_id
        shelf = async_test_storage_location
        labelled_id = UUID('00000000-0000-0000-0000-000000000031')
        db.add_all(
            [
                Item(
                    id=labelled_id,
                    organization_id=org_id,
                    storage_location_id=shelf.id,
                    name='QA Sorted Product',
                    quantity=Decimal('5'),
                    label_code='LBL-SORT',
                ),
                Item(
                    id=UUID('00000000-0000-0000-0000-000000000032'),
                    organization_id=org_id,
                    storage_location_id=shelf.id,
                    name='QA Sorted Product',
                    quantity=Decimal('7'),
                ),
            ]
        )
        await db.commit()

        result = await import_items(
            db,
            _csv(
                [
                    {
                        'Name': 'QA Sorted Product',
                        'Quantity': '5',
                        'Location': shelf.name,
                        'Label Code': '',
                    },
                    {
                        'Name': 'QA Sorted Product',
                        'Quantity': '7',
                        'Location': shelf.name,
                        'Label Code': 'LBL-SORT',
                    },
                ]
            ),
            'stock.csv',
            {
                'name': 'Name',
                'quantity': 'Quantity',
                'location': 'Location',
                'label_code': 'Label Code',
            },
            _ctx(async_test_user),
        )
        await db.commit()

        assert (result['updated'], result['imported'], result['failed']) == (
            2,
            0,
            0,
        ), result
        records = await _records(db, org_id, 'QA Sorted Product')
        assert len(records) == 2
        assert sorted(record.quantity for record in records) == [
            Decimal('5.000'),
            Decimal('7.000'),
        ]
        assert [record.label_code for record in records if record.label_code] == [
            'LBL-SORT'
        ]
