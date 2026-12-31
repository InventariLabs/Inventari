"""Merging two products moves everything to one and posts nothing.

What stood on each shelf, what it cost, what was held for an order and what
happened to it are the same before and after, under one product. The codes of
both go on scanning.
"""

from __future__ import annotations

from collections import Counter
from datetime import date, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.barcode import gtin_check_digit
from app.core.public_api import core_api
from app.core.testing import ModuleTestHelper, auth_headers_for
from app.models.audit_log import AuditLog
from app.models.item import Item
from app.models.item_history import ItemHistory
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.role import Role, UserRole
from app.models.stock_lot import LotStatus, StockLot
from app.models.stock_move import StockMove
from app.models.stock_quants_from_records import stock_quants_from_records
from app.models.stock_reservation import StockReservation
from app.models.stock_valuation_layer import StockValuationLayer
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from app.services._product_references import references_to_async
from app.services.analytics.reconciliation import get_reconciliation_async
from app.services.product_merge import _MOVED_HERE
from tests.integration._shelf import put_on_shelf, reserve_for_an_order

PRODUCTS = '/api/v1/items/product-templates'


def _code() -> str:
    body = '590' + str(uuid4().int)[:9]
    return body + gtin_check_digit(body)


@pytest.fixture
def db(real_async_db_session: AsyncSession) -> AsyncSession:
    return real_async_db_session


@pytest.fixture
def org_id(async_test_user) -> UUID:
    return async_test_user.organization_id


@pytest.fixture
async def client(
    real_async_client: AsyncClient,
    db: AsyncSession,
    async_test_user,
    async_test_storage_location,
) -> AsyncClient:
    await db.commit()
    real_async_client.headers.update(auth_headers_for(async_test_user))
    return real_async_client


@pytest.fixture
async def shelves(
    db: AsyncSession, client: AsyncClient, async_test_storage_location
) -> tuple[UUID, UUID]:
    """Two shelves: one both products stand on, one only the merged product."""
    first = async_test_storage_location
    second = StorageLocation(
        name='Second shelf',
        organization_id=first.organization_id,
        storage_type_id=first.storage_type_id,
        created_by=first.created_by,
    )
    db.add(second)
    await db.commit()
    return first.id, second.id


async def _product(db: AsyncSession, org_id: UUID, name: str, **fields: Any) -> UUID:
    unit = await db.scalar(
        select(Uom.id).where(Uom.symbol == fields.pop('unit', 'pcs')).limit(1)
    )
    product = ProductTemplate(name=name, organization_id=org_id, uom_id=unit, **fields)
    db.add(product)
    await db.commit()
    return product.id


async def _card(db: AsyncSession, product_id: UUID) -> ProductTemplate:
    card = await db.get(ProductTemplate, product_id, populate_existing=True)
    assert card is not None
    return card


async def _merge(client: AsyncClient, kept: UUID, merged: UUID):
    return await client.post(
        f'{PRODUCTS}/{kept}/merge', json={'merged_template_id': str(merged)}
    )


async def _merged(client: AsyncClient, kept: UUID, merged: UUID) -> dict[str, Any]:
    response = await _merge(client, kept, merged)
    assert response.status_code == 200, response.text
    return response.json()


async def _refused(client: AsyncClient, kept: UUID, merged: UUID) -> str:
    response = await _merge(client, kept, merged)
    assert response.status_code == 400, response.text
    return response.json()['detail']['code'].lower()


