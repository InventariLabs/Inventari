"""Confirming asks the warehouse's questions first, and shows what the warehouse made of it."""

from __future__ import annotations

from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.modules.sales.models import SalesOrderDocument
from app.modules.warehouse.models import Document
from tests.integration._shelf import put_on_shelf, run_in_async_session, shelf_keeper

from ._scene import API, order_of, place, read, stock_line

pytestmark = pytest.mark.integration

PROFILE = '/api/v1/warehouse/profile'


def _documents_of_type(db: Session, org: Organization) -> int:
    return int(
        db.scalar(
            select(func.count())
            .select_from(Document)
            .where(Document.organization_id == org.id, Document.type == 'OUT')
        )
        or 0
    )


class TestConfirmingHoldsTheGoodsTheWayTheWarehouseWould:
    def test_a_customer_without_a_tax_id_is_refused_before_any_document_exists(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        customer.tax_id = None
        db_session.commit()
        required = client.put(
            PROFILE, headers=headers, json={'require_partner_tax_id': True}
        )
        assert required.status_code == 200, required.text
        offer = order_of(client, headers, customer, [stock_line(syrup)], as_offer=True)
        refused = client.post(
            f'{API}/orders/{offer["id"]}/confirm', headers=headers, json={}
        )
        assert refused.status_code == 400, refused.text
        assert refused.json()['detail']['code'] == 'SALES_TAX_ID_REQUIRED'
        message = refused.json()['detail']['message']
        assert 'Café Aroma' in message
        assert 'tax id' in message
        assert 'private person' in message
        assert _documents_of_type(db_session, sales_org) == 0
        assert read(client, headers, offer['id'])['status'] == 'OFFER'

    def test_a_customer_without_a_tax_id_is_refused_under_the_country_default(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        """The invoicing hand-off keeps the country's requirement strict: a
        Polish organization cannot confirm an order for a customer without a
        tax id even when the document profile leaves the question to the
        country."""
        sales_org.country = 'PL'
        customer.tax_id = None
        db_session.commit()
        offer = order_of(client, headers, customer, [stock_line(syrup)], as_offer=True)
        refused = client.post(
            f'{API}/orders/{offer["id"]}/confirm', headers=headers, json={}
        )
        assert refused.status_code == 400, refused.text
        assert refused.json()['detail']['code'] == 'SALES_TAX_ID_REQUIRED'
        assert _documents_of_type(db_session, sales_org) == 0
        assert read(client, headers, offer['id'])['status'] == 'OFFER'

    def test_confirming_twice_leaves_one_wz(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        offer = order_of(client, headers, customer, [stock_line(syrup)], as_offer=True)
        for _ in range(2):
            again = client.post(
                f'{API}/orders/{offer["id"]}/confirm', headers=headers, json={}
            )
            assert again.status_code == 200, again.text
        assert _documents_of_type(db_session, sales_org) == 1
        links = db_session.scalar(
            select(func.count())
            .select_from(SalesOrderDocument)
            .where(SalesOrderDocument.order_id == offer['id'])
        )
        assert links == 1

    def test_a_line_with_less_on_the_shelf_waits_and_is_reserved_when_goods_arrive(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        first = order_of(client, headers, customer, [stock_line(syrup, '80')])
        assert first['lines'][0]['reserve_state'] == 'full'
        second = order_of(client, headers, customer, [stock_line(syrup, '30')])
        line = second['lines'][0]
        assert line['reserve_state'] == 'partial'
        assert line['quantity_reserved'] == '20.000'
        nothing = client.post(
            f'{API}/orders/{second["id"]}/reserve', headers=headers, json={}
        )
        assert nothing.status_code == 400
        assert nothing.json()['detail']['code'] == 'SALES_NOTHING_TO_RESERVE'

    def test_an_order_with_nothing_on_the_shelf_still_confirms_and_waits(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        sales_org: Organization,
        customer: Partner,
        trading: dict[str, Any],
    ) -> None:
        unstocked = h.create_template(sales_org, name='Not yet in', sku='NEW-1')
        client.put(
            f'{API}/prices/base/{unstocked.id}', headers=headers, json={'price': '3'}
        )
        empty = place(client, headers, customer, [stock_line(unstocked, '5')])
        assert empty.status_code == 201, empty.text
        body = empty.json()
        assert body['status'] == 'CONFIRMED'
        assert body['documents'] == []
        assert body['lines'][0]['reserve_state'] == 'none'

    def test_two_lines_of_one_product_share_the_stock_on_the_shelf(
        self,
        client: TestClient,
        headers: dict[str, str],
        db_session: Session,
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        priced: dict[str, Any],
    ) -> None:
        db_session.commit()

        async def _put(session: AsyncSession) -> None:
            keeper = await shelf_keeper(session, sales_org.id)
            await put_on_shelf(session, keeper, syrup, shelf.id, Decimal('15'))

        run_in_async_session(async_engine_fixture, _put)
        db_session.expire_all()

        order = order_of(
            client,
            headers,
            customer,
            [stock_line(syrup, '10'), stock_line(syrup, '10', unit_price='0')],
        )
        assert order['status'] == 'CONFIRMED'
        first, second = order['lines']
        assert first['quantity_reserved'] == '10.000'
        assert first['reserve_state'] == 'full'
        assert second['quantity_reserved'] == '5.000'
        assert second['reserve_state'] == 'partial'
        assert Decimal(first['quantity_reserved']) + Decimal(
            second['quantity_reserved']
        ) == Decimal('15')
