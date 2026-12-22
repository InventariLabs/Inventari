"""What the plan and the recipe say about a picking that is open or took nothing."""

from __future__ import annotations

import uuid
from datetime import date, timedelta
from typing import Any

import pytest
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.models.user import User
from app.modules.recipes.models import PickingSession

pytestmark = pytest.mark.usefixtures('frozen_clock')

PLAN_URL = '/api/v1/recipes/meal-plans'
RECIPE_URL = '/api/v1/recipes'


def _plan_with_the_recipe_twice_today(
    client: TestClient, headers: dict[str, str]
) -> tuple[str, str, str, str]:
    """A plan holding one recipe at lunch and at dinner today."""
    today = date.today()
    plan_id = client.post(
        PLAN_URL,
        json={
            'start_date': today.isoformat(),
            'end_date': (today + timedelta(days=6)).isoformat(),
            'enabled_slots': ['LUNCH', 'DINNER'],
        },
        headers=headers,
    ).json()['id']
    recipe_id = client.post(
        RECIPE_URL,
        json={
            'name': 'Scrambled eggs',
            'servings': 2,
            'ingredients': [{'name': 'Eggs', 'quantity': 4}],
        },
        headers=headers,
    ).json()['id']
    entries = [
        client.post(
            f'{PLAN_URL}/{plan_id}/entries',
            json={'date': today.isoformat(), 'slot': slot, 'recipe_id': recipe_id},
            headers=headers,
        ).json()['id']
        for slot in ('LUNCH', 'DINNER')
    ]
    return plan_id, recipe_id, entries[0], entries[1]


def _start(
    client: TestClient,
    headers: dict[str, str],
    recipe_id: str,
    entry_id: str | None = None,
) -> str:
    response = client.post(
        f'{RECIPE_URL}/{recipe_id}/picking/start',
        json={'servings': 2, 'meal_plan_entry_id': entry_id},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return str(response.json()['picking_session_id'])


def _entries(
    client: TestClient, headers: dict[str, str], plan_id: str
) -> dict[str, dict[str, Any]]:
    plan = client.get(f'{PLAN_URL}/{plan_id}', headers=headers).json()
    return {entry['id']: entry for entry in plan['entries']}


@pytest.mark.integration
class TestAPickingThatTookNothing:
    def test_finishing_it_cooks_nothing(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
    ) -> None:
        plan_id, recipe_id, lunch, _ = _plan_with_the_recipe_twice_today(
            client, auth_headers
        )
        session_id = _start(client, auth_headers, recipe_id, lunch)

        response = client.post(
            f'{RECIPE_URL}/{recipe_id}/picking/{session_id}/complete',
            headers=auth_headers,
        )

        assert response.status_code == 200, response.text
        assert response.json()['status'] == 'cancelled'
        entry = _entries(client, auth_headers, plan_id)[lunch]
        assert entry['is_completed'] is False
        assert entry['picking_open'] is False
        history = client.get(f'{RECIPE_URL}/{recipe_id}/history', headers=auth_headers)
        assert history.json()['items'] == []
        session = db_session.get(PickingSession, uuid.UUID(session_id))
        assert session is not None
        assert session.status == 'cancelled'


@pytest.mark.integration
class TestAnOpenPicking:
    def test_the_card_it_was_started_from_says_so_and_so_does_the_recipe(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        plan_id, recipe_id, lunch, dinner = _plan_with_the_recipe_twice_today(
            client, auth_headers
        )
        recipe_url = f'{RECIPE_URL}/{recipe_id}'
        before = client.get(recipe_url, headers=auth_headers).json()
        assert before['picking_open'] is False

        session_id = _start(client, auth_headers, recipe_id, dinner)

        entries = _entries(client, auth_headers, plan_id)
        assert entries[dinner]['picking_open'] is True
        assert entries[lunch]['picking_open'] is False
        assert client.get(recipe_url, headers=auth_headers).json()['picking_open']

        client.delete(f'{recipe_url}/picking/{session_id}', headers=auth_headers)

        assert not _entries(client, auth_headers, plan_id)[dinner]['picking_open']
        assert not client.get(recipe_url, headers=auth_headers).json()['picking_open']

    def test_one_started_from_the_recipe_marks_the_first_meal_of_the_day(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        plan_id, recipe_id, lunch, dinner = _plan_with_the_recipe_twice_today(
            client, auth_headers
        )

        _start(client, auth_headers, recipe_id)

        entries = _entries(client, auth_headers, plan_id)
        assert entries[lunch]['picking_open'] is True
        assert entries[dinner]['picking_open'] is False

    def test_it_skips_a_meal_already_cooked_that_day(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_user: User,
    ) -> None:
        plan_id, recipe_id, lunch, dinner = _plan_with_the_recipe_twice_today(
            client, auth_headers
        )
        client.post(f'{RECIPE_URL}/{recipe_id}/history', json={}, headers=auth_headers)

        _start(client, auth_headers, recipe_id)

        entries = _entries(client, auth_headers, plan_id)
        assert entries[lunch]['is_completed'] is True
        assert entries[lunch]['picking_open'] is False
        assert entries[dinner]['picking_open'] is True
