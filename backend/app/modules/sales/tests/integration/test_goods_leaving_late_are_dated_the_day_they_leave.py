"""Goods handed over after the promised day are filed under the day they left."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.modules.warehouse.tests.integration._documents import complete_document

from ._scene import API, DOCUMENTS, order_of, stock_line
from .test_a_goods_issue_sent_back_and_confirmed_again_is_read_back import (
    _approve,
    _rejected_order,
)

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

PERIODS = '/api/v1/warehouse/periods'


def _today() -> date:
    return datetime.now(UTC).date()


def _last_year() -> date:
    return date(_today().year - 1, 1, 2)


def _reserved(
    client: TestClient,
    headers: dict[str, str],
    customer: Partner,
    product: ProductTemplate,
    promised: date | None,
) -> tuple[dict[str, Any], str]:
    """A confirmed order holding its goods, and the address of its WZ."""
    order = order_of(
        client,
        headers,
        customer,
        [stock_line(product, '2')],
        promised_date=promised.isoformat() if promised else None,
    )
    [reserved] = order['documents']
    return order, f'{DOCUMENTS}/{reserved["document_id"]}'


def _hand_over(
    client: TestClient, headers: dict[str, str], order: dict[str, Any]
) -> None:
    done = client.post(
        f'{API}/orders/{order["id"]}/handover',
        headers=headers,
        json={'version': order['version']},
    )
    assert done.status_code == 200, done.text


@pytest.mark.parametrize('from_the_warehouse', [False, True])
class TestGoodsLeavingLateAreDatedTheDayTheyLeave:
    def test_a_late_hand_over_is_filed_today(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
        from_the_warehouse: bool,
    ) -> None:
        today = _today()
        promised = _last_year()
        order, url = _reserved(client, headers, customer, syrup, promised)
        held = client.get(url, headers=headers).json()
        assert held['scheduled_date'] == promised.isoformat()
        assert held['number'].startswith(f'OUT/{promised.year}/')

        if from_the_warehouse:
            complete_document(client, headers, held['id'])
        else:
            _hand_over(client, headers, order)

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

    def test_a_closed_month_of_the_promised_day_does_not_stop_it(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
        from_the_warehouse: bool,
    ) -> None:
        promised = _last_year()
        order, url = _reserved(client, headers, customer, syrup, promised)
        closed = client.post(
            f'{PERIODS}/{promised.year}/{promised.month}/close', headers=headers
        )
        assert closed.status_code == 200, closed.text

        if from_the_warehouse:
            complete_document(client, headers, url.rsplit('/', 1)[1])
        else:
            _hand_over(client, headers, order)

        document = client.get(url, headers=headers).json()
        assert document['status'] == 'COMPLETED'
        assert document['scheduled_date'] == _today().isoformat()


class TestTheDayOfAGoodsIssue:
    def test_an_order_with_no_promised_day_is_filed_the_day_it_leaves(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        order, url = _reserved(client, headers, customer, syrup, None)

        _hand_over(client, headers, order)

        document = client.get(url, headers=headers).json()
        assert document['scheduled_date'] == _today().isoformat()

    def test_a_day_a_person_gave_the_document_stays(
        self,
        client: TestClient,
        headers: dict[str, str],
        goods_issue_approvals: Organization,
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        trading: dict[str, Any],
    ) -> None:
        """A past day somebody typed may be the day the goods left."""
        _, document_id = _rejected_order(client, headers, customer, syrup)
        url = f'{DOCUMENTS}/{document_id}'
        typed = (_today() - timedelta(days=1)).isoformat()
        changed = client.put(url, headers=headers, json={'scheduled_date': typed})
        assert changed.status_code == 200, changed.text
        _approve(client, headers, document_id)

        done = complete_document(client, headers, document_id)

        assert done['scheduled_date'] == typed