class TestTheStock:
    async def test_quantity_value_holds_and_movements_add_up(
        self,
        client: AsyncClient,
        db: AsyncSession,
        org_id: UUID,
        async_test_user,
        shelves,
    ) -> None:
        shared, own = shelves
        kept = await _product(db, org_id, 'Tomatoes 400 g')
        merged = await _product(db, org_id, 'Tomatoes, tin')
        both = [kept, merged]
        for product, shelf, quantity, price in (
            (kept, shared, 5, '2.00'),
            (merged, shared, 7, '3.50'),
            (merged, own, 2, '4.00'),
        ):
            await put_on_shelf(
                db,
                async_test_user,
                await _card(db, product),
                shelf,
                quantity,
                purchase_price=price,
                currency='USD',
            )
        await reserve_for_an_order(db, await _card(db, merged), shared, 3)
        await db.commit()

        async def books() -> dict[str, Any]:
            db.expire_all()
            quants = stock_quants_from_records
            held: Counter[UUID] = Counter()
            for row in await db.execute(
                select(quants).where(quants.c.product_template_id.in_(both))
            ):
                held[row.storage_location_id] += row.quantity
            moves = await db.execute(
                select(
                    StockMove.id,
                    StockMove.quantity,
                    StockMove.created_at,
                    StockMove.updated_at,
                ).where(StockMove.product_template_id.in_(both))
            )
            layers = await db.execute(
                select(
                    StockValuationLayer.id,
                    StockValuationLayer.remaining_qty,
                    StockValuationLayer.unit_cost,
                ).where(StockValuationLayer.product_template_id.in_(both))
            )
            gaps = await get_reconciliation_async(db, org_id)
            return {
                'held': held,
                'moves': {tuple(row) for row in moves},
                'layers': {tuple(row) for row in layers},
                'gaps': gaps.model_dump(exclude={'items_scanned'}),
            }

        before = await books()
        assert before['held'] == {shared: 12, own: 2}
        assert sum(left * cost for _, left, cost in before['layers']) == Decimal('42.5')

        await _merged(client, kept, merged)

        assert await books() == before
        assert await db.get(ProductTemplate, merged) is None
        for table in (StockMove, StockValuationLayer, Item):
            column = table.template_id if table is Item else table.product_template_id
            assert set(
                await db.scalars(select(column).where(table.organization_id == org_id))
            ) == {kept}

        holds = (await db.scalars(select(StockReservation))).all()
        assert [hold.quantity for hold in holds if hold.organization_id == org_id] == [
            3
        ]
        # The hold stands on the kept product's shelf, so it limits what is free.
        free = await core_api.stock.reserve_for_document_async(
            db, org_id, kept, shared, Decimal(12), document_id=uuid4()
        )
        assert free.unreserved_quantity == 3

    async def test_a_record_deleted_before_can_be_restored(
        self,
        client: AsyncClient,
        db: AsyncSession,
        org_id: UUID,
        async_test_user,
        shelves,
    ) -> None:
        kept = await _product(db, org_id, 'Rice')
        merged = await _product(db, org_id, 'Rice 1 kg')
        gone = await put_on_shelf(
            db, async_test_user, await _card(db, merged), shelves[1], 4
        )
        await db.commit()
        gone_id = gone.id
        assert (await client.delete(f'/api/v1/items/{gone_id}')).status_code < 300

        await _merged(client, kept, merged)

        restored = await client.post(f'/api/v1/items/{gone_id}/restore')
        assert restored.status_code == 200, restored.text
        assert restored.json()['template_id'] == str(kept)


class TestTheRecords:
    async def test_they_read_as_the_kept_product_and_keep_their_history(
        self,
        client: AsyncClient,
        db: AsyncSession,
        org_id: UUID,
        async_test_user,
        shelves,
    ) -> None:
        kept = await _product(db, org_id, 'Olive oil', brand='Monini')
        merged = await _product(db, org_id, 'Oil (olive)')
        renamed = await put_on_shelf(
            db, async_test_user, await _card(db, kept), shelves[0], 1
        )
        record = await put_on_shelf(
            db, async_test_user, await _card(db, merged), shelves[0], 1
        )
        await db.commit()
        renamed_id, record_id, version = renamed.id, record.id, record.version
        # The product's name today is the one on its records, not its card's.
        response = await client.put(
            f'/api/v1/items/{renamed_id}', json={'name': 'Olive oil 1 l'}
        )
        assert response.status_code == 200, response.text
        db.expire_all()
        events = set(
            await db.scalars(
                select(ItemHistory.id).where(ItemHistory.item_id == record_id)
            )
        )

        await _merged(client, kept, merged)

        db.expire_all()
        moved = await db.get(Item, record_id)
        assert moved is not None
        assert (moved.name, moved.brand) == ('Olive oil 1 l', 'Monini')
        assert moved.version > version
        history = (
            await db.scalars(
                select(ItemHistory).where(ItemHistory.item_id == record_id)
            )
        ).all()
        assert events < {event.id for event in history}
        [added] = [event for event in history if event.id not in events]
        assert added.changes['old']['name'] == 'Oil (olive)'
        assert added.changes['old']['product_template_name'] == 'Oil (olive)'
        assert added.changes['new']['product_template_id'] == str(kept)


