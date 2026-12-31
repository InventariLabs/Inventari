"""A recipe short of something proposes what somebody named as standing in for it."""

from __future__ import annotations

import uuid
from datetime import date
from decimal import Decimal
from typing import Any

import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.recipes.models.extras import UnitConversion
from app.seed_profiles._uom_data import (
    UOM_CATEGORIES_HOUSEHOLD,
    UOM_UNITS_HOUSEHOLD,
    UOM_UNITS_US_KITCHEN,
)
from app.seed_profiles.base import seed_uom
from tests.integration._shelf import put_on_shelf, run_in_async_session

RECIPE_URL = '/api/v1/recipes'

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


class Kitchen:
    """One organization's catalogue, shelf and recipes, driven through the API."""

    def __init__(
        self,
        client: TestClient,
        headers: dict[str, str],
        db: Session,
        user: User,
        location: StorageLocation,
        engine: AsyncEngine,
    ) -> None:
        self.client = client
        self.headers = headers
        self.db = db
        self.user = user
        self.location = location
        self.engine = engine

    def uom(self, symbol: str) -> str:
        return str(
            self.db.execute(
                text('SELECT id FROM uoms WHERE symbol = :s'), {'s': symbol}
            ).scalar_one()
        )

    def product(self, name: str, *, at_home: str | None = None, unit: str = 'g') -> str:
        template = ProductTemplate(
            id=uuid.uuid4(),
            organization_id=self.user.organization_id,
            name=name,
            uom_id=uuid.UUID(self.uom(unit)),
        )
        self.db.add(template)
        self.db.commit()
        if at_home is not None:
            run_in_async_session(
                self.engine,
                lambda session: put_on_shelf(
                    session,
                    self.user,
                    template,
                    self.location.id,
                    Decimal(at_home),
                ),
            )
        return str(template.id)

    def recipe(
        self, *lines: tuple[str, str] | tuple[str, str, str], unit: str = 'g'
    ) -> Recipe:
        """A recipe asking for *lines* of (name, quantity[, product id])."""
        asked_in = self.uom(unit)
        created = self.client.post(
            RECIPE_URL,
            json={
                'name': f'Stew {uuid.uuid4().hex[:6]}',
                'servings': 1,
                'instructions': 'Mix.',
                'ingredients': [
                    {
                        'name': line[0],
                        'quantity': line[1],
                        'uom_id': asked_in,
                        'template_id': line[2] if len(line) > 2 else None,
                    }
                    for line in lines
                ],
            },
            headers=self.headers,
        )
        assert created.status_code == 201, created.text
        body = created.json()
        return Recipe(self, body['id'], [i['id'] for i in body['ingredients']])


