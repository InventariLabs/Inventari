"""A recipe line never stores a negative calorie figure or price.

Calories per 100 g and a price are amounts, so a negative one is refused by
the create and update doors with a 422 naming the field. A row written before
the rule stays readable: it lends no calories or cost rather than subtracting
from the recipe's totals.
"""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.orm import Session

RECIPE_URL = '/api/v1/recipes'

pytestmark = pytest.mark.integration


def _uom_id(db_session: Session, symbol: str = 'g') -> str:
    row = db_session.execute(
        text('SELECT id FROM uoms WHERE symbol = :s'), {'s': symbol}
    ).fetchone()
    assert row is not None, f'UOM {symbol!r} is not seeded'
    return str(row[0])


def _recipe(
    *, name: str = 'Negative line', ingredients: list[dict[str, Any]]
) -> dict[str, Any]:
    return {'name': name, 'servings': 2, 'ingredients': ingredients}


def _line(db_session: Session, **overrides: Any) -> dict[str, Any]:
    return {
        'name': f'Antiflour {uuid.uuid4().hex}',
        'quantity': '100',
        'uom_id': _uom_id(db_session),
    } | overrides


def _stored_count(db_session: Session, name: str) -> int:
    row = db_session.execute(
        text('SELECT count(*) FROM recipes WHERE name = :n'), {'n': name}
    ).scalar_one()
    return int(row)


def _set_ingredient(
    db_session: Session, recipe_id: str, field: str, value: str
) -> None:
    db_session.execute(
        text(f'UPDATE recipe_ingredients SET {field} = :v WHERE recipe_id = :r'),
        {'v': value, 'r': recipe_id},
    )
    db_session.commit()


def _assert_refused(response: Any, field: str) -> None:
    assert response.status_code == 422, response.text
    (error,) = response.json()['detail']
    assert error['type'] == 'greater_than_equal'
    assert error['loc'][-1] == field


@pytest.mark.parametrize(
    ('field', 'value'),
    [
        ('calories_kcal_per_100g', '-0.01'),
        ('calories_kcal_per_100g', '-50'),
        ('calories_kcal_per_100g', '-10000000'),
        ('price', '-0.01'),
        ('price', '-3'),
        ('price', '-1000000000'),
    ],
)
def test_create_refuses_a_negative_figure(
    client: TestClient,
    auth_headers: dict[str, str],
    db_session: Session,
    field: str,
    value: str,
) -> None:
    response = client.post(
        RECIPE_URL,
        json=_recipe(ingredients=[_line(db_session, **{field: value})]),
        headers=auth_headers,
    )

    _assert_refused(response, field)
    assert _stored_count(db_session, 'Negative line') == 0


@pytest.mark.parametrize(
    ('field', 'negative', 'positive'),
    [
        ('calories_kcal_per_100g', '-50', '50'),
        ('price', '-3', '3'),
    ],
)
def test_update_refuses_a_negative_figure(
    client: TestClient,
    auth_headers: dict[str, str],
    db_session: Session,
    field: str,
    negative: str,
    positive: str,
) -> None:
    created = client.post(
        RECIPE_URL,
        json=_recipe(
            ingredients=[_line(db_session, name='Flour', **{field: positive})]
        ),
        headers=auth_headers,
    )
    assert created.status_code == 201, created.text
    recipe = created.json()
    ingredient = recipe['ingredients'][0]

    response = client.put(
        f'{RECIPE_URL}/{recipe["id"]}',
        json={
            'ingredients': [
                {
                    'id': ingredient['id'],
                    'name': 'Flour',
                    'quantity': '100',
                    'uom_id': _uom_id(db_session),
                    field: negative,
                }
            ]
        },
        headers=auth_headers,
    )

    _assert_refused(response, field)
    stored = client.get(f'{RECIPE_URL}/{recipe["id"]}', headers=auth_headers).json()
    assert Decimal(stored['ingredients'][0][field]) == Decimal(positive)


def test_zero_is_kept(
    client: TestClient, auth_headers: dict[str, str], db_session: Session
) -> None:
    response = client.post(
        RECIPE_URL,
        json=_recipe(
            ingredients=[
                _line(
                    db_session,
                    name='Water',
                    calories_kcal_per_100g='0',
                    price='0',
                )
            ]
        ),
        headers=auth_headers,
    )

    assert response.status_code == 201, response.text


def test_a_stored_negative_calorie_figure_lends_no_calories(
    client: TestClient, auth_headers: dict[str, str], db_session: Session
) -> None:
    name = f'Antiflour {uuid.uuid4().hex}'
    created = client.post(
        RECIPE_URL,
        json=_recipe(
            ingredients=[_line(db_session, name=name, calories_kcal_per_100g='50')]
        ),
        headers=auth_headers,
    )
    assert created.status_code == 201, created.text
    recipe_id = created.json()['id']

    _set_ingredient(db_session, recipe_id, 'calories_kcal_per_100g', '-50')

    response = client.get(f'{RECIPE_URL}/{recipe_id}/nutrition', headers=auth_headers)

    assert response.status_code == 200, response.text
    body = response.json()
    assert body['total']['calories_kcal'] is None
    assert body['ingredients'][0]['has_data'] is False
    assert body['missing_nutrition'] == [name]


def test_a_stored_negative_price_lends_no_cost(
    client: TestClient, auth_headers: dict[str, str], db_session: Session
) -> None:
    name = f'Antiflour {uuid.uuid4().hex}'
    created = client.post(
        RECIPE_URL,
        json=_recipe(ingredients=[_line(db_session, name=name, price='2.50')]),
        headers=auth_headers,
    )
    assert created.status_code == 201, created.text
    recipe_id = created.json()['id']

    _set_ingredient(db_session, recipe_id, 'price', '-3')

    response = client.get(f'{RECIPE_URL}/{recipe_id}/cost', headers=auth_headers)

    assert response.status_code == 200, response.text
    body = response.json()
    assert body['estimated_cost'] is None
    assert body['ingredients'][0]['has_price_data'] is False
    assert body['missing_cost_ingredients'] == [name]
