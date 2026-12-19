"""The suggested price, the cost estimate and the recipe quote one cost.

A batch costs its ingredients, its fixed cost lines and the labour its timed
steps take. Every reader that says what a quantity costs adds all three, so a
price built on that figure never sits below what the run costs.
"""

import uuid
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession
from sqlalchemy.orm import Session

from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from app.modules.maker.maker_api import maker_api
from tests.integration._shelf import post_on_shelf, run_in_async_session

pytestmark = pytest.mark.integration

#: 2 kg at 2.00, 5.00 of packaging, 120 minutes at 20.00 an hour — per batch
#: of ten units, so the whole batch is 49.00 and a unit 4.90.
INGREDIENTS = Decimal('4.00')
FIXED = Decimal('5.00')
LABOUR = Decimal('40.00')
TOTAL = Decimal('49.00')
UNIT = Decimal('4.90')


@pytest.fixture
def timed_batch_with_a_fixed_cost(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_input_loc: StorageLocation,
    db_session: Session,
) -> tuple[ProductTemplate, str]:
    output = ProductTemplate(
        organization_id=mk_org.id, name='Soap', sku=f'SKU-{uuid.uuid4().hex[:8]}'
    )
    ingredient = ProductTemplate(
        organization_id=mk_org.id, name='Oil', sku=f'SKU-{uuid.uuid4().hex[:8]}'
    )
    db_session.add_all([output, ingredient])
    db_session.commit()
    post_on_shelf(
        client,
        mk_auth_headers,
        ingredient,
        mk_input_loc.id,
        '10',
        purchase_price='2.00',
    )
    recipe = client.post(
        '/api/v1/maker/recipes',
        headers=mk_auth_headers,
        json={
            'output_template_id': str(output.id),
            'name': 'Timed batch',
            'batch_yield_qty': '10',
            'is_default': True,
            'process_steps': [
                {'text': 'Mix', 'minutes': '30'},
                {'text': 'Cure', 'minutes': '90'},
            ],
        },
    )
    assert recipe.status_code == 201, recipe.text
    recipe_id = recipe.json()['id']
    line = client.post(
        f'/api/v1/maker/recipes/{recipe_id}/bom-lines',
        headers=mk_auth_headers,
        json={
            'child_template_id': str(ingredient.id),
            'qty_per_batch': '2',
            'unit': 'pcs',
        },
    )
    assert line.status_code == 201, line.text
    cost_line = client.post(
        f'/api/v1/maker/recipes/{recipe_id}/cost-lines',
        headers=mk_auth_headers,
        json={'kind': 'PACKAGING', 'label': 'Jar', 'amount': str(FIXED)},
    )
    assert cost_line.status_code == 201, cost_line.text
    settings = client.patch(
        '/api/v1/maker/settings',
        headers=mk_auth_headers,
        json={'labor_hourly_rate': '20.00'},
    )
    assert settings.status_code == 200, settings.text
    return output, recipe_id


#: A part batch: 1.35 kg of batch, 1.85 kg planned. Fixed costs and labour
#: scale by 1.85/1.35 and join the ingredients before the division, so the
#: unit cost is the whole unrounded total over the quantity.
PART_BATCH_YIELD = Decimal('1.35')
PART_BATCH_PLAN = Decimal('1.85')
PART_BATCH_UNIT = Decimal('77.281081')


