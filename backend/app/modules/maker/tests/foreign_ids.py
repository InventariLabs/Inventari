"""Making's cases: every id its request bodies carry, of another organization."""

from __future__ import annotations

from typing import Any

from tests.integration._foreign_ids import Case, Org, Own, R, record

_API = '/api/v1/maker'
_RUNS = f'{_API}/production/orders'


async def _recipe(org: Org, output: str, child: str = 'product') -> Any:
    made = await org.post(
        f'{_API}/recipes',
        {
            'output_template_id': await org.get(output),
            'name': f'Mix of {output}',
            'lines': [
                {
                    'child_template_id': await org.get(child),
                    'qty_per_batch': 3,
                    'unit': 'g',
                }
            ],
        },
    )
    return made['id']


@record('maker_recipe')
async def _maker_recipe(org: Org) -> Any:
    # Stock of what it takes, so a run of it is not held up as short.
    await org.get('lot')
    return await _recipe(org, 'product2')


@record('maker_recipe_line')
async def _maker_recipe_line(org: Org) -> Any:
    made = await org.call('GET', f'{_API}/recipes/{await org.get("maker_recipe")}')
    return made['lines'][0]['id']


@record('made_product')
async def _made_product(org: Org) -> Any:
    """A second product with a recipe, for a line to be moved under."""
    await _recipe(org, 'bare_product', child='product2')
    return await org.get('bare_product')


@record('copied_recipe')
async def _copied_recipe(org: Org) -> Any:
    """A copy of a kitchen recipe, one ingredient of which names no product."""
    made = await org.post(
        f'{_API}/recipes/from-recipe',
        {
            'source_recipe_id': await org.get('kitchen_recipe_with_a_loose_line'),
            'output_template_id': await org.get('unstocked_product'),
            'batch_yield_qty': 1,
        },
    )
    return made['id']


@record('kitchen_recipe_of_products')
async def _kitchen_recipe_of_products(org: Org) -> Any:
    """Every ingredient names a product, so a run is planned with its copy."""
    made = await org.post(
        '/api/v1/recipes',
        {
            'name': 'Stock',
            'ingredients': [
                {
                    'name': 'Flour',
                    'quantity': 100,
                    'uom_id': await org.get('gram'),
                    'template_id': await org.get('product'),
                }
            ],
        },
    )
    return made['id']


@record('kitchen_recipe_with_a_loose_line')
async def _kitchen_recipe_with_a_loose_line(org: Org) -> Any:
    made = await org.post(
        '/api/v1/recipes',
        {
            'name': 'Soup',
            'ingredients': [
                {
                    'name': 'Flour',
                    'quantity': 100,
                    'uom_id': await org.get('gram'),
                    'template_id': await org.get('product'),
                },
                {'name': 'Nettle', 'quantity': 1, 'uom_id': await org.get('gram')},
            ],
        },
    )
    return made['id']


@record('kitchen_loose_ingredient')
async def _kitchen_loose_ingredient(org: Org) -> Any:
    """The ingredient that names no product, as the kitchen recipe keeps it."""
    recipe_id = await org.get('kitchen_recipe_with_a_loose_line')
    made = await org.call('GET', f'/api/v1/recipes/{recipe_id}')
    (loose,) = [each for each in made['ingredients'] if not each['template_id']]
    return loose['id']


@record('missing_ingredient')
async def _missing_ingredient(org: Org) -> Any:
    made = await org.call('GET', f'{_API}/recipes/{await org.get("copied_recipe")}')
    return made['missing_ingredients'][0]['id']


async def _run(org: Org) -> Any:
    made = await org.post(
        _RUNS,
        {
            'output_template_id': await org.get('product2'),
            'recipe_id': await org.get('maker_recipe'),
            'planned_qty': 3,
            'output_location_id': await org.get('location2'),
        },
    )
    return made['id']


@record('planned_run')
async def _planned_run(org: Org) -> Any:
    return await _run(org)


@record('short_run')
async def _short_run(org: Org) -> Any:
    """A planned run short of a product that has a recipe of its own."""
    output = await org.get('unstocked_product')
    recipe = await _recipe(org, 'unstocked_product', child='made_product')
    made = await org.post(
        _RUNS,
        {
            'output_template_id': output,
            'recipe_id': recipe,
            'planned_qty': 3,
            'output_location_id': await org.get('location2'),
            'confirm_shortage': True,
        },
    )
    return made['id']


@record('started_run')
async def _started_run(org: Org) -> Any:
    run_id = await _run(org)
    await org.post(f'{_RUNS}/{run_id}/start', {})
    return run_id


