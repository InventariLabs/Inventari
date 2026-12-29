"""A line's group heading ("Dough", "Filling") travels with the recipe.

It is written and read back with the line, carried by the availability answer
the recipe page draws from, kept by a copy, and kept by both export formats and
their import. It is not ``ingredient_group_name``, which names the goods.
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

#: (group, name, quantity, unit), in the order the lines are written.
LINES: list[tuple[str | None, str, str, str]] = [
    (None, 'Salt', '5', 'g'),
    ('Dough', 'Flour', '500', 'g'),
    ('Dough', 'Milk', '200', 'ml'),
    ('Filling', 'Curd cheese', '250', 'g'),
]

Line = tuple[str | None, str, Decimal, str]


def _expected() -> list[Line]:
    return [(group, name, Decimal(qty), unit) for group, name, qty, unit in LINES]


def _lines(ingredients: list[dict[str, Any]]) -> list[Line]:
    return [
        (
            line['section_name'],
            line['name'],
            Decimal(str(line['quantity'])),
            line['uom_symbol'],
        )
        for line in ingredients
    ]


def _payload(db: Session) -> list[dict[str, Any]]:
    units = {
        symbol: str(db.execute(statement, {'s': symbol}).scalar_one())
        for statement in [text('SELECT id FROM uoms WHERE symbol = :s')]
        for _, _, _, symbol in LINES
    }
    return [
        {
            'name': name,
            'quantity': quantity,
            'uom_id': units[unit],
            'section_name': group,
            'sort_order': position,
        }
        for position, (group, name, quantity, unit) in enumerate(LINES)
    ]


@pytest.fixture
def recipe(
    client: TestClient, auth_headers: dict[str, str], db_session: Session
) -> dict[str, Any]:
    response = client.post(
        RECIPE_URL,
        json={
            'name': f'Pierogi {uuid.uuid4().hex[:6]}',
            'servings': 4,
            'prep_time_minutes': 45,
            'description': 'For Sunday.',
            'instructions': '## Dough\nKnead.\n## Filling\nMash.',
            'tags': ['dinner', 'family'],
            'ingredients': _payload(db_session),
        },
        headers=auth_headers,
    )
    assert response.status_code == 201, response.text
    created: dict[str, Any] = response.json()
    return created


def _read(client: TestClient, headers: dict[str, str], recipe_id: str) -> Any:
    response = client.get(f'{RECIPE_URL}/{recipe_id}', headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def _export(
    client: TestClient, headers: dict[str, str], recipe_id: str, fmt: str
) -> dict[str, Any]:
    response = client.get(
        f'{RECIPE_URL}/{recipe_id}/export?format={fmt}', headers=headers
    )
    assert response.status_code == 200, response.text
    document: dict[str, Any] = response.json()
    return document


def test_the_group_is_read_back_and_shown_to_the_recipe_page(
    client: TestClient, auth_headers: dict[str, str], recipe: dict[str, Any]
) -> None:
    read = _read(client, auth_headers, recipe['id'])
    assert _lines(read['ingredients']) == _expected()

    availability = client.get(
        f'{RECIPE_URL}/{recipe["id"]}/availability', headers=auth_headers
    )
    assert availability.status_code == 200, availability.text
    assert [
        (line['section_name'], line['name'])
        for line in availability.json()['ingredients']
    ] == [(group, name) for group, name, _, _ in LINES]


def test_a_copy_keeps_the_groups(
    client: TestClient, auth_headers: dict[str, str], recipe: dict[str, Any]
) -> None:
    copied = client.post(f'{RECIPE_URL}/{recipe["id"]}/duplicate', headers=auth_headers)

    assert copied.status_code in (200, 201), copied.text
    copy = _read(client, auth_headers, copied.json()['id'])
    assert _lines(copy['ingredients']) == _expected()


def test_a_blank_heading_is_no_group_and_a_long_one_is_refused(
    client: TestClient,
    auth_headers: dict[str, str],
    db_session: Session,
    recipe: dict[str, Any],
) -> None:
    line = _payload(db_session)[0]
    url = f'{RECIPE_URL}/{recipe["id"]}'

    blank = client.put(
        url,
        json={'ingredients': [{**line, 'section_name': '   '}]},
        headers=auth_headers,
    )
    assert blank.status_code == 200, blank.text
    assert blank.json()['ingredients'][0]['section_name'] is None

    long = client.put(
        url,
        json={'ingredients': [{**line, 'section_name': 'x' * 101}]},
        headers=auth_headers,
    )
    assert long.status_code == 422, long.text


@pytest.mark.parametrize('fmt', ['json', 'schema_org'])
def test_an_export_imports_back_with_its_groups(
    client: TestClient,
    auth_headers: dict[str, str],
    recipe: dict[str, Any],
    fmt: str,
) -> None:
    document = _export(client, auth_headers, recipe['id'], fmt)

    imported = client.post(
        f'{RECIPE_URL}/import',
        json={'format': 'json', 'data': document},
        headers=auth_headers,
    )

    assert imported.status_code == 201, imported.text
    copy = _read(client, auth_headers, imported.json()['id'])
    assert _lines(copy['ingredients']) == _expected()
    for field in (
        'description',
        'instructions',
        'servings',
        'prep_time_minutes',
        'tags',
    ):
        assert copy[field] == recipe[field], field


@pytest.mark.parametrize('fmt', ['json', 'schema_org'])
def test_the_import_preview_carries_the_groups(
    client: TestClient,
    auth_headers: dict[str, str],
    recipe: dict[str, Any],
    fmt: str,
) -> None:
    document = _export(client, auth_headers, recipe['id'], fmt)

    preview = client.post(
        f'{RECIPE_URL}/import/preview',
        json={'format': 'json', 'data': document},
        headers=auth_headers,
    )

    assert preview.status_code == 200, preview.text
    assert [
        (line['section_name'], line['name']) for line in preview.json()['ingredients']
    ] == [(group, name) for group, name, _, _ in LINES]


def test_a_schema_org_export_with_unreadable_figures_still_imports(
    client: TestClient, auth_headers: dict[str, str], recipe: dict[str, Any]
) -> None:
    document = _export(client, auth_headers, recipe['id'], 'schema_org')
    document |= {'recipeYield': 'a tray', 'prepTime': 'PT1H', 'keywords': None}

    imported = client.post(
        f'{RECIPE_URL}/import',
        json={'format': 'json', 'data': document},
        headers=auth_headers,
    )

    assert imported.status_code == 201, imported.text
    copy = _read(client, auth_headers, imported.json()['id'])
    assert (copy['servings'], copy['prep_time_minutes']) == (1, None)
    assert _lines(copy['ingredients']) == _expected()