@pytest.fixture
def a_timed_batch_of_bacon(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_input_loc: StorageLocation,
    db_session: Session,
) -> tuple[ProductTemplate, str]:
    """A 1.35 kg batch whose 1.85 kg preview is more than one batch."""
    kg = db_session.scalars(select(Uom).where(Uom.symbol == 'kg')).first()
    assert kg is not None
    output = ProductTemplate(
        organization_id=mk_org.id,
        name='Bacon',
        sku=f'SKU-{uuid.uuid4().hex[:8]}',
        uom_id=kg.id,
    )
    ingredient = ProductTemplate(
        organization_id=mk_org.id,
        name='Pork',
        sku=f'SKU-{uuid.uuid4().hex[:8]}',
        uom_id=kg.id,
    )
    db_session.add_all([output, ingredient])
    db_session.commit()
    post_on_shelf(
        client,
        mk_auth_headers,
        ingredient,
        mk_input_loc.id,
        '10',
        purchase_price='29.418351',
    )
    recipe = client.post(
        '/api/v1/maker/recipes',
        headers=mk_auth_headers,
        json={
            'output_template_id': str(output.id),
            'name': 'Cured loin',
            'batch_yield_qty': str(PART_BATCH_YIELD),
            'is_default': True,
            'process_steps': [{'text': 'Cure', 'minutes': '163.65'}],
        },
    )
    assert recipe.status_code == 201, recipe.text
    recipe_id = recipe.json()['id']
    line = client.post(
        f'/api/v1/maker/recipes/{recipe_id}/bom-lines',
        headers=mk_auth_headers,
        json={
            'child_template_id': str(ingredient.id),
            'qty_per_batch': str(PART_BATCH_YIELD),
            'unit': 'kg',
        },
    )
    assert line.status_code == 201, line.text
    cost_line = client.post(
        f'/api/v1/maker/recipes/{recipe_id}/cost-lines',
        headers=mk_auth_headers,
        json={'kind': 'PACKAGING', 'label': 'Wrap', 'amount': '10.07'},
    )
    assert cost_line.status_code == 201, cost_line.text
    settings = client.patch(
        '/api/v1/maker/settings',
        headers=mk_auth_headers,
        json={'labor_hourly_rate': '20.00'},
    )
    assert settings.status_code == 200, settings.text
    return output, recipe_id


def test_the_calculator_prices_ingredients_fixed_costs_and_labour(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    timed_batch_with_a_fixed_cost: tuple[ProductTemplate, str],
) -> None:
    output, recipe_id = timed_batch_with_a_fixed_cost

    resp = client.post(
        '/api/v1/maker/pricing/compute',
        headers=mk_auth_headers,
        json={
            'template_id': str(output.id),
            'produced_qty': '10',
            'target_margin_pct': '50',
        },
    )

    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert Decimal(body['total_cost']) == TOTAL
    assert Decimal(body['unit_cost']) == UNIT
    assert Decimal(body['unit_sale_price']) == Decimal('9.80')
    assert Decimal(body['ingredients_cost']) == INGREDIENTS
    assert Decimal(body['fixed_cost']) == FIXED
    assert Decimal(body['labour_cost']) == LABOUR
    # The unit cost is the one the recipe page quotes for the same batch.
    recipe = client.get(f'/api/v1/maker/recipes/{recipe_id}', headers=mk_auth_headers)
    assert Decimal(body['unit_cost']) == Decimal(recipe.json()['estimated_unit_cost'])


def test_a_part_batch_shows_the_recipe_s_own_unit_cost(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_output_loc: StorageLocation,
    a_timed_batch_of_bacon: tuple[ProductTemplate, str],
) -> None:
    """1.85 kg of a 1.35 kg batch costs 77.29 a kg, as the recipe itself does.

    The fixed costs and labour scale by 1.85/1.35 and join the ingredients
    before the division, so the preview and the recipe's own batch show one
    cost per kilogram.
    """
    output, recipe_id = a_timed_batch_of_bacon

    preview = client.post(
        '/api/v1/maker/production/orders/preview',
        headers=mk_auth_headers,
        json={
            'output_template_id': str(output.id),
            'recipe_id': recipe_id,
            'planned_qty': str(PART_BATCH_PLAN),
            'output_location_id': str(mk_output_loc.id),
        },
    )
    assert preview.status_code == 200, preview.text

    recipe = client.get(
        f'/api/v1/maker/bom/{output.id}/cost-estimate',
        headers=mk_auth_headers,
        params={'qty': str(PART_BATCH_YIELD), 'recipe_id': recipe_id},
    )
    assert recipe.status_code == 200, recipe.text

    preview_body = preview.json()
    recipe_body = recipe.json()
    # One recipe, one cost per kilogram on the preview and the cost tab;
    # both divide their own rounded total, so they meet at the grosz.
    assert Decimal(preview_body['unit_cost']) == Decimal('77.281081')
    assert Decimal(preview_body['unit_cost']).quantize(Decimal('0.01')) == Decimal(
        recipe_body['unit_cost']
    ).quantize(Decimal('0.01'))
    assert Decimal(preview_body['unit_cost']).quantize(Decimal('0.01')) == Decimal(
        '77.28'
    )
    # The total is the sum of the lines and the two overheads, each in grosze.
    assert Decimal(preview_body['total_cost']) == Decimal('142.97')
    assert Decimal(preview_body['fixed_cost']) == Decimal('13.80')
    assert Decimal(preview_body['labour_cost']) == Decimal('74.75')


