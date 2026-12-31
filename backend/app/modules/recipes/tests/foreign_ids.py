"""Recipes' cases: every id its request bodies carry, of another organization."""

from __future__ import annotations

from typing import Any

from tests.integration._foreign_ids import Case, Day, Org, R, record

_API = '/api/v1/recipes'


async def _recipe(org: Org, name: str) -> Any:
    return await org.post(
        _API,
        {
            'name': name,
            'ingredients': [
                {
                    'name': 'Flour',
                    'quantity': 100,
                    'uom_id': await org.get('gram'),
                    'template_id': await org.get('product'),
                },
                {'name': 'Salt', 'quantity': 1, 'uom_id': await org.get('gram')},
            ],
        },
    )


async def _ingredients(org: Org, recipe_kind: str) -> list[str]:
    recipe = await org.call('GET', f'{_API}/{await org.get(recipe_kind)}')
    return [each['id'] for each in recipe['ingredients']]


@record('kitchen_recipe')
async def _kitchen_recipe(org: Org) -> Any:
    return (await _recipe(org, 'Bread'))['id']


@record('loose_ingredient')
async def _loose_ingredient(org: Org) -> Any:
    return (await _ingredients(org, 'kitchen_recipe'))[1]


@record('stew_recipe')
async def _stew_recipe(org: Org) -> Any:
    return (await _recipe(org, 'Stew'))['id']


@record('substituted_ingredient')
async def _substituted_ingredient(org: Org) -> Any:
    """A line with ``product2`` named as its substitute."""
    recipe_id = await org.get('stew_recipe')
    line = (await _ingredients(org, 'stew_recipe'))[1]
    await org.post(
        f'{_API}/{recipe_id}/ingredients/{line}/substitutes',
        {'template_id': await org.get('product2')},
    )
    return line


@record('collection')
async def _collection(org: Org) -> Any:
    return (await org.post(f'{_API}/collections', {'name': 'Breakfast'}))['id']


@record('second_collection')
async def _second_collection(org: Org) -> Any:
    return (await org.post(f'{_API}/collections', {'name': 'Supper'}))['id']


@record('meal_plan')
async def _meal_plan(org: Org) -> Any:
    made = await org.post(
        f'{_API}/meal-plans',
        {
            'start_date': org.day(),
            'end_date': org.day(6),
        },
    )
    return made['id']


@record('meal_plan_entry')
async def _meal_plan_entry(org: Org) -> Any:
    made = await org.post(
        f'{_API}/meal-plans/{await org.get("meal_plan")}/entries',
        {
            'date': org.day(),
            'slot': 'LUNCH',
            'recipe_id': await org.get('kitchen_recipe'),
        },
    )
    return made['id']


async def _cook(org: Org, recipe_id: str) -> Any:
    started = await org.post(f'{_API}/{recipe_id}/picking/start', {})
    return started['picking_session_id']


@record('cooking_session')
async def _cooking_session(org: Org) -> Any:
    return await _cook(org, await org.get('kitchen_recipe'))


@record('picked_recipe')
async def _picked_recipe(org: Org) -> Any:
    return (await _recipe(org, 'Rolls'))['id']


@record('picked_session')
async def _picked_session(org: Org) -> Any:
    recipe_id = await org.get('picked_recipe')
    session_id = await _cook(org, recipe_id)
    await org.post(
        f'{_API}/{recipe_id}/picking/{session_id}/scan',
        {'item_id': await org.get('item')},
    )
    return session_id


@record('picked_ingredient')
async def _picked_ingredient(org: Org) -> Any:
    return (await _ingredients(org, 'picked_recipe'))[0]


@record('cooked_recipe')
async def _cooked_recipe(org: Org) -> Any:
    return (await _recipe(org, 'Flatbread'))['id']


@record('finished_session')
async def _finished_session(org: Org) -> Any:
    recipe_id = await org.get('cooked_recipe')
    session_id = await _cook(org, recipe_id)
    await org.post(
        f'{_API}/{recipe_id}/picking/{session_id}/scan',
        {'item_id': await org.get('item')},
    )
    await org.post(f'{_API}/{recipe_id}/picking/{session_id}/complete', {})
    return session_id


_INGREDIENT = {
    'name': 'Flour',
    'quantity': 100,
    'template_id': R('product'),
    'uom_id': R('mass_unit'),
    'price_uom_id': R('mass_unit'),
}


def _entries(**what: Any) -> list[dict[str, Any]]:
    return [{'date': Day(), 'slot': 'DINNER', **what}]


_PRODUCT_MEAL = {'template_id': R('product'), 'uom_id': R('mass_unit'), 'quantity': 1}


_PASSED_OVER = 'a bulk change passes over a recipe it does not find'

