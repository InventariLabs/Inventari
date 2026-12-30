"""Servings the database cannot hold are refused at the door."""

from __future__ import annotations

from datetime import date
from typing import Any

import pytest
from fastapi import status
from starlette.testclient import TestClient

pytestmark = pytest.mark.integration

RECIPES = '/api/v1/recipes'
PLANS = '/api/v1/recipes/meal-plans'
TOO_MANY = 10**12


def _refused(response: Any) -> None:
    assert response.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT, response.text


def test_a_recipe_cannot_serve_more_than_the_column_holds(
    client: TestClient, auth_headers: dict[str, str]
) -> None:
    recipe = {'name': 'Soup', 'servings': 2, 'ingredients': []}

    _refused(
        client.post(RECIPES, headers=auth_headers, json=recipe | {'servings': TOO_MANY})
    )
    created = client.post(RECIPES, headers=auth_headers, json=recipe)
    assert created.status_code == status.HTTP_201_CREATED, created.text
    _refused(
        client.put(
            f'{RECIPES}/{created.json()["id"]}',
            headers=auth_headers,
            json={'servings': TOO_MANY},
        )
    )


@pytest.mark.usefixtures('frozen_clock')
def test_a_meal_plan_refuses_the_same_on_its_four_doors(
    client: TestClient, auth_headers: dict[str, str]
) -> None:
    today = date.today().isoformat()
    plan = {'name': 'Week', 'start_date': today, 'end_date': today}
    recipe = client.post(
        RECIPES,
        headers=auth_headers,
        json={'name': 'Soup', 'servings': 2, 'ingredients': []},
    )
    entry = {'date': today, 'slot': 'LUNCH', 'recipe_id': recipe.json()['id']}

    _refused(
        client.post(
            PLANS, headers=auth_headers, json=plan | {'default_servings': TOO_MANY}
        )
    )
    created = client.post(PLANS, headers=auth_headers, json=plan)
    assert created.status_code == status.HTTP_201_CREATED, created.text
    url = f'{PLANS}/{created.json()["id"]}'
    _refused(client.put(url, headers=auth_headers, json={'default_servings': TOO_MANY}))
    _refused(
        client.post(
            f'{url}/entries', headers=auth_headers, json=entry | {'servings': TOO_MANY}
        )
    )
    added = client.post(f'{url}/entries', headers=auth_headers, json=entry)
    assert added.status_code == status.HTTP_201_CREATED, added.text
    _refused(
        client.put(
            f'{url}/entries/{added.json()["id"]}',
            headers=auth_headers,
            json={'servings': TOO_MANY},
        )
    )
