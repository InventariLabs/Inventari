"""The booking's card keeps every return and extension it went through.

A partial return leaves the booking out and writes no field of its own; an
extension overwrites the end it moved from. Both live in the journal row the
action wrote, which is why the card can still tell them after a reload.
"""

from __future__ import annotations

from datetime import datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app.modules.rentals.tests.conftest import END, booking_payload

pytestmark = pytest.mark.integration

RENTALS = '/api/v1/rentals'
AUDIT = '/api/v1/audit-log'


def _instant(value: str) -> datetime:
    return datetime.fromisoformat(value)


def test_the_history_carries_a_partial_return_and_an_extension(
    client: TestClient, rental_auth: dict[str, str], projectors
) -> None:
    booking = client.post(
        f'{RENTALS}/bookings',
        headers=rental_auth,
        json=booking_payload(model='Projektor 4K', quantity=2),
    ).json()
    picked = client.post(
        f'{RENTALS}/bookings/{booking["id"]}/pickup',
        headers=rental_auth,
        json={'item_ids': [str(item.id) for item in projectors[:2]]},
    ).json()
    units = [unit for line in picked['lines'] for unit in line['units']]

    returned = client.post(
        f'{RENTALS}/bookings/{booking["id"]}/return',
        headers=rental_auth,
        json={
            'units': [
                {
                    'unit_id': units[0]['id'],
                    'condition': 'DAMAGED',
                    'note': 'Zgięty stelaż',
                }
            ]
        },
    )
    assert returned.status_code == 200, returned.text

    new_end = END + timedelta(days=3)
    extended = client.post(
        f'{RENTALS}/bookings/{booking["id"]}/extend',
        headers=rental_auth,
        json={'ends_at': new_end.isoformat()},
    )
    assert extended.status_code == 200, extended.text

    # Read the card again from the server: both facts survive the reload.
    fetched = client.get(f'{RENTALS}/bookings/{booking["id"]}', headers=rental_auth)
    assert fetched.status_code == 200, fetched.text
    card = fetched.json()
    assert len(card['partial_returns']) == 1
    partial = card['partial_returns'][0]
    assert partial['user_name'] == 'Rentals'
    assert partial['units'] == [
        {
            'item_id': units[0]['item_id'],
            'item_name': units[0]['item_name'],
            'condition': 'DAMAGED',
            'note': 'Zgięty stelaż',
        }
    ]
    assert len(card['extensions']) == 1
    extension = card['extensions'][0]
    assert extension['user_name'] == 'Rentals'
    assert _instant(extension['previous_ends_at']) == END
    assert _instant(extension['ends_at']) == new_end


def test_the_journal_names_the_booking_and_what_moved(
    client: TestClient, rental_auth: dict[str, str], borrower, projectors
) -> None:
    booking = client.post(
        f'{RENTALS}/bookings',
        headers=rental_auth,
        json=booking_payload(
            model='Projektor 4K',
            quantity=2,
            partner_id=borrower.id,
            name=None,
        ),
    ).json()
    picked = client.post(
        f'{RENTALS}/bookings/{booking["id"]}/pickup',
        headers=rental_auth,
        json={'item_ids': [str(item.id) for item in projectors[:2]]},
    ).json()
    units = [unit for line in picked['lines'] for unit in line['units']]
    client.post(
        f'{RENTALS}/bookings/{booking["id"]}/return',
        headers=rental_auth,
        json={'units': [{'unit_id': units[0]['id'], 'condition': 'DAMAGED'}]},
    )
    new_end = END + timedelta(days=3)
    client.post(
        f'{RENTALS}/bookings/{booking["id"]}/extend',
        headers=rental_auth,
        json={'ends_at': new_end.isoformat()},
    )

    rows = client.get(
        AUDIT,
        headers=rental_auth,
        params={'target_type': 'rental_booking', 'target_id': booking['id']},
    ).json()['items']
    by_action = {
        (row['snapshot'] or {}).get('action'): row
        for row in rows
        if (row['snapshot'] or {}).get('action')
    }

    extension = by_action['EXTEND']
    snapshot = extension['snapshot']
    # The target says who and what, not eight characters of the booking id.
    assert snapshot['name'] == 'Szkoła Podstawowa nr 3 · Projektor 4K ×2'
    assert [line['name'] for line in snapshot['lines']] == ['Projektor 4K']
    assert snapshot['before']['ends_at'] == END.isoformat()
    assert snapshot['after']['ends_at'] == new_end.isoformat()
    assert extension['meta_data'] is None

    returned = by_action['RETURN']
    assert returned['snapshot']['units'] == [
        {
            'item_id': units[0]['item_id'],
            'name': units[0]['item_name'],
            'condition': 'DAMAGED',
            'note': None,
        }
    ]
    assert returned['meta_data']['partial'] is True

    # An extension moves the hand-out's expected return, and the journal says
    # only that: no second, unnamed timestamp reading "moved at".
    assignments = client.get(
        AUDIT,
        headers=rental_auth,
        params={'target_type': 'equipment_assignment'},
    ).json()['items']
    assert assignments
    assert all(
        'moved_at' not in (row['snapshot'] or {}).get('after', {})
        for row in assignments
    )
