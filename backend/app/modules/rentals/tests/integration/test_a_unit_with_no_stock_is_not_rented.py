"""A unit with no stock left is not offered, booked or handed out.

Sold, scrapped or used up, the record stays on the register for its history,
and Rentals treats it as not there, saying why when somebody names it. A
booking made before the stock went is refused at the hand-out.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models.item import Item
from app.modules.rentals.tests.conftest import END, START, booking_payload

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

RENTALS = '/api/v1/rentals'


def _empty(db_session: Session, item: Item, quantity: int = 0) -> None:
    item.quantity = Decimal(quantity)
    db_session.commit()


def _book(client: TestClient, auth: dict[str, str], **line: Any) -> Any:
    return client.post(
        f'{RENTALS}/bookings', headers=auth, json=booking_payload(**line)
    )


def _offered(client: TestClient, auth: dict[str, str]) -> set[str]:
    response = client.get(f'{RENTALS}/assets', headers=auth)
    assert response.status_code == 200, response.text
    return {asset['id'] for asset in response.json()}


def _assert_gone(response: Any) -> None:
    assert response.status_code == 400, response.text
    assert 'no stock left' in response.text


def test_it_is_not_offered(
    client: TestClient,
    rental_auth: dict[str, str],
    projectors: list[Item],
    db_session: Session,
) -> None:
    _empty(db_session, projectors[0])

    assert _offered(client, rental_auth) == {str(item.id) for item in projectors[1:]}
    models = client.get(f'{RENTALS}/models', headers=rental_auth).json()
    assert models == [{'model': 'Projektor 4K', 'total_units': 2}]


def test_it_cannot_be_booked_by_name_or_by_model(
    client: TestClient,
    rental_auth: dict[str, str],
    projectors: list[Item],
    db_session: Session,
) -> None:
    _empty(db_session, projectors[0])

    _assert_gone(_book(client, rental_auth, item_id=projectors[0].id))
    _assert_gone(
        client.post(
            f'{RENTALS}/bookings/check',
            headers=rental_auth,
            json=booking_payload(item_id=projectors[0].id),
        )
    )
    _assert_gone(
        client.get(
            f'{RENTALS}/availability',
            headers=rental_auth,
            params={
                'item_id': str(projectors[0].id),
                'starts_at': START.isoformat(),
                'ends_at': END.isoformat(),
            },
        )
    )
    all_three = _book(client, rental_auth, model='Projektor 4K', quantity=3)
    assert all_three.status_code == 409, all_three.text


def test_it_cannot_be_put_in_a_kit(
    client: TestClient,
    rental_auth: dict[str, str],
    projectors: list[Item],
    db_session: Session,
) -> None:
    _empty(db_session, projectors[0])

    response = client.post(
        f'{RENTALS}/kits',
        headers=rental_auth,
        json={'name': 'Stage set', 'members': [{'item_id': str(projectors[0].id)}]},
    )

    _assert_gone(response)


def test_an_earlier_booking_cannot_hand_it_out(
    client: TestClient,
    rental_auth: dict[str, str],
    projectors: list[Item],
    db_session: Session,
) -> None:
    booking = _book(client, rental_auth, item_id=projectors[0].id)
    assert booking.status_code == 201, booking.text
    _empty(db_session, projectors[0])

    response = client.post(
        f'{RENTALS}/bookings/{booking.json()["id"]}/pickup',
        headers=rental_auth,
        json={'item_ids': [str(projectors[0].id)]},
    )

    _assert_gone(response)


def test_stock_coming_back_offers_it_again(
    client: TestClient,
    rental_auth: dict[str, str],
    projectors: list[Item],
    db_session: Session,
) -> None:
    _empty(db_session, projectors[0])
    _empty(db_session, projectors[0], 1)

    assert str(projectors[0].id) in _offered(client, rental_auth)
    assert _book(client, rental_auth, item_id=projectors[0].id).status_code == 201
