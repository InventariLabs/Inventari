"""A rented unit comes back once, whichever screen takes it back.

The equipment register and the booking both know a handed-out unit. A return
on the register (a check-in, or retiring the asset) is the same event as a
return on the booking, so the booking records it with the same time and
condition and closes with its last unit.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models.item import Item
from app.modules.equipment.models import EquipmentAssignment
from app.modules.rentals.tests.conftest import booking_payload

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

RENTALS = '/api/v1/rentals'
EQUIPMENT = '/api/v1/equipment'


def _hand_out(
    client: TestClient, auth: dict[str, str], units: list[Item]
) -> dict[str, Any]:
    """Book *units* by model and hand them out; the booking as it then stands."""
    created = client.post(
        f'{RENTALS}/bookings',
        headers=auth,
        json=booking_payload(model='Projektor 4K', quantity=len(units)),
    )
    assert created.status_code == 201, created.text
    picked = client.post(
        f'{RENTALS}/bookings/{created.json()["id"]}/pickup',
        headers=auth,
        json={'item_ids': [str(unit.id) for unit in units]},
    )
    assert picked.status_code == 200, picked.text
    return picked.json()


def _unit(booking: dict[str, Any], item: Item) -> dict[str, Any]:
    return next(
        unit
        for line in booking['lines']
        for unit in line['units']
        if unit['item_id'] == str(item.id)
    )


def _booking(
    client: TestClient, auth: dict[str, str], booking_id: str
) -> dict[str, Any]:
    response = client.get(f'{RENTALS}/bookings/{booking_id}', headers=auth)
    assert response.status_code == 200, response.text
    return response.json()


def _check_in(
    client: TestClient, auth: dict[str, str], assignment_id: str, **body: Any
) -> dict[str, Any]:
    response = client.post(
        f'{EQUIPMENT}/assignments/{assignment_id}/checkin', headers=auth, json=body
    )
    assert response.status_code == 200, response.text
    return response.json()


def _return(
    client: TestClient,
    auth: dict[str, str],
    booking_id: str,
    unit_id: str,
    condition: str = 'GOOD',
) -> Any:
    return client.post(
        f'{RENTALS}/bookings/{booking_id}/return',
        headers=auth,
        json={'units': [{'unit_id': unit_id, 'condition': condition}]},
    )


def _close_on_the_register_only(
    db_session: Session, assignment_id: str, condition: str | None, at: datetime
) -> None:
    """Leave a booking as an earlier return on the register left it: the
    assignment closed, the booking none the wiser."""
    assignment = db_session.get(EquipmentAssignment, UUID(assignment_id))
    assert assignment is not None
    assignment.checked_in_at = at
    assignment.checkin_condition = condition
    db_session.commit()


class TestACheckInOnTheRegister:
    def test_closes_a_booking_of_one_unit(
        self,
        client: TestClient,
        rental_auth: dict[str, str],
        projectors: list[Item],
    ) -> None:
        booking = _hand_out(client, rental_auth, projectors[:1])
        unit = _unit(booking, projectors[0])

        assignment = _check_in(
            client,
            rental_auth,
            unit['assignment_id'],
            checkin_condition='DAMAGED',
            checkin_notes='Cracked lens',
        )

        closed = _booking(client, rental_auth, booking['id'])
        assert closed['status'] == 'RETURNED'
        assert closed['returned_at'] == assignment['checked_in_at']
        returned = _unit(closed, projectors[0])
        assert returned['is_out'] is False
        assert returned['returned_at'] == assignment['checked_in_at']
        assert returned['condition'] == 'DAMAGED'
        assert returned['note'] == 'Cracked lens'

    def test_frees_the_unit_for_the_rest_of_the_window(
        self,
        client: TestClient,
        rental_auth: dict[str, str],
        projectors: list[Item],
    ) -> None:
        booking = _hand_out(client, rental_auth, projectors[:1])
        _check_in(client, rental_auth, _unit(booking, projectors[0])['assignment_id'])

        again = client.post(
            f'{RENTALS}/bookings',
            headers=rental_auth,
            json=booking_payload(item_id=projectors[0].id),
        )
        assert again.status_code == 201, again.text

    def test_keeps_the_booking_out_until_its_last_unit_is_back(
        self,
        client: TestClient,
        rental_auth: dict[str, str],
        projectors: list[Item],
    ) -> None:
        booking = _hand_out(client, rental_auth, projectors[:2])

        _check_in(client, rental_auth, _unit(booking, projectors[0])['assignment_id'])

        partly = _booking(client, rental_auth, booking['id'])
        assert partly['status'] == 'PICKED_UP'
        assert (partly['returned_count'], partly['outstanding_count']) == (1, 1)
        assert [
            unit['item_id']
            for entry in partly['partial_returns']
            for unit in entry['units']
        ] == [str(projectors[0].id)]

        rest = _return(
            client, rental_auth, booking['id'], _unit(partly, projectors[1])['id']
        )
        assert rest.status_code == 200, rest.text
        assert rest.json()['status'] == 'RETURNED'

    def test_of_the_last_unit_closes_a_partly_returned_booking(
        self,
        client: TestClient,
        rental_auth: dict[str, str],
        projectors: list[Item],
    ) -> None:
        booking = _hand_out(client, rental_auth, projectors[:2])
        first = _return(
            client, rental_auth, booking['id'], _unit(booking, projectors[0])['id']
        )
        assert first.status_code == 200, first.text
        # A return in Rentals closes the assignment too, and is recorded once.
        assert len(first.json()['partial_returns']) == 1

        _check_in(client, rental_auth, _unit(booking, projectors[1])['assignment_id'])

        assert _booking(client, rental_auth, booking['id'])['status'] == 'RETURNED'

    def test_by_retiring_the_asset_closes_the_booking(
        self,
        client: TestClient,
        rental_auth: dict[str, str],
        projectors: list[Item],
    ) -> None:
        booking = _hand_out(client, rental_auth, projectors[:1])

        retired = client.patch(
            f'{EQUIPMENT}/assets/bulk',
            headers=rental_auth,
            json={
                'item_ids': [str(projectors[0].id)],
                'action': 'change_status',
                'data': {'status': 'RETIRED'},
            },
        )
        assert retired.status_code == 200, retired.text
        assert retired.json()['updated'] == 1

        closed = _booking(client, rental_auth, booking['id'])
        assert closed['status'] == 'RETURNED'
        assert _unit(closed, projectors[0])['is_out'] is False


class TestABookingTheRegisterAlreadyClosed:
    """The assignment is closed and the booking still counts the unit as out."""

    def test_is_finished_by_returning_it_in_rentals(
        self,
        client: TestClient,
        rental_auth: dict[str, str],
        projectors: list[Item],
        db_session: Session,
    ) -> None:
        booking = _hand_out(client, rental_auth, projectors[:1])
        unit = _unit(booking, projectors[0])
        at = datetime.fromisoformat(booking['handed_out_at'])
        _close_on_the_register_only(db_session, unit['assignment_id'], None, at)

        response = _return(client, rental_auth, booking['id'], unit['id'])

        assert response.status_code == 200, response.text
        closed = response.json()
        assert closed['status'] == 'RETURNED'
        assert datetime.fromisoformat(closed['returned_at']) == at
        returned = _unit(closed, projectors[0])
        assert datetime.fromisoformat(returned['returned_at']) == at
        assert returned['condition'] == 'GOOD'

    def test_keeps_the_damage_the_register_recorded(
        self,
        client: TestClient,
        rental_auth: dict[str, str],
        projectors: list[Item],
        db_session: Session,
    ) -> None:
        booking = _hand_out(client, rental_auth, projectors[:1])
        unit = _unit(booking, projectors[0])
        at = datetime.fromisoformat(booking['handed_out_at'])
        _close_on_the_register_only(db_session, unit['assignment_id'], 'DAMAGED', at)

        response = _return(client, rental_auth, booking['id'], unit['id'], 'GOOD')

        assert response.status_code == 200, response.text
        assert _unit(response.json(), projectors[0])['condition'] == 'DAMAGED'