_FROM_INGREDIENTS = {
    'method': 'LIMITING',
    'ingredients': [{'template_id': R('product'), 'qty': 3, 'uom_id': R('mass_unit')}],
}
# The line a substitute stands in for is named by the line's own product.
_FILLING = {
    'method': 'LIMITING',
    'ingredients': [{'template_id': Own('product'), 'qty': 3, 'fills': R('product')}],
}
_USED = [{'template_id': R('product'), 'qty': 3}]
_LOTS = [{'template_id': R('product'), 'lot_id': R('lot'), 'quantity': 3}]

_RUN = {
    'output_template_id': R('product2'),
    'recipe_id': R('maker_recipe'),
    'output_location_id': R('location'),
    'planned_qty': 3,
}
# The same run of the recipe its output is made by, said by what goes in.
_OWN_RUN = {
    'output_template_id': Own('product2'),
    'recipe_id': Own('maker_recipe'),
    'output_location_id': Own('location'),
}

_PRICE = {'produced_qty': 10, 'target_margin_pct': 30}
# What differs from what the run would take, said to be meant.
_CONFIRMED = {'used': _USED, 'confirm_difference': True}
# Where the place only says which shelves a figure is read from.
_PREVIEWED = {**_RUN, 'output_location_id': Own('location')}
_ONLY_NARROWS = (
    'only says which shelves the figures are read from; it is not stored, and a '
    "place that is not the organization's holds none of its stock"
)

