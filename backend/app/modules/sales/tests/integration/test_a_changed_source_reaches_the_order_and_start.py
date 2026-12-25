"""A run or delivery that is moved, cancelled or short is read again by the orders it fed.

The order shows what changed on the line, and Start lists the order with the change.
"""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation

from ._scene import API, order_of, read, stock_line
from ._sources import (
    PURCHASES,
    RUNS,
    InDays,
    confirmed_purchase,
    finish_run,
    planned_run,
    receive,
)

pytestmark = pytest.mark.integration


def _waiting(
    client: TestClient,
    headers: dict[str, str],
    customer: Partner,
    product: ProductTemplate,
    source_type: str,
    source_id: str,
    quantity: str,
    **extra: Any,
) -> dict[str, Any]:
    promise = {
        'source_type': source_type,
        'source_id': source_id,
        'quantity': quantity,
    }
    return order_of(
        client,
        headers,
        customer,
        [stock_line(product, quantity, promise=promise)],
        **extra,
    )


def _promise(
    client: TestClient, headers: dict[str, str], order: dict[str, Any]
) -> dict[str, Any]:
    [promise] = read(client, headers, order['id'])['lines'][0]['promises']
    found: dict[str, Any] = promise
    return found


def _on_start(
    client: TestClient, headers: dict[str, str], order: dict[str, Any]
) -> dict[str, Any]:
    start = client.get(f'{API}/start', headers=headers)
    assert start.status_code == 200, start.text
    [item] = [t for t in start.json()['todo'] if t['order_id'] == order['id']]
    found: dict[str, Any] = item
    return found


class TestAChangedSourceIsShown:
    def test_a_moved_run_gives_the_order_its_new_day(
        self,
        client: TestClient,
        headers: dict[str, str],
        making: None,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        in_days: InDays,
    ) -> None:
        run = planned_run(client, headers, syrup, shelf, '40', in_days(3))
        order = _waiting(client, headers, customer, syrup, 'run', run, '30')

        moved = client.patch(
            f'{RUNS}/{run}', headers=headers, json={'production_date': in_days(8)}
        )

        assert moved.status_code == 200, moved.text
        promise = _promise(client, headers, order)
        assert (
            promise['change'],
            promise['previous_date'],
            promise['expected_date'],
        ) == ('moved', in_days(3), in_days(8))
        item = _on_start(client, headers, order)
        assert item['kind'] == 'changed'
        assert [p['change'] for p in item['promises']] == ['moved']

    def test_a_cancelled_run_brings_nothing(
        self,
        client: TestClient,
        headers: dict[str, str],
        making: None,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        in_days: InDays,
    ) -> None:
        run = planned_run(client, headers, syrup, shelf, '40', in_days(3))
        order = _waiting(client, headers, customer, syrup, 'run', run, '30')

        cancelled = client.post(f'{RUNS}/{run}/cancel', headers=headers, json={})

        assert cancelled.status_code == 200, cancelled.text
        promise = _promise(client, headers, order)
        assert (promise['status'], promise['change'], promise['missing']) == (
            'lost',
            'cancelled',
            '30.000',
        )
        assert _on_start(client, headers, order)['kind'] == 'changed'

    def test_a_late_order_with_a_change_is_still_listed_as_late(
        self,
        client: TestClient,
        headers: dict[str, str],
        making: None,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        in_days: InDays,
    ) -> None:
        run = planned_run(client, headers, syrup, shelf, '40', in_days(3))
        overdue = _waiting(
            client,
            headers,
            customer,
            syrup,
            'run',
            run,
            '10',
            promised_date=in_days(-1),
        )
        in_time = _waiting(client, headers, customer, syrup, 'run', run, '10')

        client.post(f'{RUNS}/{run}/cancel', headers=headers, json={})

        item = _on_start(client, headers, overdue)
        assert (item['kind'], item['late']) == ('changed', True)
        assert _on_start(client, headers, in_time)['late'] is False
        start = client.get(f'{API}/start', headers=headers).json()
        assert start['counts']['late'] == 1

    def test_a_run_planned_smaller_keeps_the_first_promises_whole(
        self,
        client: TestClient,
        headers: dict[str, str],
        making: None,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        in_days: InDays,
    ) -> None:
        run = planned_run(client, headers, syrup, shelf, '40', in_days(3))
        later = _waiting(client, headers, customer, syrup, 'run', run, '20')
        urgent = _waiting(
            client, headers, customer, syrup, 'run', run, '20', urgent=True
        )

        smaller = client.patch(
            f'{RUNS}/{run}', headers=headers, json={'planned_qty': '25'}
        )

        assert smaller.status_code == 200, smaller.text
        kept = _promise(client, headers, urgent)
        cut = _promise(client, headers, later)
        assert (kept['quantity'], kept['change']) == ('20.000', None)
        assert (cut['quantity'], cut['change'], cut['missing']) == (
            '5.000',
            'short',
            '15.000',
        )

    def test_a_run_that_made_less_loses_the_rest(
        self,
        client: TestClient,
        headers: dict[str, str],
        making: None,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        in_days: InDays,
    ) -> None:
        run = planned_run(client, headers, syrup, shelf, '40', in_days(3))
        order = _waiting(client, headers, customer, syrup, 'run', run, '30')

        finish_run(client, headers, run, '18')

        promise = _promise(client, headers, order)
        assert (promise['status'], promise['change'], promise['missing']) == (
            'lost',
            'short',
            '12.000',
        )
        assert read(client, headers, order['id'])['lines'][0]['quantity_reserved'] == (
            '18.000'
        )

    def test_a_short_delivery_leaves_the_rest_awaited(
        self,
        client: TestClient,
        headers: dict[str, str],
        making: None,
        customer: Partner,
        supplier: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        in_days: InDays,
    ) -> None:
        _, line_id = confirmed_purchase(
            client, headers, supplier, syrup, '25', in_days(2)
        )
        order = _waiting(client, headers, customer, syrup, 'purchase', line_id, '20')

        receive(client, headers, supplier, syrup, shelf, line_id, '25', '8')

        promise = _promise(client, headers, order)
        assert (
            promise['status'],
            promise['change'],
            promise['missing'],
            promise['quantity'],
        ) == ('open', None, None, '12.000')
        assert read(client, headers, order['id'])['lines'][0]['quantity_reserved'] == (
            '8.000'
        )
        assert _on_start(client, headers, order)['kind'] == 'ready'

    def test_a_cancelled_purchase_order_brings_nothing(
        self,
        client: TestClient,
        headers: dict[str, str],
        making: None,
        customer: Partner,
        supplier: Partner,
        syrup: ProductTemplate,
        in_days: InDays,
    ) -> None:
        purchase, line_id = confirmed_purchase(
            client, headers, supplier, syrup, '25', in_days(2)
        )
        order = _waiting(client, headers, customer, syrup, 'purchase', line_id, '20')

        cancelled = client.post(f'{PURCHASES}/{purchase}/cancel', headers=headers)

        assert cancelled.status_code == 200, cancelled.text
        promise = _promise(client, headers, order)
        assert (promise['status'], promise['change']) == ('lost', 'cancelled')
