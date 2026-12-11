"""A pick takes the amount the cook gives; the recipe's amount is a proposal.

A recipe asking 200 g can be cooked with 150 g or with 260 g. The pick that
names an amount moves exactly that off the shelf, and the line reads as done
at that amount: nothing is left over to pick, and the session can complete.
A pick that names nothing takes what the line still needs.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any

import pytest
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.models.item import Item
from app.models.storage_location import StorageLocation
from app.models.user import User

from .test_a_partial_take_shows_what_is_left import _flour, _record, _start
from .test_picking_unit_mismatch import RECIPE_URL, _recipe_in_grams

pytestmark = pytest.mark.integration


def _pick(
    client: TestClient,
    headers: dict[str, str],
    recipe_id: str,
    session_id: str,
    item_id: str,
    quantity: str | None = None,
) -> dict[str, Any]:
    payload: dict[str, Any] = {'item_id': item_id}
    if quantity is not None:
        payload['quantity'] = quantity
    response = client.post(
        f'{RECIPE_URL}/{recipe_id}/picking/{session_id}/scan',
        json=payload,
        headers=headers,
    )
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def _stock(db: Session, item_id: str) -> Decimal:
    db.expire_all()
    item = db.get(Item, item_id)
    assert item is not None
    return item.quantity


def _line(
    client: TestClient, headers: dict[str, str], recipe_id: str, session_id: str
) -> dict[str, Any]:
    response = client.get(
        f'{RECIPE_URL}/{recipe_id}/picking/{session_id}', headers=headers
    )
    assert response.status_code == 200, response.text
    line: dict[str, Any] = response.json()['items_to_pick'][0]
    return line


class TestTheAmountGiven:
    @pytest.mark.parametrize('given', ['150', '260'])
    def test_stock_moves_by_it_and_the_line_is_done(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_user: User,
        test_storage_location: StorageLocation,
        given: str,
    ) -> None:
        """Less and more than the recipe's 200 g both settle the line."""
        template = _flour(db_session, test_user)
        item_id = _record(client, auth_headers, template, test_storage_location, '1000')
        recipe_id = _recipe_in_grams(
            client, auth_headers, db_session, template, grams='200'
        )
        session_id = _start(client, auth_headers, recipe_id)['picking_session_id']

        picked = _pick(client, auth_headers, recipe_id, session_id, item_id, given)

        assert picked['status'] == 'picked', picked
        assert Decimal(picked['quantity_consumed']) == Decimal(given)
        assert picked['ingredient_remaining_quantity'] is None
        assert picked['session_complete'] is True
        assert _stock(db_session, item_id) == Decimal('1000') - Decimal(given)
        line = _line(client, auth_headers, recipe_id, session_id)
        assert float(line['quantity_to_pick']) == float(given)
        assert float(line['quantity_picked']) == float(given)

    def test_what_a_record_cannot_give_comes_off_the_next_one(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_user: User,
        test_storage_location: StorageLocation,
    ) -> None:
        """300 g given, 250 g on the record: the line still needs 50 g."""
        template = _flour(db_session, test_user)
        first = _record(client, auth_headers, template, test_storage_location, '250')
        second = _record(client, auth_headers, template, test_storage_location, '500')
        recipe_id = _recipe_in_grams(
            client, auth_headers, db_session, template, grams='200'
        )
        session_id = _start(client, auth_headers, recipe_id)['picking_session_id']

        short = _pick(client, auth_headers, recipe_id, session_id, first, '300')

        assert Decimal(short['quantity_consumed']) == Decimal('250')
        assert Decimal(short['ingredient_remaining_quantity']) == Decimal('50')
        assert short['session_complete'] is False

        rest = _pick(client, auth_headers, recipe_id, session_id, second)

        assert Decimal(rest['quantity_consumed']) == Decimal('50')
        assert rest['session_complete'] is True
        assert _stock(db_session, second) == Decimal('450')

    def test_undo_puts_it_back_and_proposes_the_recipes_amount_again(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_user: User,
        test_storage_location: StorageLocation,
    ) -> None:
        template = _flour(db_session, test_user)
        item_id = _record(client, auth_headers, template, test_storage_location, '1000')
        recipe_id = _recipe_in_grams(
            client, auth_headers, db_session, template, grams='200'
        )
        session_id = _start(client, auth_headers, recipe_id)['picking_session_id']
        ingredient_id = _pick(
            client, auth_headers, recipe_id, session_id, item_id, '150'
        )['ingredient_id']

        undone = client.post(
            f'{RECIPE_URL}/{recipe_id}/picking/{session_id}/undo',
            json={'ingredient_id': ingredient_id},
            headers=auth_headers,
        )

        assert undone.status_code == 200, undone.text
        assert _stock(db_session, item_id) == Decimal('1000')
        line = _line(client, auth_headers, recipe_id, session_id)
        assert float(line['quantity_to_pick']) == 200.0
        assert float(line['quantity_picked']) == 0.0

    @pytest.mark.parametrize('given', ['0', '-1', '1.2345', '10000000'])
    def test_an_amount_that_is_not_one_is_refused(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_user: User,
        test_storage_location: StorageLocation,
        given: str,
    ) -> None:
        template = _flour(db_session, test_user)
        item_id = _record(client, auth_headers, template, test_storage_location, '1000')
        recipe_id = _recipe_in_grams(
            client, auth_headers, db_session, template, grams='200'
        )
        session_id = _start(client, auth_headers, recipe_id)['picking_session_id']

        response = client.post(
            f'{RECIPE_URL}/{recipe_id}/picking/{session_id}/scan',
            json={'item_id': item_id, 'quantity': given},
            headers=auth_headers,
        )

        assert response.status_code == 422, response.text
        assert _stock(db_session, item_id) == Decimal('1000')
