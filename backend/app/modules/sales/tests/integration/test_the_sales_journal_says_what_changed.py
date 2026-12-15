"""The sales journal names the record, the act and both sides of what moved."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.models.item import Item
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation

from ._scene import API, order_of, stock_line

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


def _entries(client: TestClient, headers: dict[str, str], **params: Any) -> list[dict]:
    response = client.get(
        '/api/v1/audit-log', headers=headers, params={'limit': 100, **params}
    )
    assert response.status_code == 200, response.text
    items: list[dict] = response.json()['items']
    return items


class TestAnOrderWalksThroughItsActs:
    def test_each_act_is_named_and_the_latest_state_is_readable(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order = order_of(client, headers, customer, [stock_line(syrup, '1')])
        paid = client.post(
            f'{API}/orders/{order["id"]}/payments',
            headers=headers,
            json={'amount': '1.00', 'method': 'transfer'},
        )
        assert paid.status_code == 201, paid.text
        confirmed = client.post(
            f'{API}/orders/{order["id"]}/confirm', headers=headers, json={}
        )
        assert confirmed.status_code == 200, confirmed.text
        closed = client.post(
            f'{API}/orders/{order["id"]}/close', headers=headers, json={}
        )
        assert closed.status_code == 200, closed.text

        entries = _entries(
            client, headers, target_type='sales_order', target_id=order['id']
        )
        by_act = {entry['snapshot']['act']: entry for entry in entries}
        assert {'create', 'confirm', 'payment', 'close'} <= set(by_act)
        assert by_act['close']['snapshot']['status'] == 'CLOSED'
        assert by_act['create']['snapshot']['number'] == order['number']


class TestCustomerTermsCarryBothSides:
    def test_an_edit_shows_the_old_and_the_new_value(
        self, client: TestClient, headers: dict[str, str], customer: Partner
    ) -> None:
        first = client.put(
            f'{API}/partners/{customer.id}/terms',
            headers=headers,
            json={'payment_terms_days': 14, 'delivery_address': 'Back door'},
        )
        assert first.status_code == 200, first.text
        changed = client.put(
            f'{API}/partners/{customer.id}/terms',
            headers=headers,
            json={
                'payment_terms_days': 30,
                'version': first.json()['version'],
            },
        )
        assert changed.status_code == 200, changed.text

        entries = _entries(
            client, headers, target_type='sales_terms', target_id=str(customer.id)
        )
        entry = next(
            e
            for e in entries
            if (e['snapshot'].get('after') or {}).get('payment_terms_days') == 30
        )
        snapshot = entry['snapshot']
        assert snapshot['name'] == customer.name
        assert snapshot['before']['payment_terms_days'] == 14
        assert snapshot['after']['payment_terms_days'] == 30
        # The fields that did not move are not repeated as changes.
        assert 'delivery_address' not in snapshot['before']
        assert 'delivery_address' not in snapshot['after']


class TestAPriceRowNamesItsProduct:
    def test_the_product_and_the_minimum_quantity_are_written_down(
        self,
        client: TestClient,
        headers: dict[str, str],
        syrup: ProductTemplate,
    ) -> None:
        made = client.post(
            f'{API}/price-lists', headers=headers, json={'name': 'Cafés'}
        )
        assert made.status_code == 201, made.text
        price_list = made.json()
        row = client.post(
            f'{API}/price-lists/{price_list["id"]}/rows',
            headers=headers,
            json={
                'product_template_id': str(syrup.id),
                'min_quantity': '12',
                'price': '9.00',
            },
        )
        assert row.status_code == 201, row.text

        entries = _entries(
            client, headers, target_type='sales_price_list', target_id=price_list['id']
        )
        entry = next(e for e in entries if e['snapshot'].get('act') == 'add_row')
        snapshot = entry['snapshot']
        assert snapshot['name'] == 'Cafés'
        assert snapshot['product_template_id'] == str(syrup.id)
        assert snapshot['product_template_name'] == syrup.name
        assert snapshot['min_quantity'] == '12.000'

        removed = client.delete(
            f'{API}/price-lists/{price_list["id"]}/rows/{row.json()["id"]}',
            headers=headers,
        )
        assert removed.status_code == 204, removed.text
        entries = _entries(
            client, headers, target_type='sales_price_list', target_id=price_list['id']
        )
        removed_entry = next(
            e for e in entries if e['snapshot'].get('act') == 'remove_row'
        )
        assert removed_entry['snapshot']['product_template_name'] == syrup.name
        assert removed_entry['snapshot']['min_quantity'] == '12.000'


class TestTheDispatchSettingNamesItsPlace:
    def test_the_location_is_written_with_its_name_on_both_sides(
        self,
        client: TestClient,
        headers: dict[str, str],
        shelf: StorageLocation,
    ) -> None:
        saved = client.put(
            f'{API}/settings',
            headers=headers,
            json={'dispatch_location_id': str(shelf.id)},
        )
        assert saved.status_code == 200, saved.text

        entries = _entries(client, headers, target_type='sales_settings')
        assert entries
        snapshot = entries[0]['snapshot']
        assert snapshot == {
            'dispatch_location_id': str(shelf.id),
            'dispatch_location_name': shelf.name,
        }
