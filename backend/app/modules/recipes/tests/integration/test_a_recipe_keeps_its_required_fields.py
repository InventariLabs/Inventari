"""A recipe's or a collection's required field sent as ``null`` is refused by name."""

from __future__ import annotations

import pytest
from fastapi import status
from starlette.testclient import TestClient

pytestmark = pytest.mark.integration

RECIPES = '/api/v1/recipes'


@pytest.mark.parametrize('field', ['name', 'servings', 'is_favorite'])
def test_a_recipe_keeps_its_required_field(
    client: TestClient, auth_headers: dict[str, str], field: str
) -> None:
    created = client.post(
        RECIPES,
        headers=auth_headers,
        json={'name': 'Soup', 'servings': 2, 'ingredients': []},
    )
    assert created.status_code == status.HTTP_201_CREATED, created.text
    url = f'{RECIPES}/{created.json()["id"]}'

    response = client.put(url, headers=auth_headers, json={field: None})

    assert response.status_code == status.HTTP_400_BAD_REQUEST, response.text
    detail = response.json()['detail']
    assert detail['code'] == 'FIELD_CANNOT_BE_CLEARED'
    assert field in detail['message']
    assert client.get(url, headers=auth_headers).json()[field] == created.json()[field]


def test_a_collection_keeps_its_name(
    client: TestClient, auth_headers: dict[str, str]
) -> None:
    created = client.post(
        f'{RECIPES}/collections', headers=auth_headers, json={'name': 'Soups'}
    )
    assert created.status_code == status.HTTP_201_CREATED, created.text
    url = f'{RECIPES}/collections/{created.json()["id"]}'

    response = client.put(url, headers=auth_headers, json={'name': None})

    assert response.status_code == status.HTTP_400_BAD_REQUEST, response.text
    assert response.json()['detail']['code'] == 'FIELD_CANNOT_BE_CLEARED'