def test_a_run_from_ingredients_suggests_a_price_on_its_unrounded_cost(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_input_loc: StorageLocation,
    mk_output_loc: StorageLocation,
    db_session: Session,
) -> None:
    """2 kg costing 21.006 zł is 10.50 a kg: a price on 21.01 would suggest 15.01.

    The stated run's calculator divided the breakdown's grosze-rounded total
    again, so its unit cost and suggestion disagreed with the same run's
    preview, which divides the unrounded total.
    """
    kg = db_session.scalars(select(Uom).where(Uom.symbol == 'kg')).first()
    assert kg is not None
    output = ProductTemplate(
        organization_id=mk_org.id,
        name='Bacon',
        sku=f'SKU-{uuid.uuid4().hex[:8]}',
        uom_id=kg.id,
    )
    ingredient = ProductTemplate(
        organization_id=mk_org.id,
        name='Pork',
        sku=f'SKU-{uuid.uuid4().hex[:8]}',
        uom_id=kg.id,
    )
    db_session.add_all([output, ingredient])
    db_session.commit()
    post_on_shelf(
        client,
        mk_auth_headers,
        ingredient,
        mk_input_loc.id,
        '10',
        purchase_price='4.503',
    )
    recipe = client.post(
        '/api/v1/maker/recipes',
        headers=mk_auth_headers,
        json={
            'output_template_id': str(output.id),
            'name': 'Cured loin',
            'batch_yield_qty': '1',
            'is_default': True,
        },
    )
    assert recipe.status_code == 201, recipe.text
    recipe_id = recipe.json()['id']
    line = client.post(
        f'/api/v1/maker/recipes/{recipe_id}/bom-lines',
        headers=mk_auth_headers,
        json={
            'child_template_id': str(ingredient.id),
            'qty_per_batch': '1',
            'unit': 'kg',
        },
    )
    assert line.status_code == 201, line.text
    cost_line = client.post(
        f'/api/v1/maker/recipes/{recipe_id}/cost-lines',
        headers=mk_auth_headers,
        json={'kind': 'PACKAGING', 'label': 'Wrap', 'amount': '6.00'},
    )
    assert cost_line.status_code == 201, cost_line.text

    stated = {
        'method': 'WEIGHT',
        'ingredients': [{'template_id': str(ingredient.id), 'qty': '2'}],
    }
    preview = client.post(
        '/api/v1/maker/production/orders/preview',
        headers=mk_auth_headers,
        json={
            'output_template_id': str(output.id),
            'recipe_id': recipe_id,
            'output_location_id': str(mk_output_loc.id),
            'from_ingredients': stated,
        },
    )
    assert preview.status_code == 200, preview.text
    priced = client.post(
        '/api/v1/maker/pricing/compute',
        headers=mk_auth_headers,
        json={
            'template_id': str(output.id),
            'produced_qty': '2',
            'target_margin_pct': '30',
            'recipe_id': recipe_id,
            'output_location_id': str(mk_output_loc.id),
            'from_ingredients': stated,
        },
    )
    assert priced.status_code == 200, priced.text

    preview_body = preview.json()
    priced_body = priced.json()
    assert Decimal(priced_body['total_cost']) == Decimal(preview_body['total_cost'])
    # The line 9.006 rounds to 9.01 and the fixed 12.00 gives 21.01; over two
    # kilograms that is 10.505, shown in grosze as 10.51.
    assert Decimal(preview_body['unit_cost']) == Decimal('10.505000')
    assert Decimal(priced_body['unit_cost']) == Decimal('10.51')
    assert Decimal(priced_body['unit_sale_price']) == Decimal('15.01')


