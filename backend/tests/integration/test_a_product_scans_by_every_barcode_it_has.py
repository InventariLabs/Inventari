"""The same goods in another package carry another barcode and are one product.

``ProductTemplate.barcode`` is the code the organization prints; the further
ones are read. A code names one product, so what one product has no other may
take, and every door that asks for a product by its code answers the same.
"""

from __future__ import annotations

from decimal import Decimal
from uuid import uuid4

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.barcode import gtin_check_digit
from app.core.public_api import core_api
from app.core.testing import auth_headers_for
from app.models.audit_log import AuditLog
from app.models.item import Item
from app.models.product_template import ProductTemplate
from app.schemas.label_pool import LabelAssignRequest
from app.services.items._import_existing import ExistingStock, RowIdentity
from app.services.items._import_products import _matched_by, match_product
from app.services.items._search_terms import item_matches_text
from app.services.items.scan_service import assign_label_or_barcode
from app.services.stock_quants_service import searched_products


def _code() -> str:
    body = '590' + str(uuid4().int)[:9]
    return body + gtin_check_digit(body)


@pytest.fixture
async def async_client(
    real_async_client: AsyncClient,
    real_async_db_session: AsyncSession,
    async_test_user,
    async_test_storage_location,
) -> AsyncClient:
    await real_async_db_session.commit()
    real_async_client.headers.update(auth_headers_for(async_test_user))
    return real_async_client


@pytest.fixture
def shelf_id(async_test_storage_location) -> str:
    return str(async_test_storage_location.id)


async def _add(client: AsyncClient, shelf_id: str, name: str, **fields) -> dict:
    response = await client.post(
        '/api/v1/items',
        json={'name': name, 'location_id': shelf_id, 'quantity': 1, **fields},
    )
    assert response.status_code in (200, 201), response.text
    return response.json()


async def _set(client: AsyncClient, item: dict, **fields):
    return await client.put(f'/api/v1/items/{item["id"]}', json=fields)


class TestAFurtherBarcode:
    async def test_every_door_finds_the_product_by_it(
        self,
        async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        async_test_user,
        shelf_id: str,
    ) -> None:
        db, org_id = real_async_db_session, async_test_user.organization_id
        main, further = _code(), _code()
        item = await _add(async_client, shelf_id, 'Oat drink', barcode=main)

        saved = await _set(async_client, item, extra_barcodes=[further])

        assert saved.status_code == 200, saved.text
        assert saved.json()['template']['barcode'] == main
        assert saved.json()['template']['extra_barcodes'] == [further]
        product_id = item['template_id']

        scanned = (await async_client.get(f'/api/v1/labels/scan/{further}')).json()
        assert scanned['action'] == 'show_stock_actions'
        assert scanned['stock_summary']['template']['id'] == product_id
        looked_up = await async_client.get(
            '/api/v1/items/product-templates/lookup', params={'barcode': further}
        )
        assert looked_up.json()['product_template_id'] == product_id
        for found in (
            await core_api.product_templates.lookup_by_barcode_async(
                db, org_id, further
            ),
            (
                await core_api.product_templates.search_ranked_async(
                    db, org_id, further, limit=1
                )
            )[0],
        ):
            assert str(found.id) == product_id
        for typed in (further, further[2:9]):
            rows = await db.scalars(
                select(Item.id).where(item_matches_text(typed, org_id))
            )
            assert [str(i) for i in rows] == [item['id']]
            groups = await db.scalars(searched_products(org_id, f'%{typed}%'))
            assert [str(i) for i in groups] == [product_id]
        assert [
            str(record.item_id)
            for record in (await ExistingStock.load(db, org_id)).joined_by(
                RowIdentity('Another name', None, further, None, None)
            )
        ] == [item['id']]

    async def test_a_row_with_another_sku_is_the_product_its_code_names(
        self,
        async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        async_test_user,
        shelf_id: str,
    ) -> None:
        further = _code()
        item = await _add(async_client, shelf_id, 'Flour', barcode=_code(), sku='OWN-1')
        await _set(async_client, item, extra_barcodes=[further])

        card, sku, varies = await match_product(
            real_async_db_session,
            async_test_user.organization_id,
            name='Flour',
            barcode=further,
            brand=None,
            sku='THEIRS-1',
        )

        assert card is not None
        assert (str(card.id), sku, varies) == (item['template_id'], None, False)
        assert _matched_by(card, 'THEIRS-1', further) == 'barcode'

    async def test_goods_scanned_by_it_join_the_record_and_leave_it_bare(
        self,
        async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        async_test_user,
        async_test_storage_location,
        shelf_id: str,
    ) -> None:
        db = real_async_db_session
        further = _code()
        item = await _add(async_client, shelf_id, 'Rice', barcode=_code())
        await _set(async_client, item, extra_barcodes=[further])

        again = await assign_label_or_barcode(
            db,
            further,
            LabelAssignRequest(
                location_id=async_test_storage_location.id, name='Rice', quantity=2
            ),
            async_test_user,
        )
        await db.commit()

        assert str(again.id) == item['id']
        await db.refresh(again)
        assert again.quantity == Decimal(3)
        # A second delivery typed into the form is one product too, and its
        # record does not wear the code a second time.
        added = await _add(async_client, shelf_id, 'Rice, new bag', barcode=further)
        assert added['template_id'] == item['template_id']
        assert added['barcode'] is None

    async def test_a_code_left_on_the_products_own_record_can_be_added(
        self, async_client: AsyncClient, shelf_id: str
    ) -> None:
        """Added under a known name, an unknown code stays on that one record.

        A second record with it was then refused; on the product, it is not.
        """
        further = _code()
        await _add(async_client, shelf_id, 'Flour', barcode=_code())
        wearing = await _add(async_client, shelf_id, 'Flour', barcode=further)
        assert wearing['barcode'] == further

        saved = await _set(async_client, wearing, extra_barcodes=[further])
        third = await _add(async_client, shelf_id, 'Flour', barcode=further)

        assert saved.status_code == 200, saved.text
        assert third['template_id'] == wearing['template_id']

    async def test_the_change_is_journalled_and_moves_every_record_of_the_product(
        self,
        async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        shelf_id: str,
    ) -> None:
        further = _code()
        first = await _add(async_client, shelf_id, 'Tea', barcode=_code())
        second = await _add(async_client, shelf_id, 'Tea')

        await _set(async_client, first, extra_barcodes=[further])

        other = (await async_client.get(f'/api/v1/items/{second["id"]}')).json()
        assert other['version'] == second['version'] + 1
        snapshots = await real_async_db_session.scalars(
            select(AuditLog.snapshot).where(AuditLog.target_id == first['id'])
        )
        assert any(
            (s or {}).get('after', {}).get('extra_barcodes') == [further]
            for s in snapshots
        )


