"""One ingredient of a recipe put on the shopping list, without the others."""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.user import User
from tests.integration._shelf import put_on_shelf, run_in_async_session

RECIPE_URL = '/api/v1/recipes'

pytestmark = pytest.mark.integration


def _uom_id(db: Session, symbol: str) -> str:
    return str(
        db.execute(
            text('SELECT id FROM uoms WHERE symbol = :s'), {'s': symbol}
        ).scalar_one()
    )


def _recipe(
    client: TestClient,
    auth_headers: dict[str, str],
    db: Session,
    lines: list[tuple[str, str]],
) -> tuple[str, list[str]]:
    """A recipe asking for *lines* in grams: its id and its ingredients' ids."""
    grams = _uom_id(db, 'g')
    created = client.post(
        RECIPE_URL,
        json={
            'name': 'Curry',
            'servings': 1,
            'instructions': 'Mix.',
            'ingredients': [
                {'name': name, 'quantity': quantity, 'uom_id': grams}
                for name, quantity in lines
            ],
        },
        headers=auth_headers,
    )
    assert created.status_code == 201, created.text
    recipe = created.json()
    return recipe['id'], [i['id'] for i in recipe['ingredients']]


def _add(
    client: TestClient, auth_headers: dict[str, str], recipe_id: str, **data: Any
) -> dict[str, Any]:
    added = client.post(
        f'{RECIPE_URL}/{recipe_id}/add-to-shopping-list',
        json={'servings': 1, **data},
        headers=auth_headers,
    )
    assert added.status_code == 200, added.text
    result: dict[str, Any] = added.json()
    return result


def _lines(
    client: TestClient, auth_headers: dict[str, str], list_id: str
) -> dict[str, Decimal]:
    items = client.get(f'/api/v1/shopping-lists/{list_id}/items', headers=auth_headers)
    assert items.status_code == 200, items.text
    return {i['name']: Decimal(str(i['quantity'])) for i in items.json()['items']}


def test_only_the_named_goods_are_added_for_every_line_that_asks_for_them(
    client: TestClient, auth_headers: dict[str, str], db_session: Session
) -> None:
    recipe_id, ingredients = _recipe(
        client,
        auth_headers,
        db_session,
        [('Rice', '200'), ('Soy sauce', '20'), ('Rice', '100')],
    )

    first = _add(client, auth_headers, recipe_id, ingredient_id=ingredients[0])

    list_id = first['shopping_list_id']
    assert first['added_count'] == 1
    assert _lines(client, auth_headers, list_id) == {'Rice': Decimal('300')}

    again = _add(
        client,
        auth_headers,
        recipe_id,
        ingredient_id=ingredients[2],
        shopping_list_id=list_id,
    )
    assert (again['added_count'], again['changed_count']) == (0, 0)
    assert again['already_listed_count'] == 1
    assert _lines(client, auth_headers, list_id) == {'Rice': Decimal('300')}


def test_goods_that_cannot_be_compared_are_added_when_named(
    client: TestClient,
    auth_headers: dict[str, str],
    db_session: Session,
    test_user: User,
    test_storage_location: StorageLocation,
    async_engine_fixture: AsyncEngine,
) -> None:
    """500 pieces on the shelf, 400 g asked: the pieces are not read as grams."""
    template = ProductTemplate(
        id=uuid.uuid4(),
        organization_id=test_user.organization_id,
        name='Chickpeas',
        uom_id=uuid.UUID(_uom_id(db_session, 'pcs')),
    )
    db_session.add(template)
    db_session.commit()
    run_in_async_session(
        async_engine_fixture,
        lambda session: put_on_shelf(
            session, test_user, template, test_storage_location.id, Decimal('500')
        ),
    )
    recipe_id, ingredients = _recipe(
        client, auth_headers, db_session, [('Chickpeas', '400'), ('Soy sauce', '20')]
    )

    named = _add(client, auth_headers, recipe_id, ingredient_id=ingredients[0])
    list_id = named['shopping_list_id']
    assert _lines(client, auth_headers, list_id) == {'Chickpeas': Decimal('400')}

    # The whole recipe leaves the line it cannot judge as the cook put it.
    _add(client, auth_headers, recipe_id, shopping_list_id=list_id)
    assert _lines(client, auth_headers, list_id) == {
        'Chickpeas': Decimal('400'),
        'Soy sauce': Decimal('20'),
    }


def test_an_ingredient_of_another_recipe_is_not_found(
    client: TestClient, auth_headers: dict[str, str], db_session: Session
) -> None:
    recipe_id, _ = _recipe(client, auth_headers, db_session, [('Rice', '200')])
    _, others = _recipe(client, auth_headers, db_session, [('Soy sauce', '20')])

    refused = client.post(
        f'{RECIPE_URL}/{recipe_id}/add-to-shopping-list',
        json={'servings': 1, 'ingredient_id': others[0]},
        headers=auth_headers,
    )

    assert refused.status_code == 404, refused.text