class Recipe:
    def __init__(self, kitchen: Kitchen, id: str, lines: list[str]) -> None:
        self.kitchen = kitchen
        self.id = id
        self.url = f'{RECIPE_URL}/{id}'
        self.lines = lines

    def _call(self, method: str, path: str, **body: Any) -> Any:
        return self.kitchen.client.request(
            method,
            f'{self.url}{path}',
            headers=self.kitchen.headers,
            json=body if method in ('POST', 'PUT') else None,
        )

    def name(self, product: str, line: int = 0) -> None:
        answer = self._call(
            'POST',
            f'/ingredients/{self.lines[line]}/substitutes',
            template_id=product,
        )
        assert answer.status_code == 204, answer.text

    def use(self, product: str, line: int = 0) -> None:
        answer = self._call(
            'PUT', f'/ingredients/{self.lines[line]}/substitute', template_id=product
        )
        assert answer.status_code == 204, answer.text

    def undo(self, line: int = 0) -> None:
        answer = self._call('DELETE', f'/ingredients/{self.lines[line]}/substitute')
        assert answer.status_code == 204, answer.text

    def remove(self, product: str, line: int = 0) -> int:
        answer = self._call(
            'DELETE', f'/ingredients/{self.lines[line]}/substitutes/{product}'
        )
        return int(answer.status_code)

    def availability(self, line: int = 0) -> dict[str, Any]:
        answer = self._call('GET', '/availability')
        assert answer.status_code == 200, answer.text
        found: dict[str, Any] = answer.json()['ingredients'][line]
        return found

    def proposed(self, line: int = 0) -> list[tuple[str, bool]]:
        return [
            (each['name'], each['at_home'])
            for each in self.availability(line)['substitutes']
        ]

    def shopping(self, **data: Any) -> dict[str, Decimal]:
        """Put what is missing on a new list and read it: name to quantity."""
        added = self._call('POST', '/add-to-shopping-list', servings=1, **data)
        assert added.status_code == 200, added.text
        items = self.kitchen.client.get(
            f'/api/v1/shopping-lists/{added.json()["shopping_list_id"]}/items',
            headers=self.kitchen.headers,
        )
        return {i['name']: Decimal(str(i['quantity'])) for i in items.json()['items']}

    def start_picking(self) -> dict[str, Any]:
        started = self._call('POST', '/picking/start')
        assert started.status_code in (200, 201), started.text
        body: dict[str, Any] = started.json()
        return body

    def pick(self, session: str, item: str) -> dict[str, Any]:
        picked = self._call('POST', f'/picking/{session}/scan', item_id=item)
        assert picked.status_code == 200, picked.text
        body: dict[str, Any] = picked.json()
        return body

    def complete(self, session: str) -> None:
        done = self._call('POST', f'/picking/{session}/complete')
        assert done.status_code == 200, done.text


@pytest.fixture
def kitchen(
    client: TestClient,
    auth_headers: dict[str, str],
    db_session: Session,
    test_user: User,
    test_storage_location: StorageLocation,
    async_engine_fixture: AsyncEngine,
) -> Kitchen:
    return Kitchen(
        client,
        auth_headers,
        db_session,
        test_user,
        test_storage_location,
        async_engine_fixture,
    )


def test_a_named_substitute_is_proposed_in_every_recipe_that_lacks_the_goods(
    kitchen: Kitchen,
) -> None:
    chicken = kitchen.product('Chicken broth', at_home='1000')
    vegetable = kitchen.product('Vegetable broth')
    stew = kitchen.recipe(('Dashi', '300'))
    soup = kitchen.recipe(('dashi', '100'))
    assert stew.proposed() == []

    stew.name(vegetable)
    stew.name(chicken)
    stew.name(chicken)

    assert soup.proposed() == [('Chicken broth', True), ('Vegetable broth', False)]
    at_home = soup.availability()['substitutes'][0]
    assert at_home['available_quantity'] == 1000
    assert at_home['uom_symbol'] == 'g'
    assert at_home['location'] == kitchen.location.name
    # Naming chooses nothing.
    assert soup.availability()['status'] == 'missing'


def test_a_pair_holds_both_ways_and_is_not_chained(kitchen: Kitchen) -> None:
    butter = kitchen.product('Butter')
    margarine = kitchen.product('Margarine')
    lard = kitchen.product('Lard', at_home='500')
    kitchen.recipe(('Butter', '100', butter)).name(margarine)
    kitchen.recipe(('Margarine', '100', margarine)).name(lard)

    assert kitchen.recipe(('Butter', '50', butter)).proposed() == [('Margarine', False)]
    assert kitchen.recipe(('Baking fat', '50', margarine)).proposed() == [
        ('Lard', True),
        ('Butter', False),
    ]


def test_an_ingredient_is_not_its_own_substitute(kitchen: Kitchen) -> None:
    butter = kitchen.product('Butter')
    stew = kitchen.recipe(('Butter', '100'))

    refused = stew._call(
        'POST', f'/ingredients/{stew.lines[0]}/substitutes', template_id=butter
    )

    assert refused.status_code == 400, refused.text
    assert refused.json()['detail']['code'] == 'SUBSTITUTE_SAME_PRODUCT'


