"""The availability check changes nothing, so reading rentals is enough.

The new-booking sheet asks it on every change to the form. An account that may
read rentals but not write them can use the check, which is a read and answers
to the read key, while the booking itself still needs the write key.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.modules.rentals.tests.conftest import booking_payload

pytestmark = pytest.mark.integration

RENTALS = '/api/v1/rentals'


def test_a_reader_checks_availability_but_cannot_book(
    client: TestClient, h: ModuleTestHelper, rental_org, projectors
) -> None:
    viewer = h.create_user(rental_org, email='viewer@example.com', role='viewer')
    auth = h.get_auth_headers(viewer)
    payload = booking_payload(item_id=projectors[0].id)
    check_body = {key: payload[key] for key in ('starts_at', 'ends_at', 'lines')}

    checked = client.post(f'{RENTALS}/bookings/check', headers=auth, json=check_body)

    assert checked.status_code == 200, checked.text
    assert checked.json()['ok'] is True

    refused = client.post(f'{RENTALS}/bookings', headers=auth, json=payload)

    assert refused.status_code == 403, refused.text
    assert refused.json()['detail']['code'] == 'FORBIDDEN'
