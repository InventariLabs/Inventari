"""A recipe line renamed over its link still names the product it uses.

The editor lets the name of a linked ingredient be typed over while the
template link stays. Cost and picking then keep reading the linked product,
so the recipe, its availability and the picking checklist name it beside the
typed name.
"""

from __future__ import annotations

import uuid
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.models.item import Item
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.user import User
from tests.integration._shelf import anchor_pending_records

RECIPE_URL = '/api/v1/recipes'
PRODUCT_NAME = 'Sól kłodawska kamienna niejodowana'
TYPED_NAME = 'Sól morska gruboziarnista z delikatesów'

pytestmark = pytest.mark.integration


def _uom_id(db: Session, symbol: str) -> uuid.UUID:
    row = db.execute(
        text('SELECT id FROM uoms WHERE symbol = :s'), {'s': symbol}
    ).fetchone()
    assert row is not None, f'UOM {symbol!r} is not seeded'
    return uuid.UUID(str(row[0]))


def _stocked_product(
    db: Session, user: User, location: StorageLocation
) -> ProductTemplate:
    pcs = _uom_id(db, 'pcs')
    template = ProductTemplate(
        id=uuid.uuid4(),
        organization_id=user.organization_id,
        name=PRODUCT_NAME,
        uom_id=pcs,
    )
    db.add(template)
    db.flush()
    db.add(
        Item(
            id=uuid.uuid4(),
            organization_id=user.organization_id,
            storage_location_id=location.id,
            name=PRODUCT_NAME,
            template_id=template.id,
            uom_id=pcs,
            quantity=Decimal('5'),
        )
    )
    anchor_pending_records(db)
    db.commit()
    return template


def test_a_renamed_linked_ingredient_names_the_product_it_takes_from(
    client: TestClient,
    auth_headers: dict[str, str],
    test_user: User,
    test_storage_location: StorageLocation,
    db_session: Session,
) -> None:
    template = _stocked_product(db_session, test_user, test_storage_location)
    pcs = _uom_id(db_session, 'pcs')

    created = client.post(
        RECIPE_URL,
        json={
            'name': 'Sól do potraw',
            'servings': 1,
            'ingredients': [
                {
                    'name': PRODUCT_NAME,
                    'quantity': '1',
                    'uom_id': str(pcs),
                    'template_id': str(template.id),
                }
            ],
        },
        headers=auth_headers,
    )
    assert created.status_code == 201, created.text
    recipe_id = created.json()['id']

    loaded = client.get(f'{RECIPE_URL}/{recipe_id}', headers=auth_headers)
    assert loaded.status_code == 200, loaded.text
    linked = loaded.json()['ingredients'][0]
    assert linked['template_id'] == str(template.id)
    assert linked['template_name'] == PRODUCT_NAME

    renamed = client.put(
        f'{RECIPE_URL}/{recipe_id}',
        json={
            'name': 'Sól do potraw',
            'servings': 1,
            'ingredients': [
                {
                    'id': linked['id'],
                    'name': TYPED_NAME,
                    'quantity': '1',
                    'uom_id': str(pcs),
                    'template_id': str(template.id),
                }
            ],
        },
        headers=auth_headers,
    )
    assert renamed.status_code == 200, renamed.text

    reread = client.get(f'{RECIPE_URL}/{recipe_id}', headers=auth_headers)
    assert reread.status_code == 200, reread.text
    renamed_line = reread.json()['ingredients'][0]
    assert renamed_line['name'] == TYPED_NAME
    assert renamed_line['template_id'] == str(template.id)
    assert renamed_line['template_name'] == PRODUCT_NAME

    availability = client.get(
        f'{RECIPE_URL}/{recipe_id}/availability', headers=auth_headers
    )
    assert availability.status_code == 200, availability.text
    available_line = availability.json()['ingredients'][0]
    assert available_line['name'] == TYPED_NAME
    assert available_line['template_name'] == PRODUCT_NAME

    started = client.post(
        f'{RECIPE_URL}/{recipe_id}/picking/start',
        json={'servings': 1},
        headers=auth_headers,
    )
    assert started.status_code in (200, 201), started.text
    picked_line = started.json()['items_to_pick'][0]
    assert picked_line['name'] == TYPED_NAME
    assert picked_line['template_name'] == PRODUCT_NAME