def test_a_used_substitute_stands_for_the_line_until_it_is_undone(
    kitchen: Kitchen,
) -> None:
    chicken = kitchen.product('Chicken broth', at_home='1000')
    stew = kitchen.recipe(('Dashi', '300'), ('Mirin', '40'))
    stew.name(chicken)

    stew.use(chicken)

    line = stew.availability()
    assert (line['status'], line['name']) == ('available', 'Dashi')
    assert line['substitute'] == {'template_id': chicken, 'name': 'Chicken broth'}
    assert line['substitutes'] == []
    assert stew.shopping() == {'Mirin': Decimal('40')}
    saved = kitchen.client.get(stew.url, headers=kitchen.headers).json()
    assert [(i['name'], i['template_id']) for i in saved['ingredients']][0] == (
        'Dashi',
        None,
    )

    stew.undo()

    assert stew.availability()['status'] == 'missing'
    assert stew.availability()['substitute'] is None


def test_only_a_named_substitute_can_be_used_or_bought(kitchen: Kitchen) -> None:
    chicken = kitchen.product('Chicken broth', at_home='1000')
    stew = kitchen.recipe(('Dashi', '300'))
    line = stew.lines[0]

    used = stew._call('PUT', f'/ingredients/{line}/substitute', template_id=chicken)
    bought = stew._call(
        'POST',
        '/add-to-shopping-list',
        servings=1,
        ingredient_id=line,
        substitute_template_id=chicken,
    )

    assert (used.status_code, bought.status_code) == (404, 404)


@pytest.mark.parametrize(
    ('unit', 'held', 'status', 'short'),
    [('g', '100', 'insufficient', 200), ('pcs', '2', 'incomparable', None)],
)
def test_a_substitute_is_measured_one_for_one(
    kitchen: Kitchen, unit: str, held: str, status: str, short: int | None
) -> None:
    broth = kitchen.product('Chicken broth', at_home=held, unit=unit)
    stew = kitchen.recipe(('Dashi', '300'))
    stew.name(broth)

    stew.use(broth)

    line = stew.availability()
    assert (line['status'], line['short_quantity']) == (status, short)


def test_a_substitute_is_bought_in_place_of_the_ingredient(kitchen: Kitchen) -> None:
    vegetable = kitchen.product('Vegetable broth')
    stew = kitchen.recipe(('Dashi', '300'), ('Dashi', '100'), ('Mirin', '40'))
    stew.name(vegetable)

    listed = stew.shopping(
        ingredient_id=stew.lines[0], substitute_template_id=vegetable
    )

    assert listed == {'Vegetable broth': Decimal('300')}
    # Buying it chose nothing.
    assert stew.availability()['substitute'] is None


def test_taking_from_stock_takes_the_substitute_and_ends_the_choice(
    kitchen: Kitchen,
) -> None:
    chicken = kitchen.product('Chicken broth', at_home='1000')
    stew = kitchen.recipe(('Dashi', '300'))
    stew.name(chicken)
    stew.use(chicken)

    session = stew.start_picking()
    (row,) = session['items_to_pick']
    assert row['status'] == 'pending'
    assert row['substitute_name'] == 'Chicken broth'
    picked = stew.pick(session['picking_session_id'], row['recommended_item_id'])
    stew.complete(session['picking_session_id'])

    assert picked['status'] == 'picked', picked
    left = kitchen.client.get(
        f'/api/v1/items/{row["recommended_item_id"]}', headers=kitchen.headers
    ).json()
    assert Decimal(str(left['quantity'])) == Decimal('700')
    assert stew.availability()['substitute'] is None


def test_a_recorded_cook_ends_the_choice(kitchen: Kitchen) -> None:
    chicken = kitchen.product('Chicken broth', at_home='1000')
    stew = kitchen.recipe(('Dashi', '300'))
    stew.name(chicken)
    stew.use(chicken)

    cooked = stew._call('POST', '/history', servings=1)

    assert cooked.status_code in (200, 201), cooked.text
    assert stew.availability()['substitute'] is None


