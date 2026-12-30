"""A meal holds a recipe, a product with its quantity, or a free note.

A planned product is bought, counted in the day's nutrition and taken out of stock
when it is eaten; a note is only words.
"""

from __future__ import annotations

import uuid
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

import pytest
from httpx2 import Response
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.role import Role, UserRole
from app.models.storage_location import StorageLocation
from app.models.user import User
from tests.integration._shelf import put_on_shelf, run_in_async_session

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

PLAN_URL = '/api/v1/recipes/meal-plans'
RECIPE_URL = '/api/v1/recipes'


def _uom(db: Session, symbol: str) -> uuid.UUID:
    row = db.execute(
        text('SELECT id FROM uoms WHERE symbol = :symbol'), {'symbol': symbol}
    ).fetchone()
    assert row is not None
    return uuid.UUID(str(row[0]))


def _product(
    db: Session,
    user: User,
    name: str,
    *,
    unit: str = 'pcs',
    grams_each: str | None = None,
    nutrition: dict[str, float] | None = None,
    organization_id: uuid.UUID | None = None,
) -> ProductTemplate:
    template = ProductTemplate(
        id=uuid.uuid4(),
        organization_id=organization_id or user.organization_id,
        name=name,
        uom_id=_uom(db, unit),
        weight_value=Decimal(grams_each) if grams_each else None,
        weight_uom_id=_uom(db, 'g') if grams_each else None,
        meta_data={'nutrition': nutrition} if nutrition else {},
    )
    db.add(template)
    db.commit()
    return template


def _stock(
    db: Session,
    engine: AsyncEngine,
    user: User,
    location: StorageLocation,
    template: ProductTemplate,
    quantity: str,
) -> None:
    async def _put(session: AsyncSession) -> None:
        await put_on_shelf(session, user, template, location.id, quantity)

    run_in_async_session(engine, _put)
    db.expire_all()


def _on_hand(db: Session, template: ProductTemplate) -> Decimal:
    db.expire_all()
    total = db.execute(
        text(
            'SELECT COALESCE(SUM(quantity), 0) FROM items '
            'WHERE template_id = :id AND NOT is_deleted'
        ),
        {'id': template.id},
    ).scalar_one()
    return Decimal(total)


