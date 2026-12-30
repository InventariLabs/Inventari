"""One request lists everything there is to book for a window.

Each model, each unit without a model and each kit says how many are free in that
window, what one costs for it, and, where none is free, when one is again.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.modules.rentals.tests.conftest import (
    END,
    START,
    booking_payload,
    make_asset,
)

pytestmark = pytest.mark.integration

RENTALS = '/api/v1/rentals'
MODEL = 'Projektor 4K'


def _catalogue(
    client: TestClient,
    auth: dict[str, str],
    starts_at: datetime = START,
    ends_at: datetime = END,
) -> dict[str, Any]:
    response = client.get(
        f'{RENTALS}/catalogue',
        headers=auth,
        params={'starts_at': starts_at.isoformat(), 'ends_at': ends_at.isoformat()},
    )
    assert response.status_code == 200, response.text
    return response.json()


def _entry(body: dict[str, Any], name: str) -> dict[str, Any]:
    return next(entry for entry in body['entries'] if entry['name'] == name)


def _book(client: TestClient, auth: dict[str, str], **kwargs: Any) -> None:
    response = client.post(
        f'{RENTALS}/bookings', headers=auth, json=booking_payload(**kwargs)
    )
    assert response.status_code == 201, response.text


def _kit(client: TestClient, auth: dict[str, str], name: str, members: list) -> dict:
    response = client.post(
        f'{RENTALS}/kits', headers=auth, json={'name': name, 'members': members}
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_a_model_says_how_many_are_free_and_what_one_costs(
    client: TestClient, rental_auth, projectors, screen
) -> None:
    priced = client.put(
        f'{RENTALS}/price-rules',
        headers=rental_auth,
        json={'model': MODEL, 'day': '100.00'},
    )
    assert priced.status_code == 200, priced.text
    _book(client, rental_auth, model=MODEL, quantity=2)

    body = _catalogue(client, rental_auth)

    projector = _entry(body, MODEL)
    assert (projector['kind'], projector['free'], projector['total']) == ('model', 1, 3)
    # 2 days and 7 hours are charged as 3 days.
    assert projector['price'] == '300.00'
    assert projector['free_from'] is None
    assert body['currency']
    assert sorted(unit['serial_number'] for unit in projector['units']) == [
        'PRJ-1',
        'PRJ-2',
        'PRJ-3',
    ]
    assert {unit['price'] for unit in projector['units']} == {'300.00'}
    unpriced = _entry(body, 'Ekran 2 m')
    assert (unpriced['free'], unpriced['price']) == (1, None)


def test_with_nothing_free_it_says_when_one_is_again(
    client: TestClient, rental_auth, projectors, screen
) -> None:
    _book(client, rental_auth, item_id=screen.id)

    ekran = _entry(_catalogue(client, rental_auth), 'Ekran 2 m')

    assert ekran['free'] == 0
    assert datetime.fromisoformat(ekran['free_from']) == END
    [unit] = ekran['units']
    assert unit['free'] is False
    assert datetime.fromisoformat(unit['free_from']) == END


def test_a_window_of_three_months_still_says_when(
    client: TestClient, rental_auth, screen
) -> None:
    _book(client, rental_auth, item_id=screen.id)

    ekran = _entry(
        _catalogue(client, rental_auth, ends_at=START + timedelta(days=92)),
        'Ekran 2 m',
    )

    assert datetime.fromisoformat(ekran['free_from']) == END


def test_a_kit_is_free_as_many_times_as_its_members_make_it(
    client: TestClient, rental_auth, projectors, screen
) -> None:
    for model, day in ((MODEL, '100.00'), ('Ekran 2 m', '20.00')):
        client.put(
            f'{RENTALS}/price-rules',
            headers=rental_auth,
            json={'model': model, 'day': day},
        )
    _kit(client, rental_auth, 'Dwa projektory', [{'model': MODEL, 'quantity': 2}])
    _kit(
        client,
        rental_auth,
        'Sala',
        [{'item_id': str(screen.id)}, {'model': MODEL, 'quantity': 1}],
    )

    before = _catalogue(client, rental_auth)

    pair = _entry(before, 'Dwa projektory')
    assert (pair['kind'], pair['free'], pair['total']) == ('kit', 1, 1)
    assert pair['price'] == '600.00'
    hall = _entry(before, 'Sala')
    assert (hall['free'], hall['total'], hall['price']) == (1, 1, '360.00')
    assert hall['code'].startswith('KIT-')

    _book(client, rental_auth, model=MODEL, quantity=2)
    after = _catalogue(client, rental_auth)

    taken = _entry(after, 'Dwa projektory')
    assert (taken['free'], taken['total']) == (0, 1)
    assert datetime.fromisoformat(taken['free_from']) == END
    assert _entry(after, 'Sala')['free'] == 1


def test_a_unit_with_no_model_is_listed_on_its_own(
    client: TestClient,
    db_session,
    rental_auth,
    rental_org,
    rental_place,
    rental_category,
) -> None:
    loose = make_asset(
        db_session,
        rental_org,
        rental_place,
        rental_category,
        'Drabina stara',
        model='',
    )

    body = _catalogue(client, rental_auth)

    ladder = _entry(body, 'Drabina stara')
    assert (ladder['kind'], ladder['free'], ladder['total']) == ('unit', 1, 1)
    assert [unit['id'] for unit in ladder['units']] == [str(loose.id)]
    assert ladder['category_ids'] == [str(rental_category.id)]
    assert [category['code'] for category in body['categories']] == ['PROJECTOR']
    # No price list, no amounts.
    assert (body['currency'], ladder['price']) == (None, None)


def test_another_organization_sees_none_of_it(
    client: TestClient, h: ModuleTestHelper, rental_auth, projectors, screen
) -> None:
    _kit(client, rental_auth, 'Sala', [{'item_id': str(screen.id)}])
    other = h.create_org(
        'Other Rentals Org',
        ['core', 'items', 'locations', 'categories', 'equipment', 'rentals'],
    )
    stranger = h.create_user(other, email='stranger@example.com')

    body = _catalogue(client, h.get_auth_headers(stranger))

    assert body['entries'] == []
    assert body['categories'] == []


def test_a_window_that_ends_before_it_starts_is_refused(
    client: TestClient, rental_auth
) -> None:
    response = client.get(
        f'{RENTALS}/catalogue',
        headers=rental_auth,
        params={'starts_at': END.isoformat(), 'ends_at': START.isoformat()},
    )

    assert response.status_code == 400, response.text