def test_a_removed_substitute_is_proposed_in_no_recipe(kitchen: Kitchen) -> None:
    butter = kitchen.product('Butter')
    margarine = kitchen.product('Margarine')
    lard = kitchen.product('Lard')
    stew = kitchen.recipe(('Butter', '100', butter))
    stew.name(margarine)
    stew.name(lard)
    other_way = kitchen.recipe(('Margarine', '100', margarine))
    # The same pair once more, under the other name the line may carry.
    kitchen.recipe(('Fat', '100', butter)).name(margarine)

    assert stew.remove(margarine) == 204

    assert stew.proposed() == [('Lard', False)]
    assert kitchen.recipe(('butter', '50')).proposed() == [('Lard', False)]
    assert other_way.proposed() == []


def test_a_substitute_is_removed_from_the_line_on_its_other_side(
    kitchen: Kitchen,
) -> None:
    butter = kitchen.product('Butter')
    margarine = kitchen.product('Margarine')
    stew = kitchen.recipe(('Butter', '100', butter))
    stew.name(margarine)

    assert kitchen.recipe(('Margarine', '100', margarine)).remove(butter) == 204

    assert stew.proposed() == []
    assert _pairs(kitchen) == 0


def test_a_removed_substitutes_choice_does_not_return_with_its_name(
    kitchen: Kitchen,
) -> None:
    chicken = kitchen.product('Chicken broth', at_home='1000')
    vegetable = kitchen.product('Vegetable broth', at_home='1000')
    stew = kitchen.recipe(('Dashi', '300'))
    soup = kitchen.recipe(('Fish stock', '300'))
    stew.name(chicken)
    stew.use(chicken)
    soup.name(vegetable)
    soup.use(vegetable)

    assert stew.remove(chicken) == 204
    assert stew.availability()['status'] == 'missing'
    stew.name(chicken)

    assert stew.availability()['substitute'] is None
    assert soup.availability()['substitute']['template_id'] == vegetable


def test_removing_what_was_never_named_is_not_found(kitchen: Kitchen) -> None:
    chicken = kitchen.product('Chicken broth')
    stew = kitchen.recipe(('Dashi', '300'))

    assert stew.remove(chicken) == 404


def test_a_line_rewritten_to_ask_for_something_else_drops_the_choice(
    kitchen: Kitchen,
) -> None:
    chicken = kitchen.product('Chicken broth', at_home='1000')
    stew = kitchen.recipe(('Dashi', '300'))
    stew.name(chicken)
    stew.use(chicken)
    saved = kitchen.client.get(stew.url, headers=kitchen.headers).json()

    rewritten = kitchen.client.put(
        stew.url,
        headers=kitchen.headers,
        json={
            'ingredients': [
                {
                    'id': stew.lines[0],
                    'name': 'Wine',
                    'quantity': 300,
                    'uom_id': saved['ingredients'][0]['uom_id'],
                }
            ]
        },
    )

    assert rewritten.status_code == 200, rewritten.text
    assert stew.availability()['substitute'] is None


def _shop_from_a_plan(kitchen: Kitchen, recipe: Recipe) -> dict[str, Decimal]:
    """Plan *recipe* for today, make the plan's list and read it: name to quantity."""
    today = date.today().isoformat()
    plans = f'{RECIPE_URL}/meal-plans'
    plan = kitchen.client.post(
        plans,
        json={
            'start_date': today,
            'end_date': today,
            'enabled_slots': ['LUNCH'],
            'default_servings': 1,
        },
        headers=kitchen.headers,
    )
    assert plan.status_code == 201, plan.text
    plan_url = f'{plans}/{plan.json()["id"]}'
    entry = kitchen.client.post(
        f'{plan_url}/entries',
        json={'date': today, 'slot': 'LUNCH', 'recipe_id': recipe.id, 'order': 0},
        headers=kitchen.headers,
    )
    assert entry.status_code == 201, entry.text
    made = kitchen.client.post(
        f'{plan_url}/generate-shopping-list', headers=kitchen.headers
    )
    assert made.status_code == 200, made.text
    return {i['name']: Decimal(str(i['quantity'])) for i in made.json()['items']}


