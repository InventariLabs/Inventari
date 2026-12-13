"""A module that promises goods not yet made reads production and hears it change.

The output of the open runs is read by product and day, and a run that is moved,
resized, cancelled or finished short is announced after its change is stored.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable, Iterator
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session

from app.core.events import event_bus
from app.core.public_api import core_api
from app.models.organization import Organization
from app.models.storage_location import StorageLocation
from app.modules.maker.maker_api import maker_api
from tests._db_hygiene import release_subscriptions, subscriptions
from tests.integration._shelf import run_in_async_session

from .test_a_run_is_started_filled_in_portions_and_finished import _Winery

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


@pytest.fixture
def winery(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_input_loc: StorageLocation,
    mk_output_loc: StorageLocation,
    db_session: Session,
) -> _Winery:
    return _Winery(
        db_session, mk_org, client, mk_auth_headers, mk_input_loc, mk_output_loc
    )


@pytest.fixture
def heard() -> Iterator[list[tuple[str, Any]]]:
    received: list[tuple[str, Any]] = []

    def listen(name: str) -> Callable[[Any], None]:
        def hear(payload: Any) -> None:
            received.append((name, payload))

        return hear

    before = subscriptions(event_bus)
    for name in (
        'maker.batch_moved',
        'maker.batch_cancelled',
        'maker.batch_finished',
    ):
        core_api.events.subscribe(name, listen(name))
    added = subscriptions(event_bus) - before
    yield received
    release_subscriptions(event_bus, added)


def _day(days: int) -> str:
    return (date.today() + timedelta(days=days)).isoformat()


def _plan(winery: _Winery, order_id: str, body: dict[str, object]) -> None:
    changed = winery.client.patch(
        f'/api/v1/maker/production/orders/{order_id}',
        headers=winery.headers,
        json=body,
    )
    assert changed.status_code == 200, changed.text


def test_planned_output_is_read_by_product_and_day(
    winery: _Winery, mk_org: Organization, async_engine_fixture: AsyncEngine
) -> None:
    later = winery.draft('5')
    sooner = winery.draft('3')
    undated = winery.draft('2')
    _plan(winery, later, {'production_date': _day(9)})
    _plan(winery, sooner, {'production_date': _day(2)})
    winery.db.commit()

    async def _read(session: Any) -> Any:
        return await maker_api.planned_output_by_day_async(
            session, mk_org.id, [winery.wine.id]
        )

    runs = run_in_async_session(async_engine_fixture, _read)

    assert [(str(r.source_id), r.day, r.expected) for r in runs] == [
        (sooner, date.fromisoformat(_day(2)), Decimal('3')),
        (later, date.fromisoformat(_day(9)), Decimal('5')),
        (undated, None, Decimal('2')),
    ]
    assert {r.product_template_id for r in runs} == {uuid.UUID(str(winery.wine.id))}


def test_a_moved_resized_and_cancelled_run_is_announced(
    winery: _Winery, heard: list[tuple[str, Any]]
) -> None:
    order_id = winery.draft('4')

    _plan(winery, order_id, {'production_date': _day(6)})
    _plan(winery, order_id, {'planned_qty': '3'})
    # A note moves nothing a promise stands on.
    _plan(winery, order_id, {'notes': 'the small vat'})
    assert winery.post(order_id, 'cancel').status_code == 200

    assert [name for name, _ in heard] == [
        'maker.batch_moved',
        'maker.batch_moved',
        'maker.batch_cancelled',
    ]
    assert heard[0][1].production_date == _day(6)
    assert Decimal(heard[1][1].planned_qty) == Decimal('3')
    assert {payload.batch_id for _, payload in heard} == {order_id}


def test_a_run_finished_short_states_what_it_made(
    winery: _Winery,
    mk_org: Organization,
    async_engine_fixture: AsyncEngine,
    heard: list[tuple[str, Any]],
) -> None:
    order_id = winery.draft('4')

    assert winery.post(order_id, 'complete', {'actual_qty': '1'}).status_code == 200
    winery.db.commit()

    async def _read(session: Any) -> Any:
        return await maker_api.batch_outputs_async(
            session, mk_org.id, [uuid.UUID(order_id)]
        )

    [run] = run_in_async_session(async_engine_fixture, _read)
    assert [name for name, _ in heard] == ['maker.batch_finished']
    assert (run.state, run.planned, run.arrived, run.expected) == (
        'done',
        Decimal('4'),
        Decimal('1'),
        Decimal('0'),
    )
