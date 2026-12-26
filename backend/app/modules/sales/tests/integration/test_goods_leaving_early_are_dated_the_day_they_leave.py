"""Goods handed over before the promised day are filed under the day they left."""

from __future__ import annotations

from datetime import UTC, date, datetime
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.models.item import Item
from app.models.partner import Partner
from app.models.product_template import ProductTemplate

from ._scene import API, DOCUMENTS, order_of, stock_line

pytestmark = pytest.mark.integration


class TestGoodsLeavingEarlyAreDatedTheDayTheyLeave:
    def test_a_hand_over_promised_for_next_year_is_filed_today(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
        frozen_clock: Any,
    ) -> None:
        today = datetime.now(UTC).date()
        promised = date(today.year + 1, 1, 2).isoformat()
        order = order_of(
            client,
            headers,
            customer,
            [stock_line(syrup, '2')],
            promised_date=promised,
        )
        [reserved] = order['documents']
        url = f'{DOCUMENTS}/{reserved["document_id"]}'
        held = client.get(url, headers=headers).json()
        assert held['scheduled_date'] == promised
        assert held['number'].startswith(f'OUT/{today.year + 1}/')

        done = client.post(
            f'{API}/orders/{order["id"]}/handover',
            headers=headers,
            json={'version': order['version']},
        )
        assert done.status_code == 200, done.text

        document = client.get(url, headers=headers).json()
        assert document['scheduled_date'] == today.isoformat()
        assert document['number'].startswith(f'OUT/{today.year}/')

        this_month = {
            'date_from': today.replace(day=1).isoformat(),
            'date_to': today.isoformat(),
        }
        listed = client.get(
            '/api/v1/warehouse/register/rows',
            headers=headers,
            params={**this_month, 'group_key': 'OUT'},
        )
        assert listed.status_code == 200, listed.text
        assert [row['number'] for row in listed.json()['items']] == [document['number']]
        report = client.get(f'{API}/report', headers=headers, params=this_month)
        assert report.status_code == 200, report.text
        assert report.json()['totals']['sales'] != '0.00'
