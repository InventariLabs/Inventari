"""A booking write reads the equipment register once.

The same read answers which units may be named, which locks to take, what is
free and the names in the answer; a second read could also see a register
that moved in between.
"""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app.modules.equipment.equipment_api import equipment_api
from app.modules.rentals.tests.conftest import booking_payload

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

RENTALS = '/api/v1/rentals'


@pytest.fixture
def register_reads(monkeypatch: pytest.MonkeyPatch) -> Iterator[list[int]]:
    reads = [0]
    read = equipment_api.list_bookable_assets_async

    async def counted(*args, **kwargs):
        reads[0] += 1
        return await read(*args, **kwargs)

    monkeypatch.setattr(equipment_api, 'list_bookable_assets_async', counted)
    yield reads


def test_each_booking_write_reads_the_register_once(
    client: TestClient,
    rental_auth: dict[str, str],
    projectors,
    register_reads: list[int],
) -> None:
    now = datetime.now(UTC)

    def counted(method: str, path: str, **json) -> dict:
        register_reads[0] = 0
        response = client.post(f'{RENTALS}{path}', headers=rental_auth, **json)
        assert response.status_code in (200, 201), response.text
        assert register_reads[0] == 1, (
            f'{method} read the register {register_reads[0]} times'
        )
        return response.json()

    booking = counted(
        'create',
        '/bookings',
        json=booking_payload(
            model='Projektor 4K',
            starts_at=now + timedelta(hours=1),
            ends_at=now + timedelta(days=1),
        ),
    )
    picked = counted(
        'pickup',
        f'/bookings/{booking["id"]}/pickup',
        json={'item_ids': [str(projectors[0].id)]},
    )
    counted(
        'extend',
        f'/bookings/{booking["id"]}/extend',
        json={'ends_at': (now + timedelta(days=2)).isoformat()},
    )
    unit = picked['lines'][0]['units'][0]
    counted(
        'return',
        f'/bookings/{booking["id"]}/return',
        json={'units': [{'unit_id': unit['id'], 'condition': 'GOOD'}]},
    )
