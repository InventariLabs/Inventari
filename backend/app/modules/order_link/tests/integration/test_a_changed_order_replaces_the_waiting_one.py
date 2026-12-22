"""A waiting order sent again with changes: one order waits afterwards, never two."""

from __future__ import annotations

from datetime import timedelta
from typing import Any
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.models.notification import Notification
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.user import User
from app.modules.order_link.tests.conftest import API, issue
from app.modules.sales.models import SalesOrder

from ._page import code_of, earliest, read, send, sent

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

SALES = '/api/v1/sales'


def _statuses(h: ModuleTestHelper, org: Organization) -> dict[str, str]:
    h.db.expire_all()
    orders = h.db.query(SalesOrder).filter(SalesOrder.organization_id == org.id)
    return {order.number: order.status for order in orders}


def test_the_replaced_order_is_withdrawn_and_the_new_one_keeps_day_and_note(
    client: TestClient,
    h: ModuleTestHelper,
    sales_org: Organization,
    syrup: ProductTemplate,
    token: str,
) -> None:
    day = (earliest(client, token) + timedelta(days=4)).isoformat()
    first = send(client, token, (syrup, '1'), wanted_date=day, note='No raisins')
    first_id = first.json()['order_id']

    changed = send(
        client,
        token,
        (syrup, '3'),
        wanted_date=day,
        note='No raisins',
        replaces=first_id,
    )

    assert changed.status_code == 201, changed.text
    assert _statuses(h, sales_org) == {
        first.json()['number']: 'CANCELLED',
        changed.json()['number']: 'AWAITING',
    }
    content = read(client, token)['content']
    shown = {order['number']: order for order in content['orders']}
    newest = shown[changed.json()['number']]
    assert shown[first.json()['number']]['state'] == 'withdrawn'
    assert content['waiting'] == 1
    assert (newest['wanted_date'], newest['note']) == (day, 'No raisins')
    assert [(line['product_id'], line['quantity']) for line in newest['lines']] == [
        (str(syrup.id), '3.000')
    ]


def test_the_same_key_sent_again_answers_with_the_order_it_wrote(
    client: TestClient,
    h: ModuleTestHelper,
    sales_org: Organization,
    syrup: ProductTemplate,
    token: str,
) -> None:
    first_id = sent(client, token, (syrup, '1'))['order_id']
    key = uuid4().hex

    once = send(client, token, (syrup, '2'), key=key, replaces=first_id)
    again = send(client, token, (syrup, '2'), key=key, replaces=first_id)

    assert (again.status_code, again.json()) == (201, once.json())
    assert len(_statuses(h, sales_org)) == 2


def test_an_order_the_seller_confirmed_is_not_replaced_and_nothing_is_written(
    client: TestClient,
    headers: dict[str, str],
    h: ModuleTestHelper,
    sales_org: Organization,
    syrup: ProductTemplate,
    token: str,
) -> None:
    first = sent(client, token, (syrup, '1'))
    confirmed = client.post(
        f'{SALES}/orders/{first["order_id"]}/confirm', headers=headers, json={}
    )
    assert confirmed.status_code == 200, confirmed.text

    refused = send(client, token, (syrup, '3'), replaces=first['order_id'])

    assert code_of(refused) == 'ORDER_LINK_ORDER_CONFIRMED'
    assert _statuses(h, sales_org) == {first['number']: 'CONFIRMED'}


def test_another_customers_order_is_not_replaced(
    client: TestClient,
    headers: dict[str, str],
    h: ModuleTestHelper,
    sales_org: Organization,
    sales_user: User,
    syrup: ProductTemplate,
    token: str,
) -> None:
    other: Partner = h.create_partner(
        sales_org,
        sales_user,
        name='Other Café',
        type='CUSTOMER',
        email='other@example.com',
    )
    theirs = sent(client, issue(client, headers, other), (syrup, '1'))

    refused = send(client, token, (syrup, '1'), replaces=theirs['order_id'])

    assert refused.status_code == 404, refused.text
    assert _statuses(h, sales_org) == {theirs['number']: 'AWAITING'}


def test_the_seller_is_told_which_order_the_new_one_replaces(
    client: TestClient,
    headers: dict[str, str],
    h: ModuleTestHelper,
    sales_user: User,
    syrup: ProductTemplate,
    token: str,
    outbox: list[dict[str, Any]],
) -> None:
    saved = client.put(
        f'{API}/settings',
        headers=headers,
        json={'seller_email': 'orders@example.com'},
    )
    assert saved.status_code == 200, saved.text
    first = sent(client, token, (syrup, '1'))
    outbox.clear()

    changed = send(client, token, (syrup, '2'), replaces=first['order_id'])
    assert changed.status_code == 201, changed.text
    second = changed.json()

    mail = next(m for m in outbox if m['to_email'] == 'orders@example.com')
    assert (
        f'It replaces order {first["number"]}, which the customer withdrew.'
        in mail['html_content']
    )
    notice = (
        h.db.query(Notification)
        .filter(
            Notification.user_id == sales_user.id,
            Notification.link == f'/sales/orders/{second["order_id"]}',
        )
        .one()
    )
    assert f'{second["number"]} replaces {first["number"]}' in notice.content
