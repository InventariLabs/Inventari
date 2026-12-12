"""Every step of a booking is announced once, naming the booking it belongs to.

A subscriber to ``rentals.*`` learns of a booking when it is made, cancelled,
extended, handed out, returned and when it falls late, from the event alone.
An event is emitted in the transaction of its write: a refused write announces
nothing, and the equipment events keep firing for each unit.
"""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta
from typing import Any, cast

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.orm import Session

from app.core.public_api import core_api
from app.modules.rentals.events import announce_overdue_async
from app.modules.rentals.tests.conftest import (
    END,
    START,
    booking_payload,
    make_overdue,
)

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

RENTALS = '/api/v1/rentals'
NAMES = (
    'rentals.booking_created',
    'rentals.booking_cancelled',
    'rentals.booking_extended',
    'rentals.picked_up',
    'rentals.returned',
    'rentals.overdue',
    'equipment.checkout',
    'equipment.checkin',
)


@pytest.fixture
def heard() -> dict[str, list[Any]]:
    """What each event delivered, by its name."""
    received: dict[str, list[Any]] = {name: [] for name in NAMES}
    for name in NAMES:
        core_api.events.subscribe(name, received[name].append)
    return received


def _create(client: TestClient, auth: dict[str, str], **kwargs):
    return client.post(
        f'{RENTALS}/bookings', headers=auth, json=booking_payload(**kwargs)
    )


def _post(client: TestClient, auth: dict[str, str], booking_id: str, step: str, body):
    return client.post(
        f'{RENTALS}/bookings/{booking_id}/{step}', headers=auth, json=body
    )


def test_a_new_booking_is_announced_with_its_window_borrower_and_lines(
    client: TestClient,
    rental_auth: dict[str, str],
    rental_user,
    projectors,
    borrower,
    heard: dict[str, list[Any]],
) -> None:
    response = _create(
        client, rental_auth, item_id=projectors[0].id, partner_id=borrower.id
    )
    assert response.status_code == 201, response.text

    [event] = heard['rentals.booking_created']
    assert event.booking_id == response.json()['id']
    assert event.status == 'RESERVED'
    assert event.starts_at == START.isoformat()
    assert event.ends_at == END.isoformat()
    assert event.borrower_partner_id == str(borrower.id)
    assert event.borrower_name == borrower.name
    assert event.lines == [
        {
            'item_id': str(projectors[0].id),
            'model': None,
            'quantity': 1,
            'kit_id': None,
        }
    ]
    assert event.user_id == str(rental_user.id)
    # The borrower's address stays out of the payload.
    assert 'szkola@example.com' not in event.model_dump_json()


def test_a_refused_booking_announces_nothing(
    client: TestClient,
    rental_auth: dict[str, str],
    projectors,
    heard: dict[str, list[Any]],
) -> None:
    assert _create(client, rental_auth, item_id=projectors[0].id).status_code == 201
    heard['rentals.booking_created'].clear()

    refused = _create(client, rental_auth, item_id=projectors[0].id)

    assert refused.status_code == 409, refused.text
    assert heard['rentals.booking_created'] == []


def test_a_cancelled_booking_is_announced_and_a_refusal_is_not(
    client: TestClient,
    rental_auth: dict[str, str],
    projectors,
    heard: dict[str, list[Any]],
) -> None:
    booking = _create(client, rental_auth, item_id=projectors[0].id).json()

    assert _post(client, rental_auth, booking['id'], 'cancel', {}).status_code == 200
    [event] = heard['rentals.booking_cancelled']
    assert event.booking_id == booking['id']
    assert event.status == 'CANCELLED'

    # Cancelling it again is refused and says nothing.
    assert _post(client, rental_auth, booking['id'], 'cancel', {}).status_code >= 400
    assert len(heard['rentals.booking_cancelled']) == 1


def test_an_extension_names_the_old_and_the_new_end(
    client: TestClient,
    rental_auth: dict[str, str],
    projectors,
    heard: dict[str, list[Any]],
) -> None:
    booking = _create(client, rental_auth, item_id=projectors[0].id).json()
    later = END + timedelta(days=2)

    response = _post(
        client, rental_auth, booking['id'], 'extend', {'ends_at': later.isoformat()}
    )
    assert response.status_code == 200, response.text

    [event] = heard['rentals.booking_extended']
    assert event.booking_id == booking['id']
    assert event.previous_ends_at == END.isoformat()
    assert event.ends_at == later.isoformat()

    # An end that is not later is refused and says nothing.
    refused = _post(
        client, rental_auth, booking['id'], 'extend', {'ends_at': END.isoformat()}
    )
    assert refused.status_code >= 400
    assert len(heard['rentals.booking_extended']) == 1


