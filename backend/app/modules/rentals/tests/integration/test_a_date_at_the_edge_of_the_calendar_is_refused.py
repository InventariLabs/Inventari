"""A rental date in the first or last year of the calendar is refused with a reason.

Buffers and search windows are counted around a date, and near either end of the
calendar there is nothing left to count into.
"""

from __future__ import annotations

from typing import Any

import pytest
from fastapi import status
from starlette.testclient import TestClient

from app.models.item import Item

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

BLOCKS = '/api/v1/rentals/blocks'

OUT_OF_RANGE = [
    ('0001-01-01', '2099-01-03'),
    ('2099-01-01', '9999-12-31T23:00'),
]


def _block(item: Item, starts_at: str, ends_at: str) -> dict[str, str]:
    return {
        'item_id': str(item.id),
        'reason': 'SERVICE',
        'starts_at': starts_at,
        'ends_at': ends_at,
    }


def _assert_out_of_range(response: Any) -> None:
    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT, response.text
    assert response.json()['detail'][0]['code'] == 'VALUE_OUT_OF_RANGE'


@pytest.mark.parametrize(('starts_at', 'ends_at'), OUT_OF_RANGE, ids=['first', 'last'])
def test_a_block_is_neither_made_nor_moved_there(
    client: TestClient,
    rental_auth: dict[str, str],
    projectors: list[Item],
    starts_at: str,
    ends_at: str,
) -> None:
    _assert_out_of_range(
        client.post(
            BLOCKS, headers=rental_auth, json=_block(projectors[0], starts_at, ends_at)
        )
    )
    created = client.post(
        BLOCKS,
        headers=rental_auth,
        json=_block(projectors[0], '2099-01-01', '2099-01-03'),
    )
    assert created.status_code == status.HTTP_201_CREATED, created.text

    _assert_out_of_range(
        client.patch(
            f'{BLOCKS}/{created.json()["id"]}',
            headers=rental_auth,
            json={'reason': 'SERVICE', 'starts_at': starts_at, 'ends_at': ends_at},
        )
    )


@pytest.mark.parametrize(
    'path', ['/api/v1/rentals/calendar', '/api/v1/rentals/availability/nearest']
)
def test_a_read_from_there_is_refused(
    client: TestClient,
    rental_auth: dict[str, str],
    projectors: list[Item],
    path: str,
) -> None:
    _assert_out_of_range(
        client.get(
            path,
            headers=rental_auth,
            params={
                'starts_at': '9999-12-01',
                'ends_at': '9999-12-31',
                'item_id': str(projectors[0].id),
            },
        )
    )


def test_the_reason_is_in_the_readers_language(
    client: TestClient, rental_auth: dict[str, str], projectors: list[Item]
) -> None:
    response = client.post(
        BLOCKS,
        headers={**rental_auth, 'Accept-Language': 'pl'},
        json=_block(projectors[0], '0001-01-01', '2099-01-03'),
    )

    _assert_out_of_range(response)
    assert response.json()['detail'][0]['msg'].startswith('Któraś z wartości')
