"""A first save is a plain insert that answers 409 when it lost the race; a later one names its version."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate

from ._scene import API, order_of, stock_line

pytestmark = pytest.mark.integration


class TestAFirstSaveInsertsAndAStaleSaveIsAConflict:
    def test_a_second_first_save_of_a_customers_terms_is_a_conflict(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
    ) -> None:
        url = f'{API}/partners/{customer.id}/terms'
        first = client.put(url, headers=headers, json={'payment_terms_days': 14})
        assert first.status_code == 200, first.text
        again = client.put(url, headers=headers, json={'payment_terms_days': 30})
        assert again.status_code == 409, again.text
        assert again.json()['detail']['code'] == 'SALES_TERMS_EXIST'
        named = client.put(
            url,
            headers=headers,
            json={'payment_terms_days': 30, 'version': first.json()['version']},
        )
        assert named.status_code == 200, named.text
        assert named.json()['payment_terms_days'] == 30
        assert named.json()['version'] == first.json()['version'] + 1

    def test_a_base_price_saved_on_a_stale_version_is_a_conflict(
        self,
        client: TestClient,
        headers: dict[str, str],
        syrup: ProductTemplate,
        trading: dict[str, Any],
    ) -> None:
        url = f'{API}/prices/base/{syrup.id}'
        again = client.put(url, headers=headers, json={'price': '12'})
        assert again.status_code == 409, again.text
        assert again.json()['detail']['code'] == 'SALES_PRICE_EXISTS'
        ok = client.put(url, headers=headers, json={'price': '12', 'version': 1})
        assert ok.status_code == 200, ok.text
        stale = client.put(url, headers=headers, json={'price': '13', 'version': 1})
        assert stale.status_code == 409, stale.text

    @pytest.mark.parametrize('scope', ['base', 'customer'])
    def test_a_price_removed_on_a_stale_version_is_a_conflict(
        self,
        client: TestClient,
        headers: dict[str, str],
        syrup: ProductTemplate,
        customer: Partner,
        trading: dict[str, Any],
        scope: str,
    ) -> None:
        url = f'{API}/prices/base/{syrup.id}'
        if scope == 'customer':
            url = f'{API}/prices/customers/{customer.id}/{syrup.id}'
            first = client.put(url, headers=headers, json={'price': '9'})
            assert first.status_code == 200, first.text
        newer = client.put(url, headers=headers, json={'price': '12', 'version': 1})
        assert newer.status_code == 200, newer.text
        stale = client.delete(url, headers=headers, params={'version': 1})
        assert stale.status_code == 409, stale.text
        assert stale.json()['detail']['code'] == 'SALES_PRICE_EXISTS'
        # Still there: a save with the newer version finds it.
        kept = client.put(
            url,
            headers=headers,
            json={'price': '12', 'version': newer.json()['version']},
        )
        assert kept.status_code == 200, kept.text
        gone = client.delete(
            url, headers=headers, params={'version': kept.json()['version']}
        )
        assert gone.status_code == 204, gone.text
        # Nothing left to remove is no conflict, whichever version is named.
        again = client.delete(url, headers=headers, params={'version': 1})
        assert again.status_code == 204, again.text

    def test_a_price_list_saved_on_a_stale_version_is_a_conflict(
        self,
        client: TestClient,
        headers: dict[str, str],
    ) -> None:
        created = client.post(
            f'{API}/price-lists', headers=headers, json={'name': 'Cafés'}
        ).json()
        clash = client.post(
            f'{API}/price-lists', headers=headers, json={'name': 'Cafés'}
        )
        assert clash.status_code == 409, clash.text
        saved = client.patch(
            f'{API}/price-lists/{created["id"]}',
            headers=headers,
            json={'name': 'Cafés 2026', 'version': created['version']},
        )
        assert saved.status_code == 200, saved.text
        stale = client.patch(
            f'{API}/price-lists/{created["id"]}',
            headers=headers,
            json={'name': 'Cafés again', 'version': created['version']},
        )
        assert stale.status_code == 409, stale.text
        assert stale.json()['detail']['code'] == 'SALES_PRICE_LIST_STALE'

    def test_a_list_sent_to_one_customer_survives_a_partial_save_of_the_terms(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
    ) -> None:
        price_list = client.post(
            f'{API}/price-lists', headers=headers, json={'name': 'Cafés'}
        ).json()
        url = f'{API}/partners/{customer.id}/terms'
        first = client.put(
            url,
            headers=headers,
            json={'price_list_id': price_list['id'], 'payment_terms_days': 14},
        ).json()
        client.put(
            url,
            headers=headers,
            json={'delivery_address': 'Back door', 'version': first['version']},
        )
        terms = client.get(url, headers=headers).json()
        assert terms['price_list_id'] == price_list['id']
        assert terms['payment_terms_days'] == 14
        assert terms['delivery_address'] == 'Back door'


class TestTheNeighboursAreOff:
    def test_the_whole_flow_runs_where_approvals_maker_and_purchase_orders_are_off(
        self,
        client: TestClient,
        headers: dict[str, str],
        sales_org: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        assert not {'approvals', 'maker', 'purchase_orders'} & set(
            sales_org.enabled_modules
        )
        order = order_of(client, headers, customer, [stock_line(syrup, '3')])
        assert [d['state'] for d in order['documents']] == ['reserved']
        assert client.get(f'{API}/start', headers=headers).status_code == 200