def test_a_hand_out_and_a_return_name_the_booking_and_its_units(
    client: TestClient,
    rental_auth: dict[str, str],
    projectors,
    heard: dict[str, list[Any]],
) -> None:
    units = [projectors[0], projectors[1]]
    booking = _create(client, rental_auth, model='Projektor 4K', quantity=2).json()

    picked = _post(
        client,
        rental_auth,
        booking['id'],
        'pickup',
        {'item_ids': [str(u.id) for u in units]},
    )
    assert picked.status_code == 200, picked.text

    [handed] = heard['rentals.picked_up']
    assert handed.booking_id == booking['id']
    assert handed.status == 'PICKED_UP'
    assert {unit['item_id'] for unit in handed.units} == {str(u.id) for u in units}
    assert len(heard['equipment.checkout']) == 2

    stored = picked.json()['lines'][0]['units']
    returned = _post(
        client,
        rental_auth,
        booking['id'],
        'return',
        {
            'units': [
                {'unit_id': stored[0]['id'], 'condition': 'GOOD'},
                {'unit_id': stored[1]['id'], 'condition': 'DAMAGED'},
            ]
        },
    )
    assert returned.status_code == 200, returned.text

    [back] = heard['rentals.returned']
    assert back.booking_id == booking['id']
    assert back.status == 'RETURNED'
    conditions = {unit['item_id']: unit['condition'] for unit in back.units}
    assert conditions == {
        stored[0]['item_id']: 'GOOD',
        stored[1]['item_id']: 'DAMAGED',
    }
    assert len(heard['equipment.checkin']) == 2


def test_a_partial_return_names_only_the_units_that_came_back(
    client: TestClient,
    rental_auth: dict[str, str],
    projectors,
    heard: dict[str, list[Any]],
) -> None:
    booking = _create(client, rental_auth, model='Projektor 4K', quantity=2).json()
    picked = _post(
        client,
        rental_auth,
        booking['id'],
        'pickup',
        {'item_ids': [str(projectors[0].id), str(projectors[1].id)]},
    ).json()
    first = picked['lines'][0]['units'][0]

    response = _post(
        client,
        rental_auth,
        booking['id'],
        'return',
        {'units': [{'unit_id': first['id'], 'condition': 'GOOD'}]},
    )
    assert response.status_code == 200, response.text

    [back] = heard['rentals.returned']
    assert back.status == 'PICKED_UP'
    assert [unit['item_id'] for unit in back.units] == [first['item_id']]


def test_a_refused_hand_out_announces_nothing(
    client: TestClient,
    rental_auth: dict[str, str],
    projectors,
    heard: dict[str, list[Any]],
) -> None:
    booking = _create(client, rental_auth, model='Projektor 4K', quantity=2).json()

    refused = _post(
        client,
        rental_auth,
        booking['id'],
        'pickup',
        {'item_ids': [str(projectors[0].id)]},
    )

    assert refused.status_code == 409, refused.text
    assert heard['rentals.picked_up'] == []
    assert heard['equipment.checkout'] == []


def _announce_late(engine, org_id, now: datetime) -> int:
    """Run the overdue pass on a session of its own, as the scheduler does."""

    async def run() -> int:
        factory = async_sessionmaker(
            engine, class_=AsyncSession, expire_on_commit=False
        )
        async with factory() as db:
            count = await announce_overdue_async(db, org_id, now)
            await db.commit()
            await core_api.events.flush_pending_async(db)
            return count

    return asyncio.run(run())


def test_a_late_booking_is_announced_once(
    client: TestClient,
    rental_auth: dict[str, str],
    rental_org,
    projectors,
    heard: dict[str, list[Any]],
    db_session: Session,
    async_engine_fixture,
) -> None:
    now = datetime.now(UTC)
    booking = _create(
        client,
        rental_auth,
        item_id=projectors[0].id,
        starts_at=now - timedelta(days=1),
        ends_at=now + timedelta(hours=1),
    ).json()
    _post(
        client,
        rental_auth,
        booking['id'],
        'pickup',
        {'item_ids': [str(projectors[0].id)]},
    )
    on_time = _announce_late(async_engine_fixture, rental_org.id, now)
    assert on_time == 0
    assert heard['rentals.overdue'] == []

    make_overdue(db_session, booking['id'], now - timedelta(minutes=30))

    assert _announce_late(async_engine_fixture, rental_org.id, now) == 1
    [event] = heard['rentals.overdue']
    assert event.booking_id == booking['id']
    assert event.status == 'PICKED_UP'
    assert event.ends_at == (now - timedelta(minutes=30)).isoformat()

    # The pass runs every few minutes; the booking is announced late once.
    assert (
        _announce_late(async_engine_fixture, rental_org.id, now + timedelta(hours=3))
        == 0
    )
    assert len(heard['rentals.overdue']) == 1


def test_the_module_declares_its_events_when_it_starts(monkeypatch) -> None:
    from app.core.contracts.events import _registry as registry
    from app.core.module_identity import module_scope
    from app.modules.rentals.module import _start_reminder_worker

    monkeypatch.setattr(core_api.scheduler, 'register_task', lambda *a, **k: None)
    names = [name for name in NAMES if name.startswith('rentals.')]
    # The entries may not exist when this test runs alone: the module has then
    # never started in this process, and there is nothing to remove.
    for name in names:
        monkeypatch.delitem(registry._EVENT_SOURCE_MODULES, name, raising=False)
        monkeypatch.delitem(registry._EVENT_DESCRIPTION_KEYS, name, raising=False)

    with module_scope('rentals'):
        _start_reminder_worker(cast(Any, None))

    for name in names:
        assert core_api.events.event_source_module(name) == 'rentals'
        assert core_api.events.event_description(name)
