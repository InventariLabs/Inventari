"""A recipe whose ingredients cannot be read is refused, never imported without them."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi import status
from starlette.testclient import TestClient

pytestmark = pytest.mark.integration

RECIPES = '/api/v1/recipes'
FOREIGN: dict[str, Any] = {
    '@context': 'https://schema.org',
    '@type': 'Recipe',
    'name': 'Pancakes',
    'recipeYield': '4',
    'recipeIngredient': ['200 g flour', '2 eggs'],
}


@pytest.mark.parametrize('door', ['import', 'import/preview'])
@pytest.mark.parametrize(
    'document',
    [
        FOREIGN,
        {'@context': 'https://schema.org', '@graph': [FOREIGN], 'name': 'Pancakes'},
        {'name': 'Pancakes', 'recipeIngredient': ['200 g flour']},
        FOREIGN | {'ingredients': ['200 g flour']},
        FOREIGN | {'ingredients': [{'text': '200 g flour'}]},
        FOREIGN | {'ingredients': [{'name': 'Flour'}, {'text': '2 eggs'}]},
        FOREIGN | {'ingredients': []},
        {'name': 'Pancakes', 'ingredients': ['200 g flour']},
        {'name': 'Pancakes', 'ingredients': '200 g flour'},
        {'name': 'Pancakes', 'ingredients': {'name': 'Flour'}},
        {
            '@type': 'Recipe',
            'name': 'Pancakes',
            'inventari:ingredients': ['200 g flour'],
        },
    ],
    ids=[
        'recipe',
        'graph',
        'bare',
        'ingredient-lines',
        'unnamed-objects',
        'partly-named',
        'no-ingredients',
        'lines-without-markers',
        'one-text',
        'one-object',
        'lines-in-our-export',
    ],
)
def test_a_document_with_unreadable_ingredients_is_refused(
    client: TestClient,
    auth_headers: dict[str, str],
    door: str,
    document: dict[str, Any],
) -> None:
    response = client.post(
        f'{RECIPES}/{door}',
        headers=auth_headers,
        json={'format': 'json', 'data': document},
    )

    assert response.status_code == status.HTTP_400_BAD_REQUEST, response.text
    assert response.json()['detail']['code'] == 'RECIPE_IMPORT_SCHEMA_ORG_UNREADABLE'
    assert client.get(RECIPES, headers=auth_headers).json()['total'] == 0


def test_the_apps_own_shape_is_still_read(
    client: TestClient, auth_headers: dict[str, str]
) -> None:
    response = client.post(
        f'{RECIPES}/import',
        headers=auth_headers,
        json={
            'format': 'json',
            'data': {
                'name': 'Pancakes',
                'ingredients': [{'name': 'Flour', 'quantity': 200, 'uom': 'g'}],
            },
        },
    )

    assert response.status_code == status.HTTP_201_CREATED, response.text
    assert [line['name'] for line in response.json()['ingredients']] == ['Flour']


def test_the_apps_own_export_without_ingredients_is_still_read(
    client: TestClient, auth_headers: dict[str, str]
) -> None:
    response = client.post(
        f'{RECIPES}/import',
        headers=auth_headers,
        json={
            'format': 'json',
            'data': {
                '@context': 'https://schema.org',
                '@type': 'Recipe',
                'name': 'Pancakes',
                'recipeIngredient': [],
                'inventari:ingredients': [],
            },
        },
    )

    assert response.status_code == status.HTTP_201_CREATED, response.text