def test_a_meal_plans_list_buys_the_chosen_substitute(kitchen: Kitchen) -> None:
    vegetable = kitchen.product('Vegetable broth', at_home='100')
    stew = kitchen.recipe(('Dashi', '300'))
    stew.name(vegetable)
    assert _shop_from_a_plan(kitchen, stew) == {'Dashi': Decimal('300')}

    stew.use(vegetable)

    assert _shop_from_a_plan(kitchen, stew) == {'Vegetable broth': Decimal('200')}


def test_a_meal_plan_weighs_a_substitute_in_the_lines_household_measure(
    kitchen: Kitchen,
) -> None:
    seed_uom(
        kitchen.db,
        units=[*UOM_UNITS_US_KITCHEN, *UOM_UNITS_HOUSEHOLD],
        categories=UOM_CATEGORIES_HOUSEHOLD,
        commit=False,
    )
    kitchen.db.add(
        UnitConversion(
            organization_id=kitchen.user.organization_id,
            lang='en',
            ingredient_key='flour',
            ingredient_name='flour',
            source_unit='tbsp',
            metric_quantity=Decimal('8'),
            metric_unit='g',
        )
    )
    kitchen.db.commit()
    rye = kitchen.product('Rye meal', at_home='100')
    bread = kitchen.recipe(('flour', '2'), unit='tbsp')
    bread.name(rye)
    bread.use(rye)

    assert _shop_from_a_plan(kitchen, bread) == {}


def _merge(kitchen: Kitchen, kept: str, merged: str) -> None:
    answer = kitchen.client.post(
        f'/api/v1/items/product-templates/{kept}/merge',
        json={'merged_template_id': merged},
        headers=kitchen.headers,
    )
    assert answer.status_code == 200, answer.text


def _pairs(kitchen: Kitchen) -> int:
    return int(
        kitchen.db.execute(text('SELECT count(*) FROM recipe_substitutes')).scalar_one()
    )


def test_merging_two_products_leaves_no_pair_of_one_with_itself(
    kitchen: Kitchen,
) -> None:
    butter = kitchen.product('Butter')
    margarine = kitchen.product('Margarine')
    lard = kitchen.product('Lard')
    linked = kitchen.recipe(('Butter', '100', butter))
    linked.name(margarine)
    # Named for a bare name, which is the name of the product that will be kept.
    kitchen.recipe(('Butter', '100')).name(margarine)
    linked.name(lard)
    assert _pairs(kitchen) == 2

    _merge(kitchen, butter, margarine)

    assert _pairs(kitchen) == 1
    assert linked.proposed() == [('Lard', False)]


def test_a_pair_of_a_bare_name_with_the_kept_products_name_goes_in_a_merge(
    kitchen: Kitchen,
) -> None:
    butter = kitchen.product('Butter')
    spread = kitchen.product('Spread')
    stew = kitchen.recipe(('Butter', '100'))
    stew.name(spread)

    _merge(kitchen, butter, spread)

    assert _pairs(kitchen) == 0


def test_a_merged_products_pairs_and_choice_pass_to_the_kept_one(
    kitchen: Kitchen,
) -> None:
    kept = kitchen.product('Vegetable broth', at_home='100')
    merged = kitchen.product('Veg stock', at_home='100')
    both = kitchen.recipe(('Dashi', '150'))
    both.name(kept)
    both.name(merged)
    only = kitchen.recipe(('Fish stock', '150'))
    only.name(merged)
    only.use(merged)

    _merge(kitchen, kept, merged)

    assert both.proposed() == [('Vegetable broth', True)]
    line = only.availability()
    assert line['substitute'] == {'template_id': kept, 'name': 'Vegetable broth'}
    assert line['status'] == 'available'
