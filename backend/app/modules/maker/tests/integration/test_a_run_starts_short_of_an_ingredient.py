"""A run may be started with less of an ingredient than it takes.

With ``allow_shortfall`` the start takes what the records hold and keeps the
rest as the line's ``shortfall_qty``, valued at the ingredient's estimate, as a
run recorded after the fact does. Only what was really taken ever goes back.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any

import pytest
import time_machine
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.uom import Uom
from app.models.user import User
from app.modules.maker.models import BoMLine, MakerModuleSettings
from app.modules.stock_takes.models import StockTake, StockTakeStatus
from tests.integration._shelf import post_on_shelf

from .test_a_run_is_started_filled_in_portions_and_finished import (
    API,
    _Winery,
    winery,
)

__all__ = ['winery']

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

#: Ten grapes at 3.00 are on the shelf; the run takes fourteen.
SHORT: dict[str, object] = {'allow_shortfall': True}


@pytest.fixture
def mk_org(h: ModuleTestHelper) -> Organization:
    return h.create_org(
        'Winery',
        [
            'core',
            'items',
            'locations',
            'categories',
            'stats',
            'warehouse',
            'maker',
            'stock_takes',
        ],
    )


def _start_short(winery: _Winery, qty: str = '14') -> tuple[str, dict[str, Any]]:
    order_id = winery.draft(qty)
    started = winery.post(order_id, 'start', SHORT)
    assert started.status_code == 200, started.text
    return order_id, started.json()


def _short_of(run: dict[str, Any]) -> Decimal | None:
    (line,) = run['lines']
    value = line['shortfall_qty']
    return None if value is None else Decimal(str(value))


def _money(value: object) -> Decimal:
    return Decimal(str(value))


def _counts(winery: _Winery) -> list[dict[str, Any]]:
    todo = winery.client.get(
        '/api/v1/warehouse/todo',
        headers=winery.headers,
        params={'date_to': date.today().isoformat(), 'limit': 50},
    )
    assert todo.status_code == 200, todo.text
    return [
        item
        for item in todo.json()['work_items']['items']
        if item['key'].startswith('production_shortfall:')
    ]


def test_a_start_that_does_not_ask_for_it_is_still_refused(winery: _Winery) -> None:
    order_id = winery.draft('14')

    refused = winery.post(order_id, 'start')

    assert refused.status_code == 422, refused.text
    assert refused.json()['detail']['code'] == 'insufficient_stock'
    assert winery.on_shelf(winery.grapes) == Decimal('10')


def test_a_short_start_takes_what_the_records_hold_and_says_what_was_short(
    winery: _Winery,
) -> None:
    order_id, run = _start_short(winery)

    assert run['status'] == 'IN_PROGRESS'
    assert _money(run['lines'][0]['consumed_qty']) == Decimal('14')
    assert _short_of(run) == Decimal('4')
    # The four the records lacked are valued at the grapes' estimate.
    assert _money(run['material_cost']) == Decimal('42.00')
    assert winery.on_shelf(winery.grapes) == Decimal('0')
    read = winery.client.get(f'{API}/orders/{order_id}', headers=winery.headers)
    assert _short_of(read.json()) == Decimal('4')


def test_a_short_start_still_refuses_an_ingredient_it_cannot_measure(
    winery: _Winery, db_session: Session
) -> None:
    pieces = db_session.scalars(select(Uom).where(Uom.symbol == 'pcs')).one()
    winery.grapes.uom_id = pieces.id
    db_session.scalars(select(BoMLine)).one().unit = 'kg'
    db_session.commit()
    order_id = winery.draft('4')

    refused = winery.post(order_id, 'start', SHORT)

    assert refused.status_code == 422, refused.text
    assert refused.json()['detail']['code'] == 'insufficient_stock'
    assert winery.on_shelf(winery.grapes) == Decimal('10')


def test_a_short_run_finishes_at_what_it_took_and_what_it_lacked(
    winery: _Winery,
) -> None:
    order_id, _ = _start_short(winery)

    finished = winery.post(order_id, 'finish')

    assert finished.status_code == 200, finished.text
    run = finished.json()
    assert run['status'] == 'COMPLETED'
    assert _short_of(run) == Decimal('4')
    assert _money(run['total_cost']) == Decimal('42.00')
    assert _money(run['unit_cost']) == Decimal('3')
    assert winery.on_shelf(winery.wine) == Decimal('14')
    assert winery.on_shelf(winery.grapes) == Decimal('0')
    record = winery.client.get(
        f'{API}/orders/{order_id}/record', headers=winery.headers
    ).json()
    (ingredient,) = record['ingredients']
    assert _money(ingredient['consumed_qty']) == Decimal('14')
    assert _money(ingredient['shortfall_qty']) == Decimal('4')
    assert _money(ingredient['cost']) == Decimal('42.00')
    assert sum(_money(batch['quantity']) for batch in ingredient['batches']) == 10


@pytest.mark.parametrize(
    ('used', 'short', 'back', 'cost'),
    [
        # Less than the records gave: the rest of that goes back, nothing was short.
        ('7', None, '3', '21.00'),
        # Between what was taken and what the run takes: only the shortfall shrinks.
        ('12', '2', '0', '36.00'),
    ],
)
def test_what_a_short_run_did_not_use_comes_off_the_shortfall_first(
    winery: _Winery, used: str, short: str | None, back: str, cost: str
) -> None:
    order_id, _ = _start_short(winery)

    finished = winery.post(
        order_id,
        'finish',
        {
            'used': [{'template_id': str(winery.grapes.id), 'qty': used}],
            'confirm_difference': True,
        },
    )

    assert finished.status_code == 200, finished.text
    run = finished.json()
    assert _money(run['lines'][0]['consumed_qty']) == Decimal(used)
    assert _short_of(run) == (None if short is None else Decimal(short))
    assert winery.on_shelf(winery.grapes) == Decimal(back)
    assert _money(run['total_cost']) == Decimal(cost)


def test_what_a_short_run_used_beyond_its_plan_is_drawn_from_the_records(
    winery: _Winery,
) -> None:
    order_id, _ = _start_short(winery)
    used = {
        'used': [{'template_id': str(winery.grapes.id), 'qty': '16'}],
        'confirm_difference': True,
    }

    refused = winery.post(order_id, 'finish', used)
    post_on_shelf(
        winery.client,
        winery.headers,
        winery.grapes,
        winery.shelf.id,
        5,
        purchase_price='3.00',
    )
    finished = winery.post(order_id, 'finish', used)

    assert refused.status_code == 422, refused.text
    assert finished.status_code == 200, finished.text
    run = finished.json()
    assert _short_of(run) == Decimal('4')
    assert winery.on_shelf(winery.grapes) == Decimal('3')
    assert _money(run['total_cost']) == Decimal('48.00')


def test_a_short_run_fills_portions_and_closes_at_its_whole_cost(
    winery: _Winery,
) -> None:
    order_id, _ = _start_short(winery)

    portion = winery.post(order_id, 'portions', {'qty': '7'})
    finished = winery.post(order_id, 'finish', {'actual_qty': '14'})

    assert portion.status_code == 201, portion.text
    assert _money(portion.json()['portions'][0]['unit_cost']) == Decimal('3')
    assert finished.status_code == 200, finished.text
    assert _money(finished.json()['total_cost']) == Decimal('42.00')
    assert winery.on_shelf(winery.wine) == Decimal('14')
    assert winery.stock_value() == 42.0


def test_cancelling_a_short_run_puts_back_only_what_was_taken(winery: _Winery) -> None:
    order_id, _ = _start_short(winery)

    cancelled = winery.post(order_id, 'cancel')

    assert cancelled.status_code == 200, cancelled.text
    assert winery.on_shelf(winery.grapes) == Decimal('10')
    assert winery.stock_value() == 30.0
    assert _counts(winery) == []


def test_undoing_a_finished_short_run_returns_only_what_was_taken(
    winery: _Winery,
) -> None:
    order_id, _ = _start_short(winery)
    assert winery.post(order_id, 'finish').status_code == 200

    reversed_run = winery.post(order_id, 'reverse')

    assert reversed_run.status_code == 200, reversed_run.text
    assert winery.on_shelf(winery.grapes) == Decimal('10')
    assert winery.on_shelf(winery.wine) == Decimal('0')
    assert winery.stock_value() == 30.0
    assert _counts(winery) == []


@pytest.fixture
def two_prices(
    winery: _Winery,
    db_session: Session,
    mk_org: Organization,
    frozen_clock: time_machine.Traveller,
) -> None:
    """The run draws only on the cellar, and the books give up the oldest layer:
    a unit taken costs 3.00, a unit short is estimated at the average, 4.50."""
    # The dearer layer is the later one; on a held clock the two would tie.
    frozen_clock.shift(timedelta(seconds=1))
    post_on_shelf(
        winery.client,
        winery.headers,
        winery.grapes,
        winery.cellar.id,
        10,
        purchase_price='6.00',
    )
    db_session.merge(
        MakerModuleSettings(
            organization_id=mk_org.id, availability_check_scope='PER_LOCATION'
        )
    )
    db_session.commit()


@pytest.mark.usefixtures('two_prices')
def test_what_goes_back_is_worth_what_was_taken_not_what_was_missing(
    winery: _Winery,
) -> None:
    before = winery.stock_value()
    order_id, run = _start_short(winery)
    assert _short_of(run) == Decimal('4')

    cancelled = winery.post(order_id, 'cancel')

    assert cancelled.status_code == 200, cancelled.text
    assert winery.on_shelf(winery.grapes) == Decimal('20')
    assert winery.stock_value() == before


@pytest.mark.usefixtures('two_prices')
def test_what_was_not_used_goes_back_at_what_it_cost_when_taken(
    winery: _Winery,
) -> None:
    before = winery.stock_value()
    order_id, _ = _start_short(winery)

    finished = winery.post(
        order_id,
        'finish',
        {
            'used': [{'template_id': str(winery.grapes.id), 'qty': '7'}],
            'confirm_difference': True,
        },
    )

    assert finished.status_code == 200, finished.text
    assert _money(finished.json()['total_cost']) == Decimal('21.00')
    assert winery.stock_value() == before


@pytest.mark.usefixtures('two_prices')
def test_undoing_a_short_run_recorded_after_the_fact_leaves_the_stock_value(
    winery: _Winery,
) -> None:
    before = winery.stock_value()
    made = winery.client.post(
        f'{API}/orders/made',
        headers=winery.headers,
        json={
            'output_template_id': str(winery.wine.id),
            'planned_qty': '14',
            'output_location_id': str(winery.cellar.id),
        },
    )
    assert made.status_code == 201, made.text
    assert _short_of(made.json()) == Decimal('4')

    undone = winery.post(made.json()['id'], 'reverse')

    assert undone.status_code == 200, undone.text
    assert winery.on_shelf(winery.grapes) == Decimal('20')
    assert winery.stock_value() == before


def test_a_short_start_asks_for_a_count_that_outlasts_the_finish(
    winery: _Winery,
) -> None:
    order_id, run = _start_short(winery)

    (started,) = _counts(winery)
    assert winery.post(order_id, 'finish').status_code == 200
    (finished,) = _counts(winery)

    assert started['kind'] == 'count'
    assert started['subject'] == 'Grapes'
    assert started['number'] == run['number']
    assert finished['key'] == started['key']
    assert finished['due_date'] == started['due_date'] == run['started_on']


def test_a_place_counted_while_the_short_run_is_under_way_stays_counted(
    winery: _Winery,
    mk_org: Organization,
    mk_user: User,
    db_session: Session,
    frozen_clock: time_machine.Traveller,
) -> None:
    order_id, _ = _start_short(winery)
    frozen_clock.shift(timedelta(seconds=1))
    db_session.add(
        StockTake(
            organization_id=mk_org.id,
            user_id=mk_user.id,
            storage_location_id=winery.shelf.id,
            name='Shelf count',
            status=StockTakeStatus.COMPLETED,
            completed_at=datetime.now(UTC),
        )
    )
    db_session.commit()

    assert _counts(winery) == []
    frozen_clock.shift(timedelta(seconds=1))
    assert winery.post(order_id, 'finish').status_code == 200
    assert _counts(winery) == []
