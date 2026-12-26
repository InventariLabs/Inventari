"""A corrected export uploaded back updates the stock it names.

An edited row of an exported sheet keeps the record it names and sets the
quantity column through a stock correction, so a second upload shows the
sheet's figure instead of adding it on top. A product without a code is
matched by its name and brand, and a category visible across the
installation is reused rather than copied.
"""

from datetime import date, timedelta
from decimal import Decimal

import pandas as pd
import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UserContextDTO
from app.models.category import Category
from app.models.item import Item
from app.models.stock_move import StockMove, StockMoveReferenceType
from app.services.items._import import import_items

pytestmark = pytest.mark.usefixtures('frozen_clock')

_MAPPING = {
    'name': 'Name',
    'sku': 'SKU',
    'quantity': 'Quantity',
    'brand': 'Brand',
    'expiry_date': 'Expiry',
}


def _csv(rows: list[dict]) -> bytes:
    return pd.DataFrame(rows).to_csv(index=False).encode()


def _ctx(user) -> UserContextDTO:
    return UserContextDTO(
        id=user.id, organization_id=user.organization_id, role='admin'
    )


def _row(**extra: object) -> dict:
    return {
        'Name': 'Cocoa',
        'SKU': '',
        'Quantity': '20',
        'Brand': 'Old brand',
        'Expiry': (date.today() + timedelta(days=365)).isoformat(),
        **extra,
    }


async def _records(db: AsyncSession, org_id, name: str) -> list[Item]:
    return list(
        (
            await db.scalars(
                select(Item).where(
                    Item.organization_id == org_id,
                    Item.name == name,
                    Item.is_deleted.is_(False),
                )
            )
        ).all()
    )


async def _corrective_moves(db: AsyncSession, org_id) -> list[StockMove]:
    return list(
        (
            await db.scalars(
                select(StockMove).where(
                    StockMove.organization_id == org_id,
                    # A sheet's correction: the file is the source, the
                    # reason says the number was put right.
                    StockMove.reference_type == StockMoveReferenceType.IMPORT,
                    StockMove.reason == 'correction',
                )
            )
        ).all()
    )