class TestTheCodes:
    async def test_both_barcodes_and_the_old_sku_scan_as_the_kept_product(
        self, client: AsyncClient, db: AsyncSession, org_id: UUID, shelves
    ) -> None:
        main, second, third = _code(), _code(), _code()
        kept = await _product(db, org_id, 'Oat drink', barcode=main, sku='OAT-A')
        merged = await _product(db, org_id, 'Oat milk', barcode=second, sku='OAT-B')
        added = await client.post(
            '/api/v1/items',
            json={
                'name': 'Oat milk',
                'barcode': second,
                'location_id': str(shelves[0]),
                'quantity': 1,
            },
        )
        assert added.json()['template_id'] == str(merged)
        saved = await client.put(
            f'/api/v1/items/{added.json()["id"]}', json={'extra_barcodes': [third]}
        )
        assert saved.status_code == 200, saved.text

        answer = await _merged(client, kept, merged)

        assert answer['barcode'] == main
        assert set(answer['extra_barcodes']) == {second, third, 'OAT-B'}
        for code in (main, second, third, 'OAT-B'):
            scanned = (await client.get(f'/api/v1/labels/scan/{code}')).json()
            assert scanned['stock_summary']['template']['id'] == str(kept), code

    async def test_a_product_without_a_barcode_takes_the_merged_ones(
        self, client: AsyncClient, db: AsyncSession, org_id: UUID
    ) -> None:
        code = _code()
        kept = await _product(db, org_id, 'Salt', sku='STM-AAAA1111')
        merged = await _product(
            db, org_id, 'Sea salt', barcode=code, sku='STM-BBBB2222'
        )

        answer = await _merged(client, kept, merged)

        assert (answer['barcode'], answer['extra_barcodes']) == (code, ['STM-BBBB2222'])
        # A label printed before the product had a barcode carries the drawn SKU.
        for printed in (code, 'STM-BBBB2222', 'STM-AAAA1111'):
            scanned = (await client.get(f'/api/v1/labels/scan/{printed}')).json()
            assert scanned['stock_summary']['template']['id'] == str(kept), printed


@pytest.mark.usefixtures('frozen_clock')
class TestTheBatches:
    async def _batch(
        self, db: AsyncSession, org_id: UUID, product: UUID, **fields: Any
    ) -> UUID:
        lot = StockLot(
            organization_id=org_id,
            product_template_id=product,
            name='L-7',
            **{'expiry_date': date.today() + timedelta(days=120), **fields},
        )
        db.add(lot)
        await db.commit()
        return lot.id

    async def test_a_batch_both_products_have_becomes_one(
        self,
        client: AsyncClient,
        db: AsyncSession,
        org_id: UUID,
        async_test_user,
        shelves,
    ) -> None:
        kept = await _product(db, org_id, 'Cream')
        merged = await _product(db, org_id, 'Cream 30%')
        kept_lot = await self._batch(db, org_id, kept)
        merged_lot = await self._batch(db, org_id, merged)
        record = await put_on_shelf(
            db,
            async_test_user,
            await _card(db, merged),
            shelves[0],
            6,
            lot_id=merged_lot,
        )
        await db.commit()
        record_id = record.id

        await _merged(client, kept, merged)

        db.expire_all()
        assert (await db.get(Item, record_id)).lot_id == kept_lot  # type: ignore[union-attr]
        assert set(
            await db.scalars(
                select(StockMove.lot_id).where(StockMove.product_template_id == kept)
            )
        ) == {kept_lot}
        assert await db.get(StockLot, merged_lot) is None

    @pytest.mark.parametrize(
        'other', [{'expiry_date': date(2020, 6, 1)}, {'status': LotStatus.QUARANTINED}]
    )
    async def test_two_batches_that_differ_are_not_joined(
        self, client: AsyncClient, db: AsyncSession, org_id: UUID, other: dict[str, Any]
    ) -> None:
        kept = await _product(db, org_id, 'Butter')
        merged = await _product(db, org_id, 'Butter 82%')
        await self._batch(db, org_id, kept)
        lot = await self._batch(db, org_id, merged, **other)

        assert await _refused(client, kept, merged) == 'product_merge_batch_differs'

        db.expire_all()
        assert (await db.get(StockLot, lot)).product_template_id == merged  # type: ignore[union-attr]


