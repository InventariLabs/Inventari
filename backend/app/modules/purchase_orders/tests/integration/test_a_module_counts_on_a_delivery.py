"""A module that promises goods not yet delivered reads the orders and hears them change.

The open lines are read by product and expected day; a receipt that leaves the
order still waiting is announced, as a cancellation is.
"""

from __future__ import annotations

from collections.abc import Callable, Iterator
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncEngine

from app.core.events import event_bus
from app.core.public_api import core_api
from app.models.organization import Organization
from app.modules.purchase_orders.purchase_orders_api import purchase_orders_api
from app.modules.sales.tests.integration._sources import confirmed_purchase, receive
from tests._db_hygiene import release_subscriptions, subscriptions
from tests.integration._shelf import run_in_async_session

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


@pytest.fixture
def heard() -> Iterator[list[tuple[str, Any]]]:
    received: list[tuple[str, Any]] = []

    def listen(name: str) -> Callable[[Any], None]:
        def hear(payload: Any) -> None:
            received.append((name, payload))

        return hear

    before = subscriptions(event_bus)
    for name in ('purchase_order.cancelled', 'purchase_order.received_short'):
        core_api.events.subscribe(name, listen(name))
    added = subscriptions(event_bus) - before
    yield received
    release_subscriptions(event_bus, added)


def _open(engine: AsyncEngine, org: Organization, template_id: Any) -> list[Any]:
    async def _read(session: Any) -> Any:
        return await purchase_orders_api.open_supply_async(
            session, org.id, [template_id]
        )

    found: list[Any] = run_in_async_session(engine, _read)
    return found


def test_a_short_receipt_is_announced_and_the_rest_is_still_expected(
    client: TestClient,
    po_auth_headers: dict[str, str],
    po_org: Organization,
    po_partner: Any,
    po_template: Any,
    po_location: Any,
    async_engine_fixture: AsyncEngine,
    heard: list[tuple[str, Any]],
) -> None:
    day = date.today() + timedelta(days=4)
    order_id, line_id = confirmed_purchase(
        client, po_auth_headers, po_partner, po_template, '10', day.isoformat()
    )

    receive(
        client,
        po_auth_headers,
        po_partner,
        po_template,
        po_location,
        line_id,
        '10',
        '4',
    )

    # The test setup subscribes the orders to documents twice, so the same
    # announcement may arrive twice; a listener reads the order again either way.
    assert {(name, payload.po_id) for name, payload in heard} == {
        ('purchase_order.received_short', order_id)
    }
    [line] = _open(async_engine_fixture, po_org, po_template.id)
    assert (str(line.source_id), line.day, line.arrived, line.expected) == (
        line_id,
        day,
        Decimal('4'),
        Decimal('6'),
    )
    assert line.location_id == po_location.id


def test_a_cancelled_order_is_announced_and_expects_nothing(
    client: TestClient,
    po_auth_headers: dict[str, str],
    po_org: Organization,
    po_partner: Any,
    po_template: Any,
    async_engine_fixture: AsyncEngine,
    heard: list[tuple[str, Any]],
) -> None:
    order_id, _ = confirmed_purchase(
        client, po_auth_headers, po_partner, po_template, '10', None
    )

    cancelled = client.post(
        f'/api/v1/purchase-orders/{order_id}/cancel', headers=po_auth_headers
    )

    assert cancelled.status_code == 200, cancelled.text
    assert [name for name, _ in heard] == ['purchase_order.cancelled']
    assert _open(async_engine_fixture, po_org, po_template.id) == []


def test_a_closed_short_order_is_announced_and_expects_nothing(
    client: TestClient,
    po_auth_headers: dict[str, str],
    po_org: Organization,
    po_partner: Any,
    po_template: Any,
    po_location: Any,
    async_engine_fixture: AsyncEngine,
    heard: list[tuple[str, Any]],
) -> None:
    day = date.today() + timedelta(days=4)
    order_id, line_id = confirmed_purchase(
        client, po_auth_headers, po_partner, po_template, '10', day.isoformat()
    )
    receive(
        client,
        po_auth_headers,
        po_partner,
        po_template,
        po_location,
        line_id,
        '10',
        '4',
    )
    heard.clear()

    closed = client.post(
        f'/api/v1/purchase-orders/{order_id}/close', headers=po_auth_headers
    )

    assert closed.status_code == 200, closed.text
    assert [name for name, _ in heard] == ['purchase_order.cancelled']
    assert _open(async_engine_fixture, po_org, po_template.id) == []