@pytest.mark.integration
@pytest.mark.asyncio
class TestAReimportedSheetUpdatesItsRecords:
    async def test_default_import_updates_the_coded_record_and_its_quantity(
        self, real_async_db_session, async_test_user, async_test_storage_location
    ):
        db = real_async_db_session
        first = await import_items(
            db,
            _csv([_row(SKU='CO-1')]),
            'stock.csv',
            _MAPPING,
            _ctx(async_test_user),
            create_missing_locations=False,
            create_missing_categories=False,
        )
        await db.commit()
        assert (first['imported'], first['updated']) == (1, 0), first

        expiry = date.today() + timedelta(days=400)
        edited = await import_items(
            db,
            _csv(
                [
                    _row(
                        Name='Cocoa powder',
                        SKU='CO-1',
                        Quantity='25',
                        Brand='New brand',
                        Expiry=expiry.isoformat(),
                    )
                ]
            ),
            'stock.csv',
            _MAPPING,
            _ctx(async_test_user),
            create_missing_locations=False,
            create_missing_categories=False,
        )
        await db.commit()

        assert (edited['updated'], edited['imported']) == (1, 0), edited
        [item] = await _records(db, async_test_user.organization_id, 'Cocoa powder')
        assert item.quantity == Decimal('25.000')
        assert item.brand == 'New brand'
        assert item.expiry_date == expiry

        moves = await _corrective_moves(db, async_test_user.organization_id)
        assert [(move.quantity, move.to_location_id) for move in moves] == [
            (Decimal('5.000'), async_test_storage_location.id)
        ]

        # Uploading the same corrected sheet again keeps the figure: the
        # quantity column is a state the record holds, not a delta.
        again = await import_items(
            db,
            _csv(
                [
                    _row(
                        Name='Cocoa powder',
                        SKU='CO-1',
                        Quantity='25',
                        Brand='New brand',
                        Expiry=expiry.isoformat(),
                    )
                ]
            ),
            'stock.csv',
            _MAPPING,
            _ctx(async_test_user),
            create_missing_locations=False,
            create_missing_categories=False,
        )
        await db.commit()

        assert (again['updated'], again['imported']) == (1, 0), again
        [item] = await _records(db, async_test_user.organization_id, 'Cocoa powder')
        assert item.quantity == Decimal('25.000')
        assert len(await _corrective_moves(db, async_test_user.organization_id)) == 1

    async def test_default_import_updates_the_codeless_record_by_name(
        self, real_async_db_session, async_test_user, async_test_storage_location
    ):
        db = real_async_db_session
        await import_items(
            db,
            _csv(
                [
                    {
                        'Name': 'QA Stock Product',
                        'SKU': '',
                        'Quantity': '20',
                        'Brand': '',
                        'Expiry': '',
                    }
                ]
            ),
            'stock.csv',
            _MAPPING,
            _ctx(async_test_user),
            create_missing_locations=False,
            create_missing_categories=False,
        )
        await db.commit()

        result = await import_items(
            db,
            _csv(
                [
                    {
                        'Name': 'QA Stock Product',
                        'SKU': '',
                        'Quantity': '25',
                        'Brand': 'QA Brand',
                        'Expiry': '',
                    }
                ]
            ),
            'stock.csv',
            _MAPPING,
            _ctx(async_test_user),
            create_missing_locations=False,
            create_missing_categories=False,
        )
        await db.commit()

        assert (result['updated'], result['imported']) == (1, 0), result
        [item] = await _records(db, async_test_user.organization_id, 'QA Stock Product')
        assert item.quantity == Decimal('25.000')
        assert item.brand == 'QA Brand'
        assert item.storage_location_id == async_test_storage_location.id

    async def test_leave_alone_leaves_a_codeless_record_by_name(
        self, real_async_db_session, async_test_user, async_test_storage_location
    ):
        db = real_async_db_session
        await import_items(
            db,
            _csv(
                [
                    {
                        'Name': 'QA Stock Product',
                        'SKU': '',
                        'Quantity': '20',
                        'Brand': '',
                        'Expiry': '',
                    }
                ]
            ),
            'stock.csv',
            _MAPPING,
            _ctx(async_test_user),
            create_missing_locations=False,
            create_missing_categories=False,
        )
        await db.commit()

        result = await import_items(
            db,
            _csv(
                [
                    {
                        'Name': 'QA Stock Product',
                        'SKU': '',
                        'Quantity': '25',
                        'Brand': '',
                        'Expiry': '',
                    }
                ]
            ),
            'stock.csv',
            _MAPPING,
            _ctx(async_test_user),
            on_label_match='skip',
            create_missing_locations=False,
            create_missing_categories=False,
        )
        await db.commit()

        assert (result['skipped'], result['imported']) == (1, 0), result
        [item] = await _records(db, async_test_user.organization_id, 'QA Stock Product')
        assert item.quantity == Decimal('20.000')


_MAPPING_WITH_CATEGORY = {
    'name': 'Name',
    'quantity': 'Quantity',
    'category': 'Category',
}


@pytest.mark.integration
@pytest.mark.asyncio
class TestAnImportReusesAVisibleCategory:
    async def test_a_category_visible_across_the_installation_is_reused(
        self,
        real_async_db_session,
        async_test_user,
        async_test_storage_location,
    ):
        db = real_async_db_session
        shared = Category(name='Mąki i cukry', organization_id=None)
        db.add(shared)
        await db.flush()

        result = await import_items(
            db,
            _csv([{'Name': 'Flour', 'Quantity': '1', 'Category': 'mąki i cukry'}]),
            'stock.csv',
            _MAPPING_WITH_CATEGORY,
            _ctx(async_test_user),
            create_missing_locations=False,
        )
        await db.commit()

        assert result['created_categories'] == [], result
        [item] = await _records(db, async_test_user.organization_id, 'Flour')
        assert item.category_id == shared.id
        count = await db.scalar(
            select(func.count(Category.id)).where(
                Category.name.ilike('mąki i cukry'),
                Category.organization_id.is_(None)
                | (Category.organization_id == async_test_user.organization_id),
            )
        )
        assert count == 1
