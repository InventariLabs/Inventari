"""A rental date that names no time zone is read as UTC, as elsewhere."""

from __future__ import annotations

import pytest
from fastapi import status
from starlette.testclient import TestClient

from app.models.item import Item
from app.modules.rentals.tests.conftest import END, START, booking_payload

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

BLOCKS = '/api/v1/rentals/blocks'
BOOKINGS = '/api/v1/rentals/bookings'


@pytest.mark.parametrize(
    ('starts_at', 'ends_at'),
    [('2099-01-01', '2099-01-03'), ('2099-01-01T10:00', '2099-01-03T10:00Z')],
    ids=['dates', 'one-of-two-zoned'],
)
def test_a_block_takes_dates_without_a_zone(
    client: TestClient,
    rental_auth: dict[str, str],
    projectors: list[Item],
    starts_at: str,
    ends_at: str,
) -> None:
    item_id = str(projectors[0].id)

    created = client.post(
        BLOCKS,
        headers=rental_auth,
        json={
            'item_id': item_id,
            'reason': 'SERVICE',
            'starts_at': starts_at,
            'ends_at': ends_at,
        },
    )

    assert created.status_code == status.HTTP_201_CREATED, created.text
    assert created.json()['starts_at'].startswith('2099-01-01T')
    moved = client.patch(
        f'{BLOCKS}/{created.json()["id"]}',
        headers=rental_auth,
        json={
            'reason': 'SERVICE',
            'starts_at': '2099-01-02',
            'ends_at': '2099-01-05',
        },
    )
    assert moved.status_code == status.HTTP_200_OK, moved.text
    assert moved.json()['ends_at'] == '2099-01-05T00:00:00Z'


def test_a_booking_is_checked_made_and_extended_without_a_zone(
    client: TestClient, rental_auth: dict[str, str], projectors: list[Item]
) -> None:
    naive = booking_payload(
        item_id=projectors[0].id,
        starts_at=START.replace(tzinfo=None),
        ends_at=END.replace(tzinfo=None),
    )

    checked = client.post(f'{BOOKINGS}/check', headers=rental_auth, json=naive)
    assert checked.status_code == status.HTTP_200_OK, checked.text
    made = client.post(BOOKINGS, headers=rental_auth, json=naive)
    assert made.status_code == status.HTTP_201_CREATED, made.text

    extended = client.post(
        f'{BOOKINGS}/{made.json()["id"]}/extend',
        headers=rental_auth,
        json={'ends_at': '2099-12-05T16:00'},
    )

    assert extended.status_code == status.HTTP_200_OK, extended.text
    assert extended.json()['ends_at'] == '2099-12-05T16:00:00Z'


@pytest.mark.parametrize(
    'path',
    [
        '/api/v1/rentals/calendar',
        '/api/v1/rentals/availability',
        '/api/v1/rentals/availability/nearest',
        '/api/v1/rentals/catalogue',
    ],
)
@pytest.mark.parametrize('zoned', ['starts_at', 'ends_at'])
def test_a_read_takes_one_date_with_a_zone_and_one_without(
    client: TestClient,
    rental_auth: dict[str, str],
    projectors: list[Item],
    path: str,
    zoned: str,
) -> None:
    moments = {'starts_at': '2099-12-01T09:00', 'ends_at': '2099-12-03T16:00'}
    moments[zoned] += 'Z'

    response = client.get(
        path,
        headers=rental_auth,
        params={**moments, 'item_id': str(projectors[0].id)},
    )

    assert response.status_code == status.HTTP_200_OK, response.text
