"""An imported ingredient is linked to that food, not to its relative.

The parser may file shirataki under "noodles" and dashi under "stock". The stub
model below judges by what the prompt tells it, as a real one does: shown only the
family it takes the family's product, shown the full name it refuses.
"""

from __future__ import annotations

import json
import re
import uuid
from decimal import Decimal
from typing import Any
from unittest.mock import AsyncMock

import pytest
from fastapi import status
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.models.item import Item
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.recipes import (
    _import_url_pipeline,
    ingredient_parser_llm,
    template_matcher,
)
from app.modules.recipes.scrapers.base import ScrapedRecipe
from tests.integration._shelf import anchor_pending_records

RECIPE_URL = '/api/v1/recipes'
# A public address literal passes the URL guard without a DNS lookup.
_PAGE = {'format': 'url', 'url': 'http://93.184.216.34/recipe'}

_LINES = {
    'shirataki noodles (konjac)': 'noodles',
    'dashi stock': 'stock',
    'vegetable oil': 'oil',
}
_FAMILY_PRODUCT = {
    'noodles': 'Rice noodles',
    'stock': 'Chicken stock',
    'oil': 'Rapeseed oil',
}

pytestmark = pytest.mark.integration


async def _model(_db: Any, _org_id: Any, prompt: str, **_: Any) -> str:
    asked, products = prompt.split('Available inventory products')
    ids = {
        name: template_id
        for template_id, name in re.findall(r'^([0-9a-f-]{36}): (.+)$', products, re.M)
    }
    matches = []
    for index, line in re.findall(r'^(\d+): (.+)$', asked, re.M):
        family = next(word for word in _FAMILY_PRODUCT if word in line)
        other_food = 'shirataki' in line or 'dashi' in line
        matches.append(
            {
                'index': int(index),
                'template_id': None if other_food else ids[_FAMILY_PRODUCT[family]],
            }
        )
    return json.dumps({'matches': matches})


@pytest.fixture
def shelf(
    db_session: Session, test_user: User, test_storage_location: StorageLocation
) -> dict[str, str]:
    """The three family products, each with stock; their ids by name."""
    ids = {}
    for name in _FAMILY_PRODUCT.values():
        template = ProductTemplate(
            id=uuid.uuid4(), organization_id=test_user.organization_id, name=name
        )
        db_session.add(template)
        db_session.flush()
        db_session.add(
            Item(
                id=uuid.uuid4(),
                organization_id=test_user.organization_id,
                storage_location_id=test_storage_location.id,
                name=name,
                template_id=template.id,
                quantity=Decimal(2),
            )
        )
        anchor_pending_records(db_session)
        ids[name] = str(template.id)
    db_session.commit()
    return ids


@pytest.fixture(autouse=True)
def _a_page_and_a_model(monkeypatch: pytest.MonkeyPatch) -> None:
    page = ScrapedRecipe(
        title='Sukiyaki',
        ingredients=list(_LINES),
        instructions='Simmer.',
        servings=2,
        image_url=None,
        prep_time_minutes=15,
        translated=True,
        source_language=None,
    )
    rows = [
        {
            'name': name,
            'group_name': group,
            'quantity': 200,
            'metric_quantity': 200,
            'metric_unit': 'g',
        }
        for name, group in _LINES.items()
    ]
    monkeypatch.setattr(
        _import_url_pipeline, '_scrape_recipe', AsyncMock(return_value=page)
    )
    monkeypatch.setattr(
        ingredient_parser_llm,
        'call_llm_async',
        AsyncMock(return_value=json.dumps({'ingredients': rows})),
    )
    monkeypatch.setattr(template_matcher, 'call_llm_async', _model)


def test_the_review_leaves_a_different_food_unlinked(
    client: TestClient, auth_headers: dict[str, str], shelf: dict[str, str]
) -> None:
    response = client.post(
        f'{RECIPE_URL}/import/preview', json=_PAGE, headers=auth_headers
    )

    assert response.status_code == status.HTTP_200_OK, response.text
    assert {
        line['name']: (line['template_name'], line['group_name'])
        for line in response.json()['ingredients']
    } == {
        'shirataki noodles (konjac)': (None, None),
        'dashi stock': (None, None),
        'vegetable oil': ('Rapeseed oil', 'oil'),
    }


def test_the_saved_recipe_does_not_show_the_different_food_as_at_home(
    client: TestClient, auth_headers: dict[str, str], shelf: dict[str, str]
) -> None:
    response = client.post(f'{RECIPE_URL}/import', json=_PAGE, headers=auth_headers)

    assert response.status_code == status.HTTP_201_CREATED, response.text
    recipe = response.json()
    assert {line['name']: line['template_id'] for line in recipe['ingredients']} == {
        'shirataki noodles (konjac)': None,
        'dashi stock': None,
        'vegetable oil': shelf['Rapeseed oil'],
    }

    page = client.get(f'{RECIPE_URL}/{recipe["id"]}/availability', headers=auth_headers)
    assert page.status_code == status.HTTP_200_OK, page.text
    lines = page.json()['ingredients']
    assert [line['best_item'] is not None for line in lines] == [False, False, True]
    assert [line['status'] for line in lines[:2]] == ['missing', 'missing']


def test_lines_of_one_family_are_proposed_for_one_by_one(
    client: TestClient, auth_headers: dict[str, str], shelf: dict[str, str]
) -> None:
    """The screen that links old recipes asks about each food, not each family."""
    created = client.post(
        RECIPE_URL,
        json={
            'name': 'Two noodles',
            'servings': 1,
            'ingredients': [
                {'name': name, 'ingredient_group_name': 'noodles', 'quantity': '100'}
                for name in ('thin noodles', 'shirataki noodles')
            ],
        },
        headers=auth_headers,
    )
    assert created.status_code == status.HTTP_201_CREATED, created.text
    thin = created.json()['ingredients'][0]

    response = client.post(
        f'{RECIPE_URL}/ingredients/match-proposals', headers=auth_headers
    )

    assert response.status_code == status.HTTP_200_OK, response.text
    assert response.json()['proposals'] == [
        {
            'ingredient_id': thin['id'],
            'template_id': shelf['Rice noodles'],
            'template_name': 'Rice noodles',
        }
    ]