CASES = [
    Case(f'POST {_API}', {'name': 'Cake', 'ingredients': [_INGREDIENT]}),
    Case(
        f'PUT {_API}/{{recipe_id}}',
        {'ingredients': [_INGREDIENT]},
        at={'recipe_id': 'kitchen_recipe'},
    ),
    Case(
        f'POST {_API}/bulk-delete',
        {'recipe_ids': [R('kitchen_recipe')]},
        quiet=_PASSED_OVER,
    ),
    Case(
        f'POST {_API}/bulk-tag',
        {'recipe_ids': [R('kitchen_recipe')], 'tags': ['quick']},
        quiet=_PASSED_OVER,
    ),
    Case(f'POST {_API}/collections', {'name': 'Cold', 'parent_id': R('collection')}),
    Case(
        f'PUT {_API}/collections/{{collection_id}}',
        {'parent_id': R('collection')},
        at={'collection_id': 'second_collection'},
    ),
    Case(
        f'POST {_API}/collections/{{collection_id}}/recipes',
        {'recipe_id': R('kitchen_recipe')},
        at={'collection_id': 'collection'},
    ),
    Case(
        f'POST {_API}/ingredients/link-templates',
        {
            'links': [
                {
                    'ingredient_id': R('loose_ingredient'),
                    'template_id': R('product2'),
                }
            ]
        },
        quiet='linking answers how many of the links it could make',
    ),
    Case(
        f'POST {_API}/{{recipe_id}}/ingredients/{{ingredient_id}}/substitutes',
        {'template_id': R('product2')},
        at={'recipe_id': 'kitchen_recipe', 'ingredient_id': 'loose_ingredient'},
    ),
    *(
        Case(
            f'{method} {_API}/{{recipe_id}}/{path}',
            body,
            at={'recipe_id': 'stew_recipe', 'ingredient_id': 'substituted_ingredient'},
        )
        for method, path, body in (
            (
                'PUT',
                'ingredients/{ingredient_id}/substitute',
                {'template_id': R('product2')},
            ),
            (
                'POST',
                'add-to-shopping-list',
                {
                    'ingredient_id': R('substituted_ingredient'),
                    'substitute_template_id': R('product2'),
                },
            ),
        )
    ),
    Case(
        f'DELETE {_API}/{{recipe_id}}/ingredients/{{ingredient_id}}'
        '/substitutes/{template_id}',
        at={
            'recipe_id': 'stew_recipe',
            'ingredient_id': 'substituted_ingredient',
            'template_id': 'product2',
        },
    ),
    Case(
        f'POST {_API}/meal-plans/exclusions',
        {'name': 'Flour', 'template_id': R('product')},
    ),
    Case(
        f'POST {_API}/meal-plans/{{plan_id}}/entries',
        {'date': Day(), 'slot': 'DINNER', 'recipe_id': R('kitchen_recipe')},
        at={'plan_id': 'meal_plan'},
    ),
    Case(
        f'POST {_API}/meal-plans/{{plan_id}}/entries',
        {'date': Day(), 'slot': 'DINNER', **_PRODUCT_MEAL},
        at={'plan_id': 'meal_plan'},
    ),
    Case(
        f'POST {_API}/meal-plans/{{plan_id}}/entries/bulk',
        {'entries': _entries(recipe_id=R('kitchen_recipe'))},
        at={'plan_id': 'meal_plan'},
    ),
    Case(
        f'POST {_API}/meal-plans/{{plan_id}}/entries/bulk',
        {'entries': _entries(**_PRODUCT_MEAL)},
        at={'plan_id': 'meal_plan'},
    ),
    Case(
        f'PUT {_API}/meal-plans/{{plan_id}}/entries/{{entry_id}}',
        {'recipe_id': R('picked_recipe')},
        at={'plan_id': 'meal_plan', 'entry_id': 'meal_plan_entry'},
    ),
    Case(
        f'POST {_API}/shopping-list/add-from-recipes',
        {
            'recipe_ids': [R('kitchen_recipe')],
            'shopping_list_id': R('shopping_list'),
        },
    ),
    Case(
        f'POST {_API}/{{recipe_id}}/add-to-shopping-list',
        {'shopping_list_id': R('shopping_list')},
        at={'recipe_id': 'kitchen_recipe'},
    ),
    Case(
        f'POST {_API}/{{recipe_id}}/add-to-shopping-list',
        {'ingredient_id': R('loose_ingredient')},
        at={'recipe_id': 'kitchen_recipe'},
    ),
    Case(
        f'POST {_API}/{{recipe_id}}/history',
        {'session_id': R('cooking_session')},
        at={'recipe_id': 'kitchen_recipe'},
    ),
    Case(
        f'POST {_API}/{{recipe_id}}/ingredients/{{ingredient_id}}/link-template',
        {'template_id': R('product2')},
        at={'recipe_id': 'kitchen_recipe', 'ingredient_id': 'loose_ingredient'},
    ),
    Case(
        f'POST {_API}/{{recipe_id}}/picking/start',
        {'meal_plan_entry_id': R('meal_plan_entry')},
        at={'recipe_id': 'kitchen_recipe'},
    ),
    Case(
        f'POST {_API}/{{recipe_id}}/picking/{{session_id}}/leftovers',
        {
            'portions': 1,
            'location_id': R('location'),
            'product_template_id': R('product2'),
            'quantity': 100,
        },
        at={'recipe_id': 'cooked_recipe', 'session_id': 'finished_session'},
    ),
    Case(
        f'POST {_API}/{{recipe_id}}/picking/{{session_id}}/scan',
        {'item_id': R('item')},
        at={'recipe_id': 'kitchen_recipe', 'session_id': 'cooking_session'},
    ),
    Case(
        f'POST {_API}/{{recipe_id}}/picking/{{session_id}}/undo',
        {'ingredient_id': R('picked_ingredient')},
        at={'recipe_id': 'picked_recipe', 'session_id': 'picked_session'},
    ),
]

# Matched against the recipe's own lines and nothing else: an id that is none of
# them makes a new line, under an id of its own.
_A_LINE_OF_THIS_RECIPE = (
    "only compared with this recipe's own lines; any other id is not kept"
)

NO_CASE = {
    (f'POST {_API}', 'ingredients.id'): _A_LINE_OF_THIS_RECIPE,
    (f'PUT {_API}/{{recipe_id}}', 'ingredients.id'): _A_LINE_OF_THIS_RECIPE,
}