def test_the_cost_estimate_carries_the_whole_batch_cost(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    timed_batch_with_a_fixed_cost: tuple[ProductTemplate, str],
) -> None:
    output, _recipe_id = timed_batch_with_a_fixed_cost

    resp = client.get(
        f'/api/v1/maker/bom/{output.id}/cost-estimate',
        headers=mk_auth_headers,
        params={'qty': '10'},
    )

    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert Decimal(body['total_cost']) == TOTAL
    assert Decimal(body['unit_cost']) == UNIT
    assert Decimal(body['ingredients_cost']) == INGREDIENTS
    assert Decimal(body['fixed_cost']) == FIXED
    assert Decimal(body['labour_cost']) == LABOUR


def test_the_run_preview_total_is_the_cost_of_its_unit_cost(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_output_loc: StorageLocation,
    timed_batch_with_a_fixed_cost: tuple[ProductTemplate, str],
) -> None:
    output, recipe_id = timed_batch_with_a_fixed_cost

    resp = client.post(
        '/api/v1/maker/production/orders/preview',
        headers=mk_auth_headers,
        json={
            'output_template_id': str(output.id),
            'recipe_id': recipe_id,
            'planned_qty': '10',
            'output_location_id': str(mk_output_loc.id),
        },
    )

    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert Decimal(body['total_cost']) == TOTAL
    assert Decimal(body['unit_cost']) * 10 == Decimal(body['total_cost'])
    assert Decimal(body['ingredients_cost']) == INGREDIENTS


def test_the_breakdown_shares_are_of_the_whole_batch_cost(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    timed_batch_with_a_fixed_cost: tuple[ProductTemplate, str],
) -> None:
    """A line's share is its part of ``total_cost``, the figure under which it is listed."""
    output, _recipe_id = timed_batch_with_a_fixed_cost

    resp = client.get(
        f'/api/v1/maker/breakdown/{output.id}',
        headers=mk_auth_headers,
        params={'qty': '10'},
    )

    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert Decimal(body['total_cost']) == TOTAL
    (entry,) = body['entries']
    assert Decimal(entry['cost']) == INGREDIENTS
    # 4.00 of 49.00, not 4.00 of the ingredients' own 4.00.
    assert Decimal(entry['percentage_of_total']) == Decimal('8.16')


def test_the_cross_module_unit_cost_is_the_whole_cost_per_unit(
    mk_org: Organization,
    timed_batch_with_a_fixed_cost: tuple[ProductTemplate, str],
    async_engine_fixture: AsyncEngine,
) -> None:
    """``maker_api`` answers what the recipe page quotes, not the ingredients' part."""
    output, _recipe_id = timed_batch_with_a_fixed_cost
    answers: list[Decimal] = []

    async def _ask(session: AsyncSession) -> None:
        answers.append(
            await maker_api.compute_unit_cost_async(
                session, mk_org.id, output.id, Decimal('10')
            )
        )

    run_in_async_session(async_engine_fixture, _ask)

    assert answers == [UNIT]


def test_maker_api_total_cost_is_the_whole_batch(
    mk_org: Organization,
    timed_batch_with_a_fixed_cost: tuple[ProductTemplate, str],
    async_engine_fixture: AsyncEngine,
) -> None:
    """The total ``maker_api`` answers is the unit cost times the quantity."""
    output, _recipe_id = timed_batch_with_a_fixed_cost
    answers: list[Decimal] = []

    async def _ask(session: AsyncSession) -> None:
        answers.append(
            await maker_api.compute_total_cost_async(
                session, mk_org.id, output.id, Decimal('10')
            )
        )

    run_in_async_session(async_engine_fixture, _ask)

    assert answers == [TOTAL]