class TestOneCodeOneProduct:
    @pytest.mark.parametrize('held_as', ['main', 'further', 'record'])
    async def test_a_code_another_product_has_is_refused(
        self, async_client: AsyncClient, shelf_id: str, held_as: str
    ) -> None:
        taken = _code()
        if held_as == 'record':
            await _add(async_client, shelf_id, 'Salt', barcode=_code())
            await _add(async_client, shelf_id, 'Salt', barcode=taken)
        else:
            main = taken if held_as == 'main' else _code()
            salt = await _add(async_client, shelf_id, 'Salt', barcode=main)
            if held_as == 'further':
                await _set(async_client, salt, extra_barcodes=[taken])
        sugar = await _add(async_client, shelf_id, 'Sugar', barcode=_code())

        refused = await _set(async_client, sugar, extra_barcodes=[taken])

        assert refused.status_code == 409, refused.text
        assert refused.json()['detail']['code'] == 'BARCODE_IN_USE'

    async def test_a_further_code_is_no_other_products_main_one(
        self,
        async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        async_test_user,
        shelf_id: str,
    ) -> None:
        taken = _code()
        salt = await _add(async_client, shelf_id, 'Salt', barcode=_code())
        await _set(async_client, salt, extra_barcodes=[taken])
        bare = await _add(async_client, shelf_id, 'Sugar')

        typed = await _set(async_client, bare, barcode=taken)
        created = await async_client.post(
            '/api/v1/items/product-templates', json={'name': 'Sugar', 'barcode': taken}
        )

        assert typed.status_code == 409, typed.text
        assert created.status_code == 409, created.text

    async def test_a_cartons_code_is_refused(
        self, async_client: AsyncClient, shelf_id: str
    ) -> None:
        item = await _add(async_client, shelf_id, 'Juice', barcode=_code())
        body = '1' + _code()[:12]

        refused = await _set(
            async_client, item, extra_barcodes=[body + gtin_check_digit(body)]
        )

        assert refused.status_code == 400, refused.text
        assert refused.json()['detail']['code'] == 'BARCODE_IS_A_CARTON_CODE'

    async def test_a_shared_product_takes_none(
        self,
        async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        shelf_id: str,
    ) -> None:
        db = real_async_db_session
        shared = ProductTemplate(name=f'Shared {uuid4()}', barcode=_code())
        db.add(shared)
        await db.commit()
        item = await _add(async_client, shelf_id, shared.name, barcode=shared.barcode)

        unchanged = await _set(async_client, item, extra_barcodes=[])
        refused = await _set(async_client, item, extra_barcodes=[_code()])

        assert unchanged.status_code == 200, unchanged.text
        assert refused.status_code == 400, refused.text


class TestTheList:
    async def test_it_is_written_whole_and_left_alone_when_not_named(
        self, async_client: AsyncClient, shelf_id: str
    ) -> None:
        main, one, two = _code(), _code(), _code()
        item = await _add(async_client, shelf_id, 'Pasta', barcode=main)

        both = await _set(
            async_client, item, extra_barcodes=[one, f' {one} ', two, main]
        )
        renamed = await _set(async_client, item, description='Durum')
        fewer = await _set(async_client, item, extra_barcodes=[two])
        none = await _set(async_client, item, extra_barcodes=[])

        assert both.json()['template']['extra_barcodes'] == [one, two]
        assert renamed.json()['template']['extra_barcodes'] == [one, two]
        assert fewer.json()['template']['extra_barcodes'] == [two]
        assert none.json()['template']['extra_barcodes'] == []

    async def test_a_code_typed_as_the_main_one_leaves_the_list(
        self,
        async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        shelf_id: str,
    ) -> None:
        main, further = _code(), _code()
        item = await _add(async_client, shelf_id, 'Beans', barcode=main)
        await _set(async_client, item, extra_barcodes=[further])

        # While the product has a main code, one of its others is no change.
        kept = (await _set(async_client, item, barcode=further)).json()
        assert kept['template']['barcode'] == main
        assert kept['barcode'] is None

        await _set(async_client, item, barcode='')
        moved = (await _set(async_client, item, barcode=further)).json()

        assert moved['template']['barcode'] == further
        assert moved['template']['extra_barcodes'] == []
