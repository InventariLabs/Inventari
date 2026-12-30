"""The demo household has the staples of home cooking, in measures a recipe uses.

A visitor imports a recipe and reads most of it as at home, the rest as something
to buy. Lines carry no product link here, the harder road: the name alone has to
find the right product.
"""

from __future__ import annotations

import uuid

import pytest
from sqlalchemy.orm import Session

from app.core.testing import auth_headers_for
from app.models.item import Item
from app.models.product_template import ProductTemplate
from app.models.uom import Uom
from seed_demo_data import PANTRY_STAPLES
from tests.integration._demo_world import ids, seeded_organization

pytestmark = pytest.mark.integration

AT_HOME = {'available', 'available_approx'}

#: The nikujaga of ja.wikibooks ("料理本/肉じゃが", four servings) as an import
#: reads it into English: (name, group, quantity, unit).
NIKUJAGA = [
    ('Beef', 'beef', 300, 'g'),
    ('Potatoes', 'potato', 4, 'pcs'),
    ('Onion', 'onion', 1, 'pcs'),
    ('Carrot', 'carrot', 1, 'pcs'),
    ('Shirataki noodles', 'shirataki', 1, 'pack'),
    ('Salad oil', 'oil', 14, 'ml'),
    ('Water', 'water', 300, 'ml'),
    ('Dashi stock', 'dashi', 300, 'ml'),
    ('Soy sauce', 'soy sauce', 45, 'ml'),
    ('Mirin', 'mirin', 45, 'ml'),
    ('Sugar', 'sugar', 26, 'g'),
]


@pytest.fixture
def seeded(demo_world) -> tuple[uuid.UUID, uuid.UUID]:
    payload = demo_world('org-120', seeded_organization(items=120))
    org_id, admin_id = ids(payload)
    return org_id, admin_id


def _availability(client, db: Session, admin_id, lines) -> dict[str, dict]:
    """Save *lines* of (name, group, quantity, unit, template id) and read them back."""
    units = dict(
        db.query(Uom.symbol, Uom.id).filter(Uom.organization_id.is_(None)).all()
    )
    headers = auth_headers_for(admin_id)
    created = client.post(
        '/api/v1/recipes',
        headers=headers,
        json={
            'name': f'Probe {uuid.uuid4().hex[:8]}',
            'servings': 4,
            'ingredients': [
                {
                    'name': name,
                    'ingredient_group_name': group,
                    'quantity': quantity,
                    'uom_id': str(units[unit]),
                    'template_id': template_id,
                }
                for name, group, quantity, unit, template_id in lines
            ],
        },
    )
    assert created.status_code == 201, created.text
    answer = client.get(
        f'/api/v1/recipes/{created.json()["id"]}/availability', headers=headers
    )
    assert answer.status_code == 200, answer.text
    return {line['name']: line for line in answer.json()['ingredients']}


def test_most_of_a_japanese_stew_is_at_home_and_the_rest_is_bought(
    client, db_session: Session, seeded
) -> None:
    _org_id, admin_id = seeded
    lines = _availability(
        client, db_session, admin_id, [(*line, None) for line in NIKUJAGA]
    )

    at_home = {name for name, line in lines.items() if line['status'] in AT_HOME}
    missing = {name for name, line in lines.items() if line['status'] == 'missing'}

    assert at_home == {
        'Potatoes',
        'Onion',
        'Carrot',
        'Salad oil',
        'Water',
        'Soy sauce',
        'Sugar',
    }
    assert missing == {'Beef', 'Shirataki noodles', 'Dashi stock', 'Mirin'}


@pytest.mark.parametrize('unit', ['g', 'ml', 'tbsp', 'tsp'])
def test_every_staple_compares_with_a_weighed_or_spooned_line(
    client, db_session: Session, seeded, unit: str
) -> None:
    org_id, admin_id = seeded
    templates = dict(
        db_session.query(ProductTemplate.name, ProductTemplate.id)
        .filter(
            ProductTemplate.organization_id == org_id,
            ProductTemplate.name.in_(PANTRY_STAPLES),
        )
        .all()
    )
    assert set(templates) == set(PANTRY_STAPLES)

    lines = _availability(
        client,
        db_session,
        admin_id,
        [(name, None, 1, unit, str(templates[name])) for name in PANTRY_STAPLES],
    )

    short = {
        name: line['status']
        for name, line in lines.items()
        if line['status'] not in AT_HOME
    }
    assert not short, f'staples a line in {unit} does not find at home: {short}'


def test_a_plain_word_finds_the_plain_product(
    client, db_session: Session, seeded
) -> None:
    """ "Salt" is not a bag of salted crisps, nor "pepper" a pepperoni pizza."""
    _org_id, admin_id = seeded
    expected = {
        'butter': 'Butter 82%',
        'eggs': 'Eggs',
        'garlic': 'Garlic',
        'milk': 'UHT Milk 3.2%',
        'pepper': 'Black Pepper',
        'rice': 'Rice 1kg',
        'salt': 'Salt',
        'sugar': 'Sugar 1kg',
    }

    lines = _availability(
        client,
        db_session,
        admin_id,
        [(word, None, 1, 'g', None) for word in expected],
    )

    found = {
        word: line['best_item']
        and db_session.get(Item, uuid.UUID(line['best_item']['item_id'])).name
        for word, line in lines.items()
    }
    assert found == expected
