"""A price list names its units and customers, never prices below zero, and can be changed."""

from __future__ import annotations

from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncEngine

from app.core.public_api import core_api
from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate

from ._scene import API, read
from .test_an_order_from_the_customer_waits_for_the_seller import _submit

pytestmark = pytest.mark.integration


def _new_list(
    client: TestClient, headers: dict[str, str], name: str, **extra: Any
) -> dict[str, Any]:
    made = client.post(
        f'{API}/price-lists', headers=headers, json={'name': name, **extra}
    )
    assert made.status_code == 201, made.text
    body: dict[str, Any] = made.json()
    return body


def _assign(
    client: TestClient, headers: dict[str, str], customer: Partner, list_id: str
) -> None:
    terms = client.put(
        f'{API}/partners/{customer.id}/terms',
        headers=headers,
        json={'price_list_id': list_id},
    )
    assert terms.status_code == 200, terms.text


class TestAPriceListSaysWhatItPricesAndForWhom:
    def test_a_row_and_a_searched_product_name_their_unit(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        sales_org: Organization,
    ) -> None:
        sugar = h.create_template(
            sales_org, name='Cane sugar', uom_id=h.get_uom('g').id
        )
        made = _new_list(client, headers, 'Cafes')
        row = client.post(
            f'{API}/price-lists/{made["id"]}/rows',
            headers=headers,
            json={'product_template_id': str(sugar.id), 'price': '2.50'},
        )
        assert row.status_code == 201, row.text
        assert row.json()['unit'] == 'g'

        listed = client.get(f'{API}/price-lists', headers=headers).json()['items']
        assert [r['unit'] for r in listed[0]['rows']] == ['g']
        hits = client.get(
            f'{API}/products/search', headers=headers, params={'q': 'Cane'}
        ).json()['items']
        assert [hit['unit'] for hit in hits] == ['g']

    def test_a_list_names_the_customers_it_prices(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
    ) -> None:
        made = _new_list(client, headers, 'Cafes')
        _assign(client, headers, customer, made['id'])

        listed = client.get(f'{API}/price-lists', headers=headers).json()['items']
        assert listed[0]['customer_names'] == ['Café Aroma']

    def test_a_percent_below_minus_100_is_refused_new_or_changed(
        self, client: TestClient, headers: dict[str, str]
    ) -> None:
        refused = client.post(
            f'{API}/price-lists',
            headers=headers,
            json={'name': 'Below', 'rule_percent': '-150'},
        )
        assert refused.status_code == 422, refused.text

        free = _new_list(client, headers, 'Free', rule_percent='-100')
        changed = client.patch(
            f'{API}/price-lists/{free["id"]}',
            headers=headers,
            json={'name': 'Free', 'rule_percent': '-100.01', 'version': 1},
        )
        assert changed.status_code == 422, changed.text

    def test_a_changed_name_and_percent_keep_the_lists_customers(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
    ) -> None:
        """Passes with or without the screen's edit control: it pins what that control relies on."""
        made = _new_list(client, headers, 'Cafes', rule_percent='-8')
        _assign(client, headers, customer, made['id'])

        changed = client.patch(
            f'{API}/price-lists/{made["id"]}',
            headers=headers,
            json={'name': 'Coffee bars', 'rule_percent': '-10', 'version': 1},
        )
        assert changed.status_code == 200, changed.text
        assert changed.json()['name'] == 'Coffee bars'
        assert Decimal(changed.json()['rule_percent']) == -10
        assert changed.json()['customer_ids'] == [str(customer.id)]


class TestAnOrderSaysWhetherAMailReachesItsCustomer:
    @pytest.mark.parametrize('can_send', [True, False])
    def test_it_takes_a_server_to_send_through(
        self,
        monkeypatch: pytest.MonkeyPatch,
        client: TestClient,
        headers: dict[str, str],
        async_engine_fixture: AsyncEngine,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
        can_send: bool,
    ) -> None:
        async def _can_send(db: object, organization_id: UUID) -> bool:
            return can_send

        monkeypatch.setattr(core_api.email, 'can_send_async', _can_send)
        order_id = _submit(async_engine_fixture, sales_org, customer, syrup)

        assert read(client, headers, str(order_id))['mails_customer'] is can_send
