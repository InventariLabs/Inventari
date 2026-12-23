"""To do reads the runs and the counts they asked for together.

Each round adds, at a place of its own, a run recorded after the fact with an
ingredient the records lacked, and a run planned for today. Three rounds and
nine are answered with the same number of statements.
"""

from __future__ import annotations

from datetime import date

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.user import User
from app.modules.maker.models import BoMLine, MakerRecipe
from tests.integration._query_count import read_todo

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

RUNS = '/api/v1/maker/production/orders'


@pytest.fixture
def org(h: ModuleTestHelper) -> Organization:
    return h.create_org(
        'Busy Kitchen',
        [
            'core',
            'items',
            'locations',
            'categories',
            'warehouse',
            'maker',
            'stock_takes',
        ],
    )


@pytest.fixture
def user(h: ModuleTestHelper, org: Organization) -> User:
    return h.create_user(org, email='busy-cook@example.com')


@pytest.fixture
def headers(h: ModuleTestHelper, user: User) -> dict[str, str]:
    return h.get_auth_headers(user)


def test_more_runs_cost_to_do_no_more_statements(
    client: TestClient,
    headers: dict[str, str],
    h: ModuleTestHelper,
    db_session: Session,
    async_engine_fixture: AsyncEngine,
    org: Organization,
    user: User,
) -> None:
    pantry_type = h.create_storage_type('Pantry', 'PANTRY')

    def _round(number: int) -> None:
        place = h.create_storage_location(
            org, pantry_type, user, name=f'Pantry {number}'
        )
        plums = h.create_template(org, name=f'Plums {number}', sku=f'PLU-{number}')
        butter = h.create_template(org, name=f'Butter {number}', sku=f'BUT-{number}')
        recipe = MakerRecipe(
            organization_id=org.id,
            output_template_id=butter.id,
            name=butter.name,
            batch_yield_qty=1,
            is_default=True,
        )
        db_session.add(recipe)
        db_session.commit()
        db_session.add(
            BoMLine(
                organization_id=org.id,
                recipe_id=recipe.id,
                parent_template_id=butter.id,
                child_template_id=plums.id,
                qty_per_batch=1,
                unit='pcs',
            )
        )
        db_session.commit()
        run = {
            'output_template_id': str(butter.id),
            'planned_qty': '2',
            'output_location_id': str(place.id),
        }
        made = client.post(f'{RUNS}/made', headers=headers, json=run)
        assert made.status_code == 201, made.text
        planned = client.post(
            RUNS,
            headers=headers,
            json={
                **run,
                'production_date': date.today().isoformat(),
                'confirm_shortage': True,
            },
        )
        assert planned.status_code == 201, planned.text

    for number in range(3):
        _round(number)
    read_todo(client, headers, async_engine_fixture, date.today())
    three, first = read_todo(client, headers, async_engine_fixture, date.today())

    for number in range(3, 9):
        _round(number)
    nine, second = read_todo(client, headers, async_engine_fixture, date.today())

    for body, rounds in ((first, 3), (second, 9)):
        kinds = [item['kind'] for item in body['work_items']['items']]
        assert {kind: kinds.count(kind) for kind in set(kinds)} == {
            'produce': rounds,
            'count': rounds,
        }
    assert nine == three
