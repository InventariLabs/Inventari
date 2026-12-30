"""Start reads a bounded number of open orders, and a shipped one is not open work."""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.modules.sales import _queries

from ._scene import API, order_of, ship, stock_line

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


class TestShippedOrdersLeaveRoomForNewOnes:
    def test_a_shipped_order_takes_none_of_the_places(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        trading: dict[str, Any],
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        monkeypatch.setattr(_queries, 'OPEN_ORDERS_READ', 1)
        yesterday = (date.today() - timedelta(days=1)).isoformat()
        shipped = order_of(
            client,
            headers,
            customer,
            [stock_line(syrup, '1')],
            promised_date=yesterday,
        )
        ship(client, headers, shipped)
        waiting = order_of(client, headers, customer, [stock_line(syrup, '1')])

        start = client.get(f'{API}/start', headers=headers).json()

        assert [row['order_id'] for row in start['todo']] == [waiting['id']]
        assert start['counts']['ready_to_ship'] == 1
