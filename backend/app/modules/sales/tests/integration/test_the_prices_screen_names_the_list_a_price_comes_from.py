"""The Prices screen names the price list a product's price comes from."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate

from ._scene import API

pytestmark = pytest.mark.integration


def _rows(
    client: TestClient, headers: dict[str, str], **params: str
) -> dict[str, dict[str, Any]]:
    response = client.get(f'{API}/prices', headers=headers, params=params)
    assert response.status_code == 200, response.text
    return {row['name']: row for row in response.json()['items']}


class TestThePricesScreenNamesTheListAPriceComesFrom:
    def test_both_list_and_customer_scope_name_the_list_a_price_comes_from(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        trading: dict[str, Any],
    ) -> None:
        tea = h.create_template(sales_org, name='Green tea', sku='TEA-1')
        h.db.commit()
        base = client.put(
            f'{API}/prices/base/{tea.id}', headers=headers, json={'price': '20.00'}
        )
        assert base.status_code == 200, base.text
        made = client.post(
            f'{API}/price-lists',
            headers=headers,
            json={'name': 'Kawiarnie', 'rule_percent': '-10'},
        )
        assert made.status_code == 201, made.text
        list_id = made.json()['id']
        row = client.post(
            f'{API}/price-lists/{list_id}/rows',
            headers=headers,
            json={
                'product_template_id': str(syrup.id),
                'price': '9.00',
                'min_quantity': '1',
            },
        )
        assert row.status_code == 201, row.text
        terms = client.put(
            f'{API}/partners/{customer.id}/terms',
            headers=headers,
            json={'price_list_id': list_id},
        )
        assert terms.status_code == 200, terms.text

        listed = _rows(client, headers, scope='list', scope_id=list_id)
        assert (
            listed['Raspberry syrup']['source'],
            listed['Raspberry syrup']['source_name'],
        ) == ('list_row', 'Kawiarnie')
        assert (
            listed['Green tea']['source'],
            listed['Green tea']['source_name'],
        ) == ('list_rule', 'Kawiarnie')

        theirs = _rows(client, headers, scope='customer', scope_id=str(customer.id))
        assert (
            theirs['Raspberry syrup']['source'],
            theirs['Raspberry syrup']['source_name'],
        ) == ('list_row', 'Kawiarnie')
        assert (
            theirs['Green tea']['source'],
            theirs['Green tea']['source_name'],
        ) == ('list_rule', 'Kawiarnie')

        based = _rows(client, headers, scope='base')
        assert (
            based['Raspberry syrup']['source'],
            based['Raspberry syrup']['source_name'],
        ) == (
            'base',
            None,
        )
