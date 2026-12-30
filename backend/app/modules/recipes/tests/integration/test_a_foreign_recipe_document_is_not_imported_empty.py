"""A recipe written by another program is refused, never imported without it."""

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
    ],
    ids=['recipe', 'graph', 'bare'],
)
def test_a_schema_org_document_from_elsewhere_is_refused(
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
