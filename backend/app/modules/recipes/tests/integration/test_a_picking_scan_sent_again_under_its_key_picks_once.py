"""A recipe picking scan sent again under its ``Idempotency-Key`` picks once.

A scan whose answer was lost on a weak connection has already taken the stock.
Sent again under its key it is answered with the first answer; the same code
scanned again is a new key and takes again.
"""

import uuid
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.item import Item
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from app.models.user import User
from tests.integration._shelf import post_on_shelf

pytestmark = pytest.mark.integration

RECIPE_URL = '/api/v1/recipes'


def test_a_scan_sent_twice_under_one_key_picks_once_and_a_new_key_picks_again(
    client: TestClient,
    auth_headers: dict[str, str],
    db_session: Session,
    test_user: User,
    test_storage_location: StorageLocation,
) -> None:
    grams = db_session.scalar(select(Uom.id).where(Uom.symbol == 'g'))
    flour = ProductTemplate(
        id=uuid.uuid4(),
        organization_id=test_user.organization_id,
        name='Flour',
        barcode='5901234123457',
        uom_id=grams,
    )
    db_session.add(flour)
    db_session.commit()
    # Two bags, neither enough for the recipe on its own.
    for _ in range(2):
        post_on_shelf(client, auth_headers, flour, test_storage_location.id, '150')
    recipe = client.post(
        RECIPE_URL,
        headers=auth_headers,
        json={
            'name': 'Pancakes',
            'servings': 2,
            'ingredients': [
                {
                    'name': 'Flour',
                    'template_id': str(flour.id),
                    'uom_id': str(grams),
                    'quantity': '200',
                }
            ],
        },
    )
    assert recipe.status_code == 201, recipe.text
    picking = f'{RECIPE_URL}/{recipe.json()["id"]}/picking'
    start = client.post(f'{picking}/start', headers=auth_headers, json={'servings': 2})
    assert start.status_code == 201, start.text
    url = f'{picking}/{start.json()["picking_session_id"]}/scan'
    scan = {'barcode': flour.barcode}

    def on_the_shelf() -> Decimal | None:
        db_session.expire_all()
        return db_session.scalar(
            select(func.sum(Item.quantity)).where(Item.template_id == flour.id)
        )

    def send(key: str) -> Any:
        response = client.post(
            url, headers={**auth_headers, 'Idempotency-Key': key}, json=scan
        )
        assert response.status_code == 200, response.text
        return response.json()

    first_key, next_key = uuid.uuid4().hex, uuid.uuid4().hex
    first = send(first_key)
    again = send(first_key)

    assert first['status'] == 'picked'
    assert Decimal(first['ingredient_remaining_quantity']) == 50
    assert again == first
    assert on_the_shelf() == 150

    last = send(next_key)

    assert last['status'] == 'picked'
    assert last['session_complete'] is True
    assert on_the_shelf() == 100
    # The pick that finished the ingredient is answered again as the pick it
    # was, not as one for an ingredient already taken.
    assert send(next_key) == last
