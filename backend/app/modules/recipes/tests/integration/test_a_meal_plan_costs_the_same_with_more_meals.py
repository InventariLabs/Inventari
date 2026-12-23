"""A meal plan reads the catalogue for its meals together, not meal by meal.

Each meal is a recipe of its own: a line naming a product kept in the pantry,
with a weight per piece and nutrition on the card, a line in spoons of a thing
no product matches, and a line in millilitres. Three meals and nine are
answered with the same number of statements.
"""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session

from app.core.product_template_metadata import set_template_nutrition
from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.user import User
from app.seed_profiles._uom_data import (
    UOM_CATEGORIES_HOUSEHOLD,
    UOM_UNITS_HOUSEHOLD,
    UOM_UNITS_US_KITCHEN,
)
from app.seed_profiles.base import seed_uom
from tests.integration._query_count import statements_of
from tests.integration._shelf import post_on_shelf

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

RECIPES = '/api/v1/recipes'
PLANS = f'{RECIPES}/meal-plans'


@pytest.fixture
def org(h: ModuleTestHelper) -> Organization:
    return h.create_org(
        'Planning Kitchen',
        ['core', 'items', 'locations', 'categories', 'warehouse', 'recipes'],
    )


@pytest.fixture
def user(h: ModuleTestHelper, org: Organization) -> User:
    return h.create_user(org, email='planner@example.com')


@pytest.fixture
def headers(h: ModuleTestHelper, user: User) -> dict[str, str]:
    return h.get_auth_headers(user)


def test_more_meals_cost_a_plan_no_more_statements(
    client: TestClient,
    headers: dict[str, str],
    h: ModuleTestHelper,
    db_session: Session,
    async_engine_fixture: AsyncEngine,
    org: Organization,
    user: User,
) -> None:
    pantry = h.create_storage_location(
        org, h.create_storage_type('Pantry', 'PANTRY'), user, name='Pantry'
    )
    # The spoon is a household measure the food profile seeds.
    seed_uom(
        db_session,
        units=[*UOM_UNITS_US_KITCHEN, *UOM_UNITS_HOUSEHOLD],
        categories=UOM_CATEGORIES_HOUSEHOLD,
    )
    pieces, gram, millilitre, spoon = (
        h.get_uom(symbol).id for symbol in ('pcs', 'g', 'ml', 'tbsp')
    )
    today = date.today()
    plan = client.post(
        PLANS,
        headers=headers,
        json={
            'start_date': today.isoformat(),
            'end_date': (today + timedelta(days=13)).isoformat(),
            'enabled_slots': ['LUNCH'],
            'default_servings': 2,
        },
    )
    assert plan.status_code == 201, plan.text
    plan_url = f'{PLANS}/{plan.json()["id"]}'

    def _meal(number: int) -> None:
        product = h.create_template(
            org, name=f'Jar {number} of beans', uom_id=pieces, sku=f'J-{number}'
        )
        product.weight_value = Decimal('400')
        product.weight_uom_id = gram
        set_template_nutrition(
            product,
            {'calories_kcal': 90, 'protein_g': 6, 'fat_g': 1, 'carbs_g': 14},
        )
        db_session.commit()
        post_on_shelf(client, headers, product, pantry.id, 5)
        recipe = client.post(
            RECIPES,
            headers=headers,
            json={
                'name': f'Stew {number}',
                'servings': 2,
                'ingredients': [
                    {
                        'name': product.name,
                        'product_template_id': str(product.id),
                        'quantity': 1,
                        'uom_id': str(pieces),
                    },
                    {'name': f'spice {number}', 'quantity': 2, 'uom_id': str(spoon)},
                    {'name': 'water', 'quantity': 200, 'uom_id': str(millilitre)},
                ],
            },
        )
        assert recipe.status_code == 201, recipe.text
        entry = client.post(
            f'{plan_url}/entries',
            headers=headers,
            json={
                'date': (today + timedelta(days=number)).isoformat(),
                'slot': 'LUNCH',
                'recipe_id': recipe.json()['id'],
                'order': 0,
            },
        )
        assert entry.status_code == 201, entry.text

    def _read() -> tuple[int, dict[str, Any]]:
        with statements_of(async_engine_fixture) as statements:
            response = client.get(plan_url, headers=headers)
        assert response.status_code == 200, response.text
        body: dict[str, Any] = response.json()
        return len(statements), body

    for number in range(3):
        _meal(number)
    _read()
    three, first = _read()

    for number in range(3, 9):
        _meal(number)
    nine, second = _read()

    for body, meals in ((first, 3), (second, 9)):
        assert len(body['entries']) == meals
        assert len(body['daily_nutrition_summary']) == meals
    assert all(day['calories_kcal'] for day in second['daily_nutrition_summary'])
    assert nine == three