CASES = [
    Case(
        f'POST {_API}/recipes',
        {
            'output_template_id': R('unstocked_product'),
            'name': 'Brine',
            'batch_yield_uom_id': R('mass_unit'),
            'source_recipe_id': R('kitchen_recipe'),
            'lines': [
                {
                    'child_template_id': R('product'),
                    'qty_per_batch': 1,
                    'unit': 'g',
                    'uom_id': R('mass_unit'),
                }
            ],
        },
    ),
    Case(
        f'POST {_API}/recipes/from-recipe',
        {
            'source_recipe_id': R('kitchen_recipe'),
            'output_template_id': R('unstocked_product'),
            'batch_yield_qty': 1,
            'batch_yield_uom_id': R('mass_unit'),
        },
    ),
    Case(
        f'POST {_API}/recipes/from-recipe',
        {
            'source_recipe_id': R('kitchen_recipe_of_products'),
            'new_output': {'name': 'Bottled soup', 'uom_id': R('mass_unit')},
            'batch_yield_qty': 1,
            'run': {
                'planned_qty': 1,
                'output_location_id': R('location'),
                'confirm_shortage': True,
            },
        },
    ),
    *(
        Case(
            f'POST {_API}/recipes/from-recipe',
            {
                'source_recipe_id': R('kitchen_recipe_with_a_loose_line'),
                'output_template_id': R('unstocked_product'),
                'batch_yield_qty': 1,
                'missing_answers': [
                    {
                        'missing_id': R('kitchen_loose_ingredient'),
                        'line': {
                            **product,
                            'qty_per_batch': 1,
                            'unit': 'g',
                            'uom_id': R('mass_unit'),
                        },
                    }
                ],
            },
        )
        for product in (
            {'child_template_id': R('product2')},
            {'new_product': {'name': 'Nettles', 'uom_id': R('mass_unit')}},
        )
    ),
    Case(
        f'PATCH {_API}/recipes/{{recipe_id}}',
        {'batch_yield_uom_id': R('mass_unit')},
        at={'recipe_id': 'maker_recipe'},
    ),
    Case(
        f'POST {_API}/recipes/{{recipe_id}}/bom-lines',
        {
            'child_template_id': R('unstocked_product'),
            'qty_per_batch': 1,
            'unit': 'g',
            'uom_id': R('mass_unit'),
        },
        at={'recipe_id': 'maker_recipe'},
    ),
    Case(
        f'PATCH {_API}/recipes/{{recipe_id}}/bom-lines/{{line_id}}',
        {'uom_id': R('mass_unit')},
        at={'recipe_id': 'maker_recipe', 'line_id': 'maker_recipe_line'},
    ),
    Case(
        f'POST {_API}/recipes/{{recipe_id}}/missing-ingredients/{{missing_id}}/link',
        {
            'child_template_id': R('product2'),
            'qty_per_batch': 1,
            'unit': 'g',
            'uom_id': R('mass_unit'),
        },
        at={'recipe_id': 'copied_recipe', 'missing_id': 'missing_ingredient'},
    ),
    Case(
        f'POST {_API}/bom/{{line_id}}/move',
        {'new_parent_template_id': R('made_product')},
        at={'line_id': 'maker_recipe_line'},
    ),
    Case(
        f'POST {_API}/pricing/compute',
        {**_PRICE, 'template_id': R('product2'), 'recipe_id': R('maker_recipe')},
    ),
    *(
        Case(
            f'POST {_API}/pricing/compute',
            {
                **_PRICE,
                'template_id': Own('product2'),
                'recipe_id': Own('maker_recipe'),
                'from_ingredients': put_in,
            },
        )
        for put_in in (_FROM_INGREDIENTS, _FILLING)
    ),
    *(
        Case(
            f'POST {_API}/production/needs/{action}',
            {'order_id': R('short_run')},
            quiet='only picks which planned runs are counted; another is none of them',
        )
        for action in ('order', 'plan-intermediates')
    ),
    Case(f'POST {_RUNS}', _RUN),
    Case(f'POST {_RUNS}', {**_OWN_RUN, 'from_ingredients': _FROM_INGREDIENTS}),
    Case(f'POST {_RUNS}', {**_OWN_RUN, 'from_ingredients': _FILLING}),
    Case(
        f'POST {_RUNS}/estimate',
        {
            'output_template_id': R('product2'),
            'recipe_id': R('maker_recipe'),
            'method': 'LIMITING',
            'ingredients': _FROM_INGREDIENTS['ingredients'],
        },
        quiet='an estimate that cannot be worked out is not refused, it says why',
    ),
    Case(
        f'POST {_RUNS}/estimate',
        {
            'output_template_id': Own('product2'),
            'method': 'LIMITING',
            'ingredients': _FILLING['ingredients'],
        },
    ),
    Case(
        f'POST {_RUNS}/made',
        {**_RUN, **_CONFIRMED, 'ingredient_lots': _LOTS},
    ),
    Case(f'POST {_RUNS}/made', {**_OWN_RUN, 'from_ingredients': _FROM_INGREDIENTS}),
    Case(f'POST {_RUNS}/made', {**_OWN_RUN, 'from_ingredients': _FILLING}),
    Case(
        f'POST {_RUNS}/started',
        {**_RUN, **_CONFIRMED, 'ingredient_lots': _LOTS},
    ),
    Case(f'POST {_RUNS}/started', {**_OWN_RUN, 'from_ingredients': _FROM_INGREDIENTS}),
    Case(f'POST {_RUNS}/started', {**_OWN_RUN, 'from_ingredients': _FILLING}),
    Case(
        f'PATCH {_RUNS}/{{order_id}}',
        {'from_ingredients': _FROM_INGREDIENTS},
        at={'order_id': 'planned_run'},
    ),
    Case(
        f'PATCH {_RUNS}/{{order_id}}',
        {'from_ingredients': _FILLING},
        at={'order_id': 'planned_run'},
    ),
    Case(
        f'POST {_RUNS}/preview',
        {**_PREVIEWED, 'used': _USED},
        quiet='a preview stores nothing, and answers for an unknown product without '
        'its unit',
    ),
    Case(f'POST {_RUNS}/preview', {**_OWN_RUN, 'from_ingredients': _FROM_INGREDIENTS}),
    Case(f'POST {_RUNS}/preview', {**_OWN_RUN, 'from_ingredients': _FILLING}),
    Case(f'POST {_RUNS}/shortages/shopping-list', _PREVIEWED),
    Case(
        f'POST {_RUNS}/shortages/shopping-list',
        {**_OWN_RUN, 'from_ingredients': _FROM_INGREDIENTS},
    ),
    Case(
        f'POST {_RUNS}/shortages/shopping-list',
        {**_OWN_RUN, 'from_ingredients': _FILLING},
    ),
    Case(
        f'POST {_RUNS}/{{order_id}}/start',
        {**_CONFIRMED, 'ingredient_lots': _LOTS},
        at={'order_id': 'planned_run'},
    ),
    Case(
        f'POST {_RUNS}/{{order_id}}/complete',
        {**_CONFIRMED, 'ingredient_lots': _LOTS},
        at={'order_id': 'planned_run'},
    ),
    Case(
        f'POST {_RUNS}/{{order_id}}/finish',
        _CONFIRMED,
        at={'order_id': 'started_run'},
    ),
]

NO_CASE = {
    (f'POST {route}', 'output_location_id'): _ONLY_NARROWS
    for route in (
        f'{_API}/pricing/compute',
        f'{_RUNS}/preview',
        f'{_RUNS}/shortages/shopping-list',
    )
}
