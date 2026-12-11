"""A module hears a run start, take a portion and finish.

A trade add-on keeps a log on the batch; it learns that the batch moved from
the three events production emits (``maker.batch_started``,
``maker.portion_added``, ``maker.batch_finished``), with what went in, what
came out and the loss, and never posts stock itself.
"""

from __future__ import annotations

from collections.abc import Callable
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.public_api import core_api
from app.models.organization import Organization
from app.models.storage_location import StorageLocation

from .test_a_run_is_started_filled_in_portions_and_finished import _Winery

pytestmark = pytest.mark.integration

EVENTS = ('maker.batch_started', 'maker.portion_added', 'maker.batch_finished')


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
def heard() -> list[tuple[str, Any]]:
    """What a listening module receives, in order, as (event name, payload)."""
    received: list[tuple[str, Any]] = []

    def listen(name: str) -> Callable[[Any], None]:
        def hear(payload: Any) -> None:
            received.append((name, payload))

        return hear

    for name in EVENTS:
        core_api.events.subscribe(name, listen(name))
    return received


def test_a_run_started_in_portions_and_finished_is_heard_three_times(
    winery: _Winery, heard: list[tuple[str, Any]]
) -> None:
    order_id = winery.draft('4')

    assert winery.post(order_id, 'start').status_code == 200
    assert winery.post(order_id, 'portions', {'qty': '1'}).status_code == 201
    assert winery.post(order_id, 'finish', {'actual_qty': '3'}).status_code == 200

    assert [name for name, _ in heard] == [
        'maker.batch_started',
        'maker.portion_added',
        'maker.batch_finished',
    ]
    started, portion, finished = (payload for _, payload in heard)
    assert started.batch_id == order_id
    assert Decimal(started.planned_qty) == Decimal('4')
    assert [
        (line['template_id'], Decimal(line['qty'])) for line in started.went_in
    ] == [(str(winery.grapes.id), Decimal('4'))]
    assert portion.batch_id == order_id
    assert Decimal(portion.qty) == Decimal('1')
    assert finished.batch_id == order_id
    assert Decimal(finished.came_out) == Decimal('3')
    assert Decimal(finished.went_in[0]['qty']) == Decimal('4')


def test_a_run_completed_in_one_step_is_heard_finishing_with_its_loss(
    winery: _Winery, heard: list[tuple[str, Any]]
) -> None:
    order_id = winery.draft('4')

    done = winery.post(order_id, 'complete', {'actual_qty': '3'})

    assert done.status_code == 200, done.text
    assert [name for name, _ in heard] == ['maker.batch_finished']
    finished = heard[0][1]
    assert Decimal(finished.came_out) == Decimal('3')
    assert Decimal(finished.planned_qty) == Decimal('4')
    # The grape is counted in pieces and the wine weighs nothing in the card,
    # so the run has no weights: the event says so rather than inventing one.
    assert finished.loss is None


def test_a_refused_run_announces_nothing(
    winery: _Winery, heard: list[tuple[str, Any]]
) -> None:
    order_id = winery.draft('4')

    refused = winery.post(order_id, 'finish', {})

    assert refused.status_code >= 400
    assert heard == []