class TestTheCard:
    async def test_it_keeps_its_own_settings_and_takes_the_missing_ones(
        self, client: AsyncClient, db: AsyncSession, org_id: UUID
    ) -> None:
        kept = await _product(
            db, org_id, 'Honey', min_quantity=2, meta_data={'maker': {'a': 1}}
        )
        merged = await _product(
            db,
            org_id,
            'Honey jar',
            min_quantity=9,
            shelf_life_days=400,
            description='Lime',
            meta_data={'maker': {'a': 2}, 'sales': {'b': 3}, 'is_stub': True},
        )

        await _merged(client, kept, merged)

        db.expire_all()
        card = await _card(db, kept)
        assert (card.name, card.min_quantity) == ('Honey', 2)
        assert (card.shelf_life_days, card.description) == (400, 'Lime')
        assert card.meta_data == {'maker': {'a': 1}, 'sales': {'b': 3}}
        entries = {
            entry.action: entry.snapshot
            for entry in await db.scalars(
                select(AuditLog).where(AuditLog.target_id.in_([kept, merged]))
            )
        }
        assert entries['HARD_DELETE']['merged_into'] == 'Honey'
        assert entries['UPDATE']['merged_product'] == 'Honey jar'
        assert entries['UPDATE']['after']['shelf_life_days'] == 400


class TestTheRefusals:
    async def test_a_product_with_itself_or_in_another_unit(
        self, client: AsyncClient, db: AsyncSession, org_id: UUID
    ) -> None:
        pieces = await _product(db, org_id, 'Flour bag')
        kilos = await _product(db, org_id, 'Flour', unit='kg')

        assert await _refused(client, pieces, pieces) == 'product_merge_same'
        assert await _refused(client, pieces, kilos) == 'product_merge_units_differ'

    async def test_a_product_that_is_not_the_organizations_own(
        self, client: AsyncClient, db: AsyncSession, org_id: UUID
    ) -> None:
        other = Organization(name='Another firm')
        db.add(other)
        await db.commit()
        own = await _product(db, org_id, 'Sugar')
        foreign = await _product(db, other.id, 'Sugar')
        shared = await _product(db, None, 'Sugar')  # type: ignore[arg-type]

        for kept, merged in ((own, foreign), (foreign, own)):
            assert (await _merge(client, kept, merged)).status_code == 404
        for kept, merged in ((own, shared), (shared, own)):
            assert await _refused(client, kept, merged) == 'shared_product_edit'

    async def test_someone_who_may_not_delete_products(
        self, client: AsyncClient, db: AsyncSession, org_id: UUID
    ) -> None:
        kept = await _product(db, org_id, 'Salt')
        merged = await _product(db, org_id, 'Table salt')
        organization = await db.get(Organization, org_id)
        assert organization is not None
        clerk = await ModuleTestHelper.create_user_async(
            db, organization, email=f'clerk_{uuid4().hex[:8]}@test.com', role='user'
        )
        role = Role(
            name=f'clerk_{uuid4().hex[:8]}',
            permissions=['items:read', 'items:write'],
            organization_id=org_id,
        )
        db.add(role)
        await db.flush()
        db.add(UserRole(user_id=clerk.id, role_id=role.id))
        await db.commit()
        client.headers.update(auth_headers_for(clerk))

        assert (await _merge(client, kept, merged)).status_code == 403


#: Tables whose rows a merge may drop because the kept product has its own.
_ONE_PER_PRODUCT = {
    'maker_bom_lines.child_template_id',
    'maker_ingredient_prices.product_template_id',
    'maker_label_facts.product_template_id',
    'maker_recipes.output_template_id',
    'po_reorder_rules.product_template_id',
    'putaway_capacity.product_template_id',
    'putaway_home_silenced.product_template_id',
    'recipe_substitutes.substitute_template_id',
    'sales_base_prices.product_template_id',
    'sales_customer_prices.product_template_id',
    'sales_price_list_rows.product_template_id',
    'tax_rate_assignments.product_template_id',
}


async def test_every_table_that_allows_one_row_per_product_is_known(
    db: AsyncSession,
) -> None:
    """A new one loses the merged product's row unless its module settles it.

    Decide for it (``register_product_merge``) before adding it to the list.
    """
    products = await references_to_async(db, 'product_templates')
    assert {
        f'{r.table_name}.{r.column_name}'
        for r in products
        if r.unique_keys and r.table_name not in _MOVED_HERE
    } == _ONE_PER_PRODUCT
    # A pick line is of one product, so it never names both joined batches.
    assert [
        r.table_name
        for r in await references_to_async(db, 'stock_lots')
        if r.unique_keys
    ] == ['wms_pick_line_lots']
    assert not [
        r.table_name
        for r in await references_to_async(db, 'stock_anchors')
        if r.unique_keys
    ]
