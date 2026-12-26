"""An ingredient one record does not hold is taken across the next ones.

One tap takes what one record holds and says how much the ingredient still
lacks; reading the checklist again recommends the record to go on with. The
cooking screen walks these three calls until nothing is lacking or nothing is
recommended.
"""

import uuid
from decimal import Decimal

import pytest
from sqlalchemy import select, text
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.models.item import Item
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.user import User
from tests.integration._shelf import anchor_pending_records

RECIPE_URL = '/api/v1/recipes'

pytestmark = pytest.mark.integration


def _cartons(
    db: Session, user: User, shelf: StorageLocation, *packs: tuple[str, bool]
) -> tuple[ProductTemplate, list[uuid.UUID]]:
    """Milk with one record per ``(millilitres, open)``."""
    ml = db.execute(text("SELECT id FROM uoms WHERE symbol = 'ml'")).scalar_one()
    milk = ProductTemplate(
        id=uuid.uuid4(),
        organization_id=user.organization_id,
        name='Milk',
        uom_id=ml,
    )
    db.add(milk)
    db.flush()
    records = []
    for quantity, is_open in packs:
        carton = Item(
            id=uuid.uuid4(),
            organization_id=user.organization_id,
            storage_location_id=shelf.id,
            name='Milk',
            template_id=milk.id,
            uom_id=ml,
            quantity=Decimal(quantity),
            meta_data={'opened': {'at': '2026-10-01T09:00:00+00:00'}}
            if is_open
            else None,
        )
        db.add(carton)
        records.append(carton.id)
    anchor_pending_records(db)
    db.commit()
    return milk, records


def _cook(
    client: TestClient,
    headers: dict[str, str],
    db: Session,
    milk: ProductTemplate,
) -> tuple[list[tuple[str, Decimal]], Decimal]:
    """Cook 500 ml of milk step by step.

    Returns what each tap answered with, as ``(record, still lacking)``, and
    what is lacking once nothing is recommended.
    """
    recipe = client.post(
        RECIPE_URL,
        json={
            'name': 'Pancakes',
            'servings': 1,
            'instructions': 'Mix.',
            'ingredients': [
                {
                    'name': 'Milk',
                    'template_id': str(milk.id),
                    'quantity': '500',
                    'uom_id': str(milk.uom_id),
                }
            ],
        },
        headers=headers,
    )
    assert recipe.status_code == 201, recipe.text
    url = f'{RECIPE_URL}/{recipe.json()["id"]}/picking'
    start = client.post(f'{url}/start', json={'servings': 1}, headers=headers)
    assert start.status_code == 201, start.text
    session_id = start.json()['picking_session_id']

    taps: list[tuple[str, Decimal]] = []
    lacking = Decimal(500)
    record = start.json()['items_to_pick'][0]['recommended_item_id']
    while record and lacking:
        scan = client.post(
            f'{url}/{session_id}/scan', json={'item_id': record}, headers=headers
        )
        assert scan.status_code == 200, scan.text
        assert scan.json()['status'] == 'picked', scan.text
        lacking = Decimal(scan.json()['ingredient_remaining_quantity'] or 0)
        taps.append((record, lacking))
        read = client.get(f'{url}/{session_id}', headers=headers)
        assert read.status_code == 200, read.text
        record = read.json()['items_to_pick'][0]['recommended_item_id']
    done = client.post(f'{url}/{session_id}/complete', headers=headers)
    assert done.status_code == 200, done.text
    return taps, lacking


def _on_the_shelf(db: Session, milk: ProductTemplate) -> Decimal:
    db.expire_all()
    return sum(
        db.scalars(select(Item.quantity).where(Item.template_id == milk.id)),
        Decimal(0),
    )


def test_500_ml_are_taken_across_two_cartons_the_open_one_first(
    client: TestClient,
    auth_headers: dict[str, str],
    db_session: Session,
    test_user: User,
    test_storage_location: StorageLocation,
) -> None:
    milk, (sealed, opened) = _cartons(
        db_session,
        test_user,
        test_storage_location,
        ('1000', False),
        ('300', True),
    )

    taps, left = _cook(client, auth_headers, db_session, milk)

    assert taps == [(str(opened), Decimal(200)), (str(sealed), Decimal(0))]
    assert left == 0
    assert _on_the_shelf(db_session, milk) == Decimal(800)


def test_a_shelf_that_runs_short_says_how_much_is_lacking(
    client: TestClient,
    auth_headers: dict[str, str],
    db_session: Session,
    test_user: User,
    test_storage_location: StorageLocation,
) -> None:
    milk, _ = _cartons(
        db_session, test_user, test_storage_location, ('300', True), ('100', False)
    )

    taps, left = _cook(client, auth_headers, db_session, milk)

    assert [lacking for _, lacking in taps] == [Decimal(200), Decimal(100)]
    assert left == Decimal(100)
    assert _on_the_shelf(db_session, milk) == 0
