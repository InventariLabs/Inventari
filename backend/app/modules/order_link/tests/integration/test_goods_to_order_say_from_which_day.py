"""Goods that are not in stock carry the day a run or a purchase can cover them."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

import pytest
import time_machine
from fastapi.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.modules.order_link.tests.conftest import issue
from app.modules.sales.tests.integration._scene import API as SALES
from app.modules.sales.tests.integration._scene import order_of, stock_line
from app.modules.sales.tests.integration._sources import (
    InDays,
    confirmed_purchase,
    planned_run,
)

from ._page import read

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('making', 'outbox')]


def _product(client: TestClient, token: str) -> dict[str, Any]:
    [product] = read(client, token)['content']['products']
    assert product['in_stock'] is False
    return product


def _promise(source_type: str, source_id: str, quantity: str) -> dict[str, str]:
    return {'source_type': source_type, 'source_id': source_id, 'quantity': quantity}


def test_the_day_is_the_first_one_with_goods_nobody_was_promised(
    client: TestClient,
    headers: dict[str, str],
    customer: Partner,
    supplier: Partner,
    syrup: ProductTemplate,
    shelf: StorageLocation,
    in_days: InDays,
) -> None:
    token = issue(client, headers, customer)
    assert _product(client, token)['available_from'] is None

    planned_run(client, headers, syrup, shelf, '40', None)
    assert _product(client, token)['available_from'] is None

    confirmed_purchase(client, headers, supplier, syrup, '25', in_days(5))
    assert _product(client, token)['available_from'] == in_days(5)

    run = planned_run(client, headers, syrup, shelf, '40', in_days(3))
    assert _product(client, token)['available_from'] == in_days(3)

    order_of(
        client,
        headers,
        customer,
        [stock_line(syrup, '40', promise=_promise('run', run, '40'))],
    )
    assert _product(client, token)['available_from'] == in_days(5)


def test_a_smallest_quantity_waits_until_enough_has_come(
    client: TestClient,
    headers: dict[str, str],
    customer: Partner,
    syrup: ProductTemplate,
    shelf: StorageLocation,
    in_days: InDays,
) -> None:
    prices = client.post(
        f'{SALES}/price-lists', headers=headers, json={'name': 'Cafés'}
    ).json()
    row = client.post(
        f'{SALES}/price-lists/{prices["id"]}/rows',
        headers=headers,
        json={
            'product_template_id': str(syrup.id),
            'min_quantity': '12',
            'price': '9.00',
        },
    )
    assert row.status_code in (200, 201), row.text
    client.put(
        f'{SALES}/partners/{customer.id}/terms',
        headers=headers,
        json={'price_list_id': prices['id']},
    )
    unpriced = client.delete(f'{SALES}/prices/base/{syrup.id}', headers=headers)
    assert unpriced.status_code == 204, unpriced.text
    token = issue(client, headers, customer)
    planned_run(client, headers, syrup, shelf, '8', in_days(2))
    planned_run(client, headers, syrup, shelf, '8', in_days(4))

    product = _product(client, token)
    assert product['min_quantity'] == '12.000'
    assert product['available_from'] == in_days(4)


def test_a_day_gone_by_is_not_shown(
    client: TestClient,
    headers: dict[str, str],
    customer: Partner,
    syrup: ProductTemplate,
    shelf: StorageLocation,
    in_days: InDays,
) -> None:
    token = issue(client, headers, customer)
    planned_run(client, headers, syrup, shelf, '40', in_days(-1))

    assert _product(client, token)['available_from'] is None


def test_without_production_and_purchasing_goods_are_plainly_to_order(
    client: TestClient,
    headers: dict[str, str],
    h: ModuleTestHelper,
    sales_org: Organization,
    customer: Partner,
    syrup: ProductTemplate,
    shelf: StorageLocation,
    in_days: InDays,
) -> None:
    token = issue(client, headers, customer)
    planned_run(client, headers, syrup, shelf, '40', in_days(3))
    assert _product(client, token)['available_from'] == in_days(3)

    sales_org.enabled_modules = [
        module
        for module in sales_org.enabled_modules
        if module not in ('maker', 'purchase_orders')
    ]
    h.db.commit()

    assert _product(client, token)['available_from'] is None


def test_an_ordered_line_says_when_its_last_goods_are_due(
    client: TestClient,
    headers: dict[str, str],
    customer: Partner,
    supplier: Partner,
    syrup: ProductTemplate,
    shelf: StorageLocation,
    in_days: InDays,
    frozen_clock: time_machine.Traveller,
) -> None:
    token = issue(client, headers, customer)
    run = planned_run(client, headers, syrup, shelf, '40', in_days(3))
    _, bought = confirmed_purchase(client, headers, supplier, syrup, '25', in_days(5))
    order = order_of(client, headers, customer, [stock_line(syrup, '50')])
    [line] = read(client, token)['content']['orders'][0]['lines']
    assert line['expected_on'] is None

    for source, day in (
        (_promise('run', run, '40'), 3),
        (_promise('purchase', bought, '10'), 5),
    ):
        promised = client.post(
            f'{SALES}/orders/{order["id"]}/lines/{order["lines"][0]["id"]}/promises',
            headers=headers,
            json=source,
        )
        assert promised.status_code in (200, 201), promised.text
        [line] = read(client, token)['content']['orders'][0]['lines']
        assert line['expected_on'] == in_days(day)

    # The run is late, so nobody knows when the line will be whole.
    frozen_clock.shift(timedelta(days=4))
    [line] = read(client, token)['content']['orders'][0]['lines']
    assert line['expected_on'] is None
