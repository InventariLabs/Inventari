"""The Prices screen shows cost and margin only with the margin permission, and says when it has no cost."""

from __future__ import annotations

from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from tests.integration._shelf import put_on_shelf, run_in_async_session, shelf_keeper

from ._scene import API

pytestmark = pytest.mark.integration


def _rows(
    client: TestClient, headers: dict[str, str], **params: str
) -> dict[str, dict[str, Any]]:
    response = client.get(f'{API}/prices', headers=headers, params=params)
    assert response.status_code == 200, response.text
    return {row['name']: row for row in response.json()['items']}


class TestThePricesScreenShowsMarginOnlyToThoseWhoMay:
    def test_cost_and_margin_come_with_the_permission_and_no_cost_is_said_plainly(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        db_session: Session,
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        shelf: StorageLocation,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        costed = h.create_template(sales_org, name='Costed jam', sku='JAM-1')
        db_session.commit()

        async def _stock(session: AsyncSession) -> None:
            keeper = await shelf_keeper(session, sales_org.id)
            await put_on_shelf(
                session,
                keeper,
                costed,
                shelf.id,
                Decimal('10'),
                purchase_price='8.00',
                currency='EUR',
            )

        run_in_async_session(async_engine_fixture, _stock)
        client.put(
            f'{API}/prices/base/{costed.id}', headers=headers, json={'price': '10.00'}
        )
        manager = h.create_user(sales_org, email='boss@example.com', role='manager')
        seen = _rows(client, h.get_auth_headers(manager), scope='base')
        assert seen['Costed jam']['cost'] == '8.000000'
        assert Decimal(seen['Costed jam']['margin_percent']) == Decimal('20.0')
        assert seen['Costed jam']['no_cost'] is False
        assert seen['Raspberry syrup']['no_cost'] is True
        assert seen['Raspberry syrup']['margin_percent'] is None

    def test_a_reader_without_the_permission_gets_no_cost_at_all(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        sales_org: Organization,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        clerk = h.create_user(sales_org, email='clerk@example.com', role='user')
        seen = _rows(client, h.get_auth_headers(clerk), scope='base')
        row = seen['Raspberry syrup']
        assert row['price'] == '11.500000'
        assert row['cost'] is None
        assert row['margin_percent'] is None
        assert row['no_cost'] is None

    def test_a_clerk_may_read_prices_but_not_change_them(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        sales_org: Organization,
        syrup: ProductTemplate,
        trading: dict[str, Any],
    ) -> None:
        clerk = h.create_user(sales_org, email='clerk2@example.com', role='user')
        refused = client.put(
            f'{API}/prices/base/{syrup.id}',
            headers=h.get_auth_headers(clerk),
            json={'price': '1.00'},
        )
        assert refused.status_code == 403, refused.text

    def test_a_price_row_names_the_version_a_change_must_send(
        self,
        client: TestClient,
        headers: dict[str, str],
        sales_org: Organization,
        syrup: ProductTemplate,
        trading: dict[str, Any],
    ) -> None:
        seen = _rows(client, headers, scope='base')['Raspberry syrup']
        assert seen['version'] == 1
        changed = client.put(
            f'{API}/prices/base/{syrup.id}',
            headers=headers,
            json={'price': '12.00', 'version': seen['version']},
        )
        assert changed.status_code in (200, 204), changed.text
        assert _rows(client, headers, scope='base')['Raspberry syrup']['version'] == 2

    def test_a_price_list_row_carries_the_name_of_its_product(
        self,
        client: TestClient,
        headers: dict[str, str],
        sales_org: Organization,
        syrup: ProductTemplate,
    ) -> None:
        made = client.post(
            f'{API}/price-lists', headers=headers, json={'name': 'Cafes'}
        )
        assert made.status_code == 201, made.text
        row = client.post(
            f'{API}/price-lists/{made.json()["id"]}/rows',
            headers=headers,
            json={'product_template_id': str(syrup.id), 'price': '9.00'},
        )
        assert row.status_code == 201, row.text
        assert row.json()['product_name'] == 'Raspberry syrup'
        listed = client.get(f'{API}/price-lists', headers=headers).json()['items']
        assert listed[0]['rows'][0]['product_name'] == 'Raspberry syrup'
