"""A tag the database cannot store is refused with a reason on every door."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi import status
from starlette.testclient import TestClient

pytestmark = pytest.mark.integration

RECIPES = '/api/v1/recipes'
BAD = 'so\x00up'


def _refused(response: Any) -> None:
    assert response.status_code == status.HTTP_400_BAD_REQUEST, response.text
    assert response.json()['detail']['code'] == 'TEXT_HAS_A_NULL_CHARACTER'


def test_a_recipe_tag_holding_a_null_character(
    client: TestClient, auth_headers: dict[str, str]
) -> None:
    recipe = {'name': 'Soup', 'servings': 2, 'ingredients': []}

    _refused(client.post(RECIPES, headers=auth_headers, json=recipe | {'tags': [BAD]}))
    created = client.post(RECIPES, headers=auth_headers, json=recipe)
    assert created.status_code == status.HTTP_201_CREATED, created.text
    recipe_id = created.json()['id']
    _refused(
        client.put(f'{RECIPES}/{recipe_id}', headers=auth_headers, json={'tags': [BAD]})
    )
    _refused(
        client.post(
            f'{RECIPES}/bulk-tag',
            headers=auth_headers,
            json={'recipe_ids': [recipe_id], 'tags': [BAD]},
        )
    )
