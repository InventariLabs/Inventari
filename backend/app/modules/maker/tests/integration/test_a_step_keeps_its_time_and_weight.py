"""A ticked step keeps its day, the time of that day, and what was weighed.

The time and the weight are optional. A request that leaves one out keeps what
the step holds, one that sends it as null clears it, and clearing the tick
clears them both.
"""

from __future__ import annotations

from collections.abc import Callable
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from httpx2 import Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.audit_log import AuditLog
from app.modules.maker.models import ProductionOrder
from tests.integration.test_organization_data_export import (
    _make_copy,
    _rows,
    run_job,
)

from .test_a_run_is_started_filled_in_portions_and_finished import (
    API,
    _Winery,
    mk_org,
    winery,
)

__all__ = ['mk_org', 'run_job', 'winery']

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

DAY = '2026-01-05'
WEIGHED = {'done_on': DAY, 'done_time': '18:20', 'weight_g': '1250.5'}


def _started(winery: _Winery) -> str:
    order_id = winery.draft()
    assert winery.post(order_id, 'start').status_code == 200
    return order_id


def _tick(winery: _Winery, order_id: str, body: dict[str, Any]) -> Response:
    return winery.client.put(
        f'{API}/orders/{order_id}/steps/0', headers=winery.headers, json=body
    )


def _kept(step: dict[str, Any]) -> tuple[str | None, str | None, Decimal | None]:
    weight = step['weight_g']
    return (
        step['done_on'],
        step['done_time'],
        None if weight is None else Decimal(str(weight)),
    )


def _first_step(winery: _Winery, order_id: str, path: str = '') -> dict[str, Any]:
    read = winery.client.get(f'{API}/orders/{order_id}{path}', headers=winery.headers)
    assert read.status_code == 200, read.text
    return dict(read.json()['steps'][0])


def test_a_step_keeps_its_time_and_weight_wherever_the_run_is_read(
    winery: _Winery,
) -> None:
    order_id = _started(winery)

    ticked = _tick(winery, order_id, WEIGHED)

    assert ticked.status_code == 200, ticked.text
    expected = (DAY, '18:20', Decimal('1250.5'))
    assert _kept(ticked.json()['steps'][0]) == expected
    assert _kept(_first_step(winery, order_id)) == expected
    assert _kept(ticked.json()['steps'][1]) == (None, None, None)
    assert winery.post(order_id, 'finish').status_code == 200
    assert _kept(_first_step(winery, order_id, '/record')) == expected


@pytest.mark.parametrize(
    ('again', 'kept'),
    [
        # A client that knows only the day leaves the rest as it was.
        ({'done_on': DAY}, (DAY, '18:20', Decimal('1250.5'))),
        ({'done_on': DAY, 'weight_g': None}, (DAY, '18:20', None)),
        ({'done_on': DAY, 'done_time': None}, (DAY, None, Decimal('1250.5'))),
        ({'done_on': None}, (None, None, None)),
        ({'done_on': None, 'done_time': '09:00', 'weight_g': '5'}, (None, None, None)),
    ],
)
def test_ticking_again_changes_only_what_the_request_names(
    winery: _Winery,
    again: dict[str, Any],
    kept: tuple[str | None, str | None, Decimal | None],
) -> None:
    order_id = _started(winery)
    assert _tick(winery, order_id, WEIGHED).status_code == 200

    assert _tick(winery, order_id, again).status_code == 200

    assert _kept(_first_step(winery, order_id)) == kept


@pytest.mark.parametrize(
    'wrong',
    [
        {'weight_g': '0'},
        {'weight_g': '-3'},
        {'done_time': '24:00'},
        {'done_time': '7:5'},
        {'done_time': '18:20:00'},
    ],
)
def test_a_weight_of_nothing_and_a_time_no_clock_shows_are_refused(
    winery: _Winery, wrong: dict[str, str]
) -> None:
    order_id = _started(winery)

    refused = _tick(winery, order_id, {'done_on': DAY, **wrong})

    assert refused.status_code == 422, refused.text
    assert _kept(_first_step(winery, order_id)) == (None, None, None)


def test_a_step_ticked_with_a_day_alone_reads_without_the_rest(
    winery: _Winery, db_session: Session
) -> None:
    order_id = _started(winery)
    order = db_session.get_one(ProductionOrder, UUID(order_id))
    order.steps = [{'text': 'Rack', 'minutes': None, 'done_on': DAY}]
    db_session.commit()

    assert _kept(_first_step(winery, order_id)) == (DAY, None, None)
    assert winery.post(order_id, 'finish').status_code == 200
    assert _kept(_first_step(winery, order_id, '/record')) == (DAY, None, None)


def test_the_journal_names_the_step_its_time_and_its_weight(
    winery: _Winery, db_session: Session
) -> None:
    order_id = _started(winery)

    assert _tick(winery, order_id, WEIGHED).status_code == 200

    entries = db_session.scalars(
        select(AuditLog).where(AuditLog.target_id == UUID(order_id))
    ).all()
    (entry,) = [each for each in entries if 'step' in (each.snapshot or {})]
    assert entry.snapshot is not None
    assert entry.snapshot['step'] == 'Rack'
    assert entry.snapshot['done_time'] == '18:20'
    assert Decimal(entry.snapshot['weight_g']) == Decimal('1250.5')


def test_the_organizations_data_copy_carries_a_steps_time_and_weight(
    winery: _Winery, client: TestClient, run_job: Callable[[], None]
) -> None:
    order_id = _started(winery)
    assert _tick(winery, order_id, WEIGHED).status_code == 200

    archive = _make_copy(client, winery.headers, run_job)

    (order,) = _rows(archive, 'maker_production_orders')
    assert _kept(order['steps'][0]) == (DAY, '18:20', Decimal('1250.5'))
