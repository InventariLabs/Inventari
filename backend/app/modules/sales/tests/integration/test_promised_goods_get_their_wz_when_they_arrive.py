"""When a promised run or delivery comes in, the promised quantity gets its WZ by itself.

The urgent order is served first, then the earlier promised date, then the
earlier order; goods another order's WZ holds are never taken.
"""

from __future__ import annotations

from datetime import timedelta
from typing import Any

import pytest
import time_machine
from fastapi.testclient import TestClient

from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation

from ._scene import order_of, read, stock_line
from ._sources import (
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
    run: str,
    quantity: str,
    **extra: Any,
) -> dict[str, Any]:
    promise = {'source_type': 'run', 'source_id': run, 'quantity': quantity}
    return order_of(
        client,
        headers,
        customer,
        [stock_line(product, quantity, promise=promise)],
        **extra,
    )


def _held(client: TestClient, headers: dict[str, str], order: dict[str, Any]) -> str:
    return str(read(client, headers, order['id'])['lines'][0]['quantity_reserved'])


class TestPromisedGoodsGetTheirWz:
    def test_a_finished_run_reserves_what_was_promised(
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
        order = _waiting(client, headers, customer, syrup, run, '30')

        finish_run(client, headers, run, '40')

        after = read(client, headers, order['id'])
        assert after['lines'][0]['quantity_reserved'] == '30.000'
        assert after['lines'][0]['promises'] == []
        assert [d['state'] for d in after['documents']] == ['reserved']

    def test_urgent_then_promised_date_then_order_date_decide_who_is_served(
        self,
        client: TestClient,
        headers: dict[str, str],
        making: None,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        in_days: InDays,
        frozen_clock: time_machine.Traveller,
    ) -> None:
        run = planned_run(client, headers, syrup, shelf, '40', in_days(3))
        first = _waiting(
            client, headers, customer, syrup, run, '10', promised_date=in_days(9)
        )
        # A later order date, which only a clock moved on can give.
        frozen_clock.shift(timedelta(minutes=1))
        second = _waiting(
            client, headers, customer, syrup, run, '10', promised_date=in_days(9)
        )
        sooner = _waiting(
            client, headers, customer, syrup, run, '10', promised_date=in_days(5)
        )
        urgent = _waiting(
            client,
            headers,
            customer,
            syrup,
            run,
            '10',
            promised_date=in_days(20),
            urgent=True,
        )

        # The run makes only enough for the urgent order, the sooner one and
        # half of the older of the two left.
        finish_run(client, headers, run, '25')

        assert [
            _held(client, headers, order) for order in (urgent, sooner, first, second)
        ] == ['10.000', '10.000', '5.000', '0.000']

    def test_goods_another_order_holds_are_not_taken(
        self,
        client: TestClient,
        headers: dict[str, str],
        making: None,
        customer: Partner,
        syrup: ProductTemplate,
        shelf: StorageLocation,
        stocked: object,
        in_days: InDays,
    ) -> None:
        run = planned_run(client, headers, syrup, shelf, '40', in_days(3))
        holder = order_of(client, headers, customer, [stock_line(syrup, '100')])
        urgent = _waiting(client, headers, customer, syrup, run, '40', urgent=True)

        finish_run(client, headers, run, '15')

        assert _held(client, headers, holder) == '100.000'
        assert _held(client, headers, urgent) == '15.000'

    def test_a_delivery_reserves_what_was_promised_from_it(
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
        promise = {'source_type': 'purchase', 'source_id': line_id, 'quantity': '20'}
        order = order_of(
            client, headers, customer, [stock_line(syrup, '20', promise=promise)]
        )

        receive(client, headers, supplier, syrup, shelf, line_id, '25', '25')

        after = read(client, headers, order['id'])
        assert after['lines'][0]['quantity_reserved'] == '20.000'
        assert after['lines'][0]['promises'] == []