def _plan(client: TestClient, headers: dict[str, str]) -> str:
    today = date.today()
    response = client.post(
        PLAN_URL,
        json={
            'start_date': today.isoformat(),
            'end_date': (today + timedelta(days=6)).isoformat(),
            'enabled_slots': ['LUNCH', 'DINNER'],
            'default_servings': 2,
        },
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return str(response.json()['id'])


def _add(
    client: TestClient,
    headers: dict[str, str],
    plan_id: str,
    *,
    slot: str = 'LUNCH',
    **fields: Any,
) -> Response:
    return client.post(
        f'{PLAN_URL}/{plan_id}/entries',
        json={'date': date.today().isoformat(), 'slot': slot, **fields},
        headers=headers,
    )


def _added(
    client: TestClient, headers: dict[str, str], plan_id: str, **fields: Any
) -> dict[str, Any]:
    response = _add(client, headers, plan_id, **fields)
    assert response.status_code == 201, response.text
    return dict(response.json())


def _read(client: TestClient, headers: dict[str, str], plan_id: str) -> dict[str, Any]:
    response = client.get(f'{PLAN_URL}/{plan_id}', headers=headers)
    assert response.status_code == 200, response.text
    return dict(response.json())


def _generate(client: TestClient, headers: dict[str, str], plan_id: str) -> Response:
    return client.post(f'{PLAN_URL}/{plan_id}/generate-shopping-list', headers=headers)


def _eat(
    client: TestClient, headers: dict[str, str], plan_id: str, entry_id: str
) -> Response:
    return client.post(
        f'{PLAN_URL}/{plan_id}/entries/{entry_id}/eaten', headers=headers
    )


def _recipe(
    client: TestClient, headers: dict[str, str], title: str, **ingredient: Any
) -> str:
    response = client.post(
        RECIPE_URL,
        json={
            'name': title,
            'servings': 2,
            'ingredients': [ingredient] if ingredient else [],
        },
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return str(response.json()['id'])


class TestWhatAMealHolds:
    def test_a_slot_takes_a_product_with_a_quantity(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        test_user: User,
        db_session: Session,
    ) -> None:
        yoghurt = _product(db_session, test_user, 'Yoghurt')
        plan_id = _plan(client, auth_headers)

        _added(
            client,
            auth_headers,
            plan_id,
            template_id=str(yoghurt.id),
            quantity='2',
            uom_id=str(yoghurt.uom_id),
        )

        [entry] = _read(client, auth_headers, plan_id)['entries']
        assert entry['kind'] == 'product'
        assert entry['product_name'] == 'Yoghurt'
        assert Decimal(entry['quantity']) == 2
        assert entry['uom_id'] == str(yoghurt.uom_id)
        assert entry['recipe_id'] is None
        assert entry['is_completed'] is False

    def test_a_slot_takes_a_note(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        plan_id = _plan(client, auth_headers)

        _added(client, auth_headers, plan_id, notes='  Eating out  ')

        [entry] = _read(client, auth_headers, plan_id)['entries']
        assert entry['kind'] == 'note'
        assert entry['notes'] == 'Eating out'
        assert entry['recipe_id'] is None
        assert entry['template_id'] is None

    @pytest.mark.parametrize(
        'fields',
        [
            {},
            {'notes': '   '},
            {'template': True},
            {'template': True, 'quantity': '0'},
            {'template': True, 'quantity': '1', 'recipe': True},
            {'recipe': True, 'quantity': '1'},
        ],
        ids=[
            'nothing',
            'blank note',
            'product without quantity',
            'no quantity to speak of',
            'recipe and product',
            'recipe with a quantity',
        ],
    )
    def test_a_meal_is_one_thing(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        test_user: User,
        db_session: Session,
        fields: dict[str, Any],
    ) -> None:
        body = dict(fields)
        if body.pop('template', False):
            body['template_id'] = str(_product(db_session, test_user, 'Kefir').id)
        if body.pop('recipe', False):
            body['recipe_id'] = _recipe(client, auth_headers, 'Soup')
        plan_id = _plan(client, auth_headers)

        response = _add(client, auth_headers, plan_id, **body)

        assert response.status_code in (400, 422), response.text
        assert _read(client, auth_headers, plan_id)['entries'] == []

    def test_another_organizations_product_cannot_be_planned(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        test_user: User,
        db_session: Session,
    ) -> None:
        other = Organization(name='Neighbours')
        db_session.add(other)
        db_session.commit()
        theirs = _product(
            db_session, test_user, 'Their cheese', organization_id=other.id
        )
        plan_id = _plan(client, auth_headers)

        response = _add(
            client,
            auth_headers,
            plan_id,
            template_id=str(theirs.id),
            quantity='1',
        )

        assert response.status_code == 404, response.text

    def test_a_note_stays_a_note(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        plan_id = _plan(client, auth_headers)
        note = _added(client, auth_headers, plan_id, notes='Leftovers')
        url = f'{PLAN_URL}/{plan_id}/entries/{note["id"]}'

        blanked = client.put(url, json={'notes': ' '}, headers=auth_headers)
        recast = client.put(
            url,
            json={'recipe_id': _recipe(client, auth_headers, 'Stew')},
            headers=auth_headers,
        )
        moved = client.put(url, json={'slot': 'DINNER'}, headers=auth_headers)

        assert blanked.status_code == 400, blanked.text
        assert recast.status_code == 400, recast.text
        assert moved.status_code == 200, moved.text
        assert moved.json()['slot'] == 'DINNER'
        assert moved.json()['notes'] == 'Leftovers'

    def test_copying_a_week_carries_products_and_notes_not_what_was_eaten(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        test_user: User,
        test_storage_location: StorageLocation,
        db_session: Session,
        async_engine_fixture: AsyncEngine,
    ) -> None:
        yoghurt = _product(db_session, test_user, 'Yoghurt')
        _stock(
            db_session,
            async_engine_fixture,
            test_user,
            test_storage_location,
            yoghurt,
            '5',
        )
        plan_id = _plan(client, auth_headers)
        planned = _added(
            client, auth_headers, plan_id, template_id=str(yoghurt.id), quantity='2'
        )
        _added(client, auth_headers, plan_id, slot='DINNER', notes='Guests')
        assert _eat(client, auth_headers, plan_id, planned['id']).status_code == 200
        next_week = date.today() + timedelta(days=7)

        response = client.post(
            f'{PLAN_URL}/{plan_id}/copy-to',
            json={
                'start_date': next_week.isoformat(),
                'end_date': (next_week + timedelta(days=6)).isoformat(),
            },
            headers=auth_headers,
        )

        assert response.status_code == 200, response.text
        copies = {e['kind']: e for e in response.json()['plan']['entries']}
        assert copies['product']['product_name'] == 'Yoghurt'
        assert Decimal(copies['product']['quantity']) == 2
        assert copies['product']['is_completed'] is False
        assert copies['note']['notes'] == 'Guests'

    def test_saving_the_meals_again_keeps_what_was_eaten(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        test_user: User,
        test_storage_location: StorageLocation,
        db_session: Session,
        async_engine_fixture: AsyncEngine,
    ) -> None:
        yoghurt = _product(db_session, test_user, 'Yoghurt')
        _stock(
            db_session,
            async_engine_fixture,
            test_user,
            test_storage_location,
            yoghurt,
            '5',
        )
        plan_id = _plan(client, auth_headers)
        planned = _added(
            client, auth_headers, plan_id, template_id=str(yoghurt.id), quantity='2'
        )
        assert _eat(client, auth_headers, plan_id, planned['id']).status_code == 200
        same_meal = {
            'date': date.today().isoformat(),
            'slot': 'LUNCH',
            'template_id': str(yoghurt.id),
            'quantity': '2',
        }

        response = client.post(
            f'{PLAN_URL}/{plan_id}/entries/bulk',
            json={'entries': [same_meal, same_meal]},
            headers=auth_headers,
        )

        assert response.status_code == 200, response.text
        eaten = sorted(e['is_completed'] for e in response.json()['entries'])
        assert eaten == [False, True]

    def test_a_note_does_not_hide_the_suggestions_of_its_day(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        _recipe(client, auth_headers, 'Risotto')
        plan_id = _plan(client, auth_headers)
        _added(client, auth_headers, plan_id, notes='Guests')

        response = client.get(
            f'{PLAN_URL}/suggestions',
            params={
                'date': date.today().isoformat(),
                'slot': 'DINNER',
                'plan_id': plan_id,
            },
            headers=auth_headers,
        )

        assert response.status_code == 200, response.text
        assert [r['name'] for r in response.json()] == ['Risotto']


class TestProductsOnTheShoppingList:
    def test_a_product_not_at_home_is_bought_and_a_note_is_not(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        test_user: User,
        db_session: Session,
    ) -> None:
        tortilla = _product(db_session, test_user, 'Tortillas')
        plan_id = _plan(client, auth_headers)
        _added(
            client, auth_headers, plan_id, template_id=str(tortilla.id), quantity='3'
        )
        _added(client, auth_headers, plan_id, slot='DINNER', notes='Takeaway')

        response = _generate(client, auth_headers, plan_id)

        assert response.status_code == 200, response.text
        [line] = response.json()['items']
        assert line['name'] == 'Tortillas'
        assert Decimal(line['quantity']) == 3
        assert response.json()['total_ingredients'] == 1

    def test_only_what_the_shelf_lacks_is_bought(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        test_user: User,
        test_storage_location: StorageLocation,
        db_session: Session,
        async_engine_fixture: AsyncEngine,
    ) -> None:
        yoghurt = _product(db_session, test_user, 'Yoghurt')
        _stock(
            db_session,
            async_engine_fixture,
            test_user,
            test_storage_location,
            yoghurt,
            '6',
        )
        plan_id = _plan(client, auth_headers)
        _added(client, auth_headers, plan_id, template_id=str(yoghurt.id), quantity='8')

        response = _generate(client, auth_headers, plan_id)

        assert response.status_code == 200, response.text
        [line] = response.json()['items']
        assert Decimal(line['quantity']) == 2

    def test_a_product_and_a_recipe_of_the_same_goods_share_a_line(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        test_user: User,
        db_session: Session,
    ) -> None:
        eggs = _product(db_session, test_user, 'Eggs')
        recipe_id = _recipe(
            client,
            auth_headers,
            'Omelette',
            name='Free-range eggs',
            template_id=str(eggs.id),
            quantity='4',
            uom_id=str(eggs.uom_id),
        )
        plan_id = _plan(client, auth_headers)
        _added(client, auth_headers, plan_id, template_id=str(eggs.id), quantity='2')
        _added(client, auth_headers, plan_id, slot='DINNER', recipe_id=recipe_id)

        response = _generate(client, auth_headers, plan_id)

        assert response.status_code == 200, response.text
        [line] = response.json()['items']
        assert line['name'] == 'Free-range eggs'
        assert Decimal(line['quantity']) == 6

    def test_notes_alone_make_no_list(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        plan_id = _plan(client, auth_headers)
        _added(client, auth_headers, plan_id, notes='Takeaway')

        response = _generate(client, auth_headers, plan_id)

        assert response.status_code == 400, response.text
        assert response.json()['detail']['code'] == 'MEAL_PLAN_EMPTY'

    def test_a_product_planned_after_the_list_is_said_to_be_missing_from_it(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        test_user: User,
        db_session: Session,
    ) -> None:
        bread = _product(db_session, test_user, 'Bread')
        plan_id = _plan(client, auth_headers)
        planned = {'template_id': str(bread.id), 'quantity': '1'}
        _added(client, auth_headers, plan_id, **planned)
        assert _generate(client, auth_headers, plan_id).status_code == 200

        _added(client, auth_headers, plan_id, slot='DINNER', notes='Guests')
        after_a_note = _read(client, auth_headers, plan_id)
        _added(client, auth_headers, plan_id, slot='DINNER', **planned)
        after_a_product = _read(client, auth_headers, plan_id)

        assert after_a_note['meals_added_since_list'] is False
        assert after_a_product['meals_added_since_list'] is True


class TestNutrition:
    def test_a_day_counts_the_whole_planned_quantity_of_a_product(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        test_user: User,
        db_session: Session,
    ) -> None:
        yoghurt = _product(
            db_session,
            test_user,
            'Yoghurt',
            grams_each='150',
            nutrition={
                'calories_kcal': 60,
                'protein_g': 4,
                'fat_g': 2,
                'carbs_g': 6,
            },
        )
        plan_id = _plan(client, auth_headers)
        _added(client, auth_headers, plan_id, template_id=str(yoghurt.id), quantity='2')
        _added(client, auth_headers, plan_id, slot='DINNER', notes='Takeaway')

        [day] = _read(client, auth_headers, plan_id)['daily_nutrition_summary']

        assert day['calories_kcal'] == 180
        assert day['protein_g'] == 12
        assert day['coverage'] == 1.0

    def test_a_note_alone_is_not_a_day_of_figures(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        plan_id = _plan(client, auth_headers)
        _added(client, auth_headers, plan_id, notes='Takeaway')

        assert _read(client, auth_headers, plan_id)['daily_nutrition_summary'] == []


class TestEating:
    def test_eating_a_planned_product_takes_it_out_of_stock_once(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        test_user: User,
        test_storage_location: StorageLocation,
        db_session: Session,
        async_engine_fixture: AsyncEngine,
    ) -> None:
        flour = _product(db_session, test_user, 'Flour', unit='kg')
        _stock(
            db_session,
            async_engine_fixture,
            test_user,
            test_storage_location,
            flour,
            '2',
        )
        plan_id = _plan(client, auth_headers)
        planned = _added(
            client,
            auth_headers,
            plan_id,
            template_id=str(flour.id),
            quantity='500',
            uom_id=str(_uom(db_session, 'g')),
        )

        first = _eat(client, auth_headers, plan_id, planned['id'])
        second = _eat(client, auth_headers, plan_id, planned['id'])

        assert first.status_code == 200, first.text
        assert first.json()['is_completed'] is True
        assert second.status_code == 400, second.text
        assert _on_hand(db_session, flour) == Decimal('1.5')
        taken = db_session.execute(
            text(
                'SELECT COUNT(*) FROM stock_moves '
                "WHERE reference_type = 'meal_plan' AND reference_id = :entry"
            ),
            {'entry': planned['id']},
        ).scalar_one()
        assert taken == 1
        [journalled] = db_session.execute(
            text(
                'SELECT action, target_type, snapshot FROM audit_log '
                "WHERE meta_data->>'meal_plan_entry_id' = :entry"
            ),
            {'entry': planned['id']},
        ).all()
        assert (journalled.action, journalled.target_type) == (
            'QUANTITY_CHANGE',
            'item',
        )
        assert Decimal(journalled.snapshot['after']['quantity']) == Decimal('1.5')

    def test_more_than_is_at_home_is_refused_and_nothing_moves(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        test_user: User,
        test_storage_location: StorageLocation,
        db_session: Session,
        async_engine_fixture: AsyncEngine,
    ) -> None:
        yoghurt = _product(db_session, test_user, 'Yoghurt')
        _stock(
            db_session,
            async_engine_fixture,
            test_user,
            test_storage_location,
            yoghurt,
            '1',
        )
        plan_id = _plan(client, auth_headers)
        planned = _added(
            client, auth_headers, plan_id, template_id=str(yoghurt.id), quantity='2'
        )

        response = _eat(client, auth_headers, plan_id, planned['id'])

        assert response.status_code == 400, response.text
        assert _on_hand(db_session, yoghurt) == 1
        [entry] = _read(client, auth_headers, plan_id)['entries']
        assert entry['is_completed'] is False

    def test_an_eaten_product_is_not_bought_again(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        test_user: User,
        test_storage_location: StorageLocation,
        db_session: Session,
        async_engine_fixture: AsyncEngine,
    ) -> None:
        yoghurt = _product(db_session, test_user, 'Yoghurt')
        bread = _product(db_session, test_user, 'Bread')
        _stock(
            db_session,
            async_engine_fixture,
            test_user,
            test_storage_location,
            yoghurt,
            '2',
        )
        plan_id = _plan(client, auth_headers)
        eaten = _added(
            client, auth_headers, plan_id, template_id=str(yoghurt.id), quantity='2'
        )
        _added(
            client,
            auth_headers,
            plan_id,
            slot='DINNER',
            template_id=str(bread.id),
            quantity='1',
        )
        assert _eat(client, auth_headers, plan_id, eaten['id']).status_code == 200

        response = _generate(client, auth_headers, plan_id)

        assert response.status_code == 200, response.text
        assert [i['name'] for i in response.json()['items']] == ['Bread']

    def test_an_amount_the_stock_unit_cannot_record_is_not_planned(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        test_user: User,
        db_session: Session,
    ) -> None:
        flour = _product(db_session, test_user, 'Flour', unit='kg')
        plan_id = _plan(client, auth_headers)

        response = _add(
            client,
            auth_headers,
            plan_id,
            template_id=str(flour.id),
            quantity='0.4',
            uom_id=str(_uom(db_session, 'g')),
        )

        assert response.status_code == 400, response.text
        assert response.json()['detail']['code'] == (
            'UOM_QUANTITY_TOO_MANY_DECIMAL_PLACES'
        )
        assert _read(client, auth_headers, plan_id)['entries'] == []

    def test_a_meal_that_would_take_nothing_from_stock_is_not_marked_eaten(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        test_user: User,
        test_storage_location: StorageLocation,
        db_session: Session,
        async_engine_fixture: AsyncEngine,
    ) -> None:
        flour = _product(db_session, test_user, 'Flour', unit='kg')
        _stock(
            db_session,
            async_engine_fixture,
            test_user,
            test_storage_location,
            flour,
            '2',
        )
        plan_id = _plan(client, auth_headers)
        planned = _added(
            client,
            auth_headers,
            plan_id,
            template_id=str(flour.id),
            quantity='500',
            uom_id=str(_uom(db_session, 'g')),
        )
        # A stored entry can hold less than the unit records: the product's
        # stock unit may change after the meal is planned.
        db_session.execute(
            text('UPDATE meal_plan_entries SET quantity = 0.4 WHERE id = :id'),
            {'id': planned['id']},
        )
        db_session.commit()

        response = _eat(client, auth_headers, plan_id, planned['id'])

        assert response.status_code == 400, response.text
        assert response.json()['detail']['code'] == (
            'UOM_QUANTITY_TOO_MANY_DECIMAL_PLACES'
        )
        assert _on_hand(db_session, flour) == 2
        [entry] = _read(client, auth_headers, plan_id)['entries']
        assert entry['is_completed'] is False

    def test_only_a_product_is_eaten(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        plan_id = _plan(client, auth_headers)
        note = _added(client, auth_headers, plan_id, notes='Guests')

        response = _eat(client, auth_headers, plan_id, note['id'])

        assert response.status_code == 400, response.text

    def test_planning_alone_does_not_allow_taking_stock(
        self, client: TestClient, db_session: Session
    ) -> None:
        helper = ModuleTestHelper(db_session)
        org = helper.create_org(
            'Planners', ['core', 'items', 'categories', 'locations', 'recipes']
        )
        planner = helper.create_user(org, email='planner@example.com', role='viewer')
        role = Role(
            organization_id=org.id,
            name='Planner',
            permissions=['recipes:read', 'recipes:write'],
        )
        db_session.add(role)
        db_session.flush()
        db_session.add(UserRole(user_id=planner.id, role_id=role.id))
        db_session.commit()
        headers = helper.get_auth_headers(planner)
        plan_id = _plan(client, headers)
        note = _added(client, headers, plan_id, notes='Guests')

        response = _eat(client, headers, plan_id, note['id'])

        assert response.status_code == 403, response.text
