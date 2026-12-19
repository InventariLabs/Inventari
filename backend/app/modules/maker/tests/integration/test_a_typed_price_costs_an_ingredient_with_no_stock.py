"""A typed price costs an ingredient the records do not hold.

The outside visitor in the demo built a formula from products created on the
spot. None of them had a cost layer and none had a supplier price, so the
formula's cost read as zero and its margin said nothing. A price typed once
on the product is the fallback every estimate agrees on — after the layers,
which know what the stock actually cost, and after a supplier's quote, which
is a live offer.
"""

from datetime import date
from decimal import Decimal
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session

from app.core.public_api import core_api
from app.models.audit_log import AuditLog
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from app.models.user import User
from app.modules.maker.cost_breakdown import compute_breakdown
from app.modules.maker.cost_rollup import compute_cost_rollup
from app.modules.maker.models import BoMLine, MakerIngredientPrice, MakerRecipe
from app.modules.purchase_orders.models import PartnerPricelist
from app.modules.recipes.cost_service import get_recipe_cost
from app.modules.recipes.models.recipe import Recipe, RecipeIngredient
from tests.integration._shelf import post_on_shelf

pytestmark = pytest.mark.integration


async def _org_with_dimension(
    db: AsyncSession, org: Organization, user: User
) -> tuple[ProductTemplate, MakerRecipe]:
    ingredient = ProductTemplate(
        organization_id=org.id, name='Ingredient', sku=f'I-{uuid4().hex}'
    )
    output = ProductTemplate(
        organization_id=org.id, name='Output', sku=f'O-{uuid4().hex}'
    )
    db.add_all([ingredient, output])
    await db.flush()
    maker = MakerRecipe(
        organization_id=org.id,
        output_template_id=output.id,
        name='Two units',
        batch_yield_qty=Decimal('1'),
        is_default=True,
    )
    db.add(maker)
    await db.flush()
    db.add(
        BoMLine(
            organization_id=org.id,
            recipe_id=maker.id,
            parent_template_id=output.id,
            child_template_id=ingredient.id,
            qty_per_batch=Decimal('2'),
            unit='pc',
        )
    )
    return ingredient, maker


@pytest.mark.asyncio
async def test_a_typed_price_costs_an_ingredient_the_records_do_not_hold(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_user: User,
) -> None:
    db = real_async_db_session
    org = async_test_household
    org.currency = 'USD'
    ingredient, maker = await _org_with_dimension(db, org, async_test_user)
    db.add(
        MakerIngredientPrice(
            organization_id=org.id,
            product_template_id=ingredient.id,
            unit_price=Decimal('2.50'),
        )
    )
    recipe = Recipe(
        organization_id=org.id,
        created_by=async_test_user.id,
        name='Two units',
        servings=1,
        ingredients=[
            RecipeIngredient(
                template_id=ingredient.id,
                name='Ingredient',
                quantity=Decimal('2'),
            )
        ],
    )
    db.add(recipe)
    await db.commit()

    rollup = await compute_cost_rollup(
        db, org.id, maker.output_template_id, Decimal('1')
    )
    culinary = await get_recipe_cost(db, recipe, org.id, servings=1)
    breakdown = await compute_breakdown(
        db, org.id, maker.output_template_id, Decimal('1')
    )

    # 2 units × 2.50 — the same fallback in every estimate, whichever module asks.
    assert rollup.total == Decimal('5.00')
    assert rollup.unrated_count == 0
    assert Decimal(str(culinary['estimated_cost'])) == Decimal('5.00')
    assert breakdown.total_cost == Decimal('5.00')
    assert breakdown.entries[0].cost_source == 'typed'
    assert breakdown.missing_cost_lines == []


@pytest.mark.asyncio
async def test_the_layers_and_the_supplier_outrank_the_typed_price(
    real_async_db_session: AsyncSession,
    async_test_household: Organization,
    async_test_user: User,
) -> None:
    db = real_async_db_session
    org = async_test_household
    org.currency = 'USD'
    ingredient, maker = await _org_with_dimension(db, org, async_test_user)
    supplier = Partner(
        organization_id=org.id,
        name='Supplier',
        type='SUPPLIER',
        created_by=async_test_user.id,
    )
    db.add(supplier)
    await db.flush()
    db.add(
        PartnerPricelist(
            organization_id=org.id,
            partner_id=supplier.id,
            product_template_id=ingredient.id,
            unit_price=Decimal('4.20'),
            currency='USD',
            valid_from=date(2000, 1, 1),
        )
    )
    db.add(
        MakerIngredientPrice(
            organization_id=org.id,
            product_template_id=ingredient.id,
            unit_price=Decimal('2.50'),
        )
    )
    await db.commit()

    # No layer: the live quote wins over the price typed once.
    supplier_rollup = await compute_cost_rollup(
        db, org.id, maker.output_template_id, Decimal('1')
    )
    assert supplier_rollup.total == Decimal('8.40')

    # A layer is what the stock actually cost; it outranks both.
    await core_api.valuation.record_receipt_async(
        db, org.id, ingredient.id, Decimal('10'), Decimal('3.00')
    )
    await db.commit()
    layer_rollup = await compute_cost_rollup(
        db, org.id, maker.output_template_id, Decimal('1')
    )
    assert layer_rollup.total == Decimal('6.00')


def test_the_recipe_editor_types_a_price_and_the_line_reads_it_back(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    db_session: Session,
) -> None:
    """The price is typed from the formula's screen, on the ingredient's card.

    A recipe line carries the product's typed price, so the editor can show
    what it is and offer to set it; clearing it removes the fallback instead
    of leaving a stale number behind.
    """
    from app.modules.maker.tests.integration.conftest import post_bom_line

    mk_org.currency = 'EUR'
    kilogram = db_session.scalars(
        select(Uom).where(Uom.organization_id.is_(None), Uom.symbol == 'kg')
    ).one()
    output = ProductTemplate(organization_id=mk_org.id, name='Soap')
    ingredient = ProductTemplate(
        organization_id=mk_org.id, name='Lye', uom_id=kilogram.id
    )
    db_session.add_all([output, ingredient])
    db_session.commit()
    db_session.refresh(output)
    db_session.refresh(ingredient)

    recipe = client.post(
        '/api/v1/maker/recipes',
        headers=mk_auth_headers,
        json={
            'output_template_id': str(output.id),
            'name': 'Lye soap',
            'batch_yield_qty': '10',
        },
    )
    assert recipe.status_code == 201, recipe.text
    recipe_id = recipe.json()['id']
    line = post_bom_line(
        client,
        mk_auth_headers,
        db_session,
        mk_org.id,
        {
            'parent_template_id': str(output.id),
            'child_template_id': str(ingredient.id),
            'qty_per_batch': '0.5',
            'unit': 'kg',
        },
    )
    assert line.status_code == 201, line.text

    typed = client.put(
        f'/api/v1/maker/recipes/ingredient-prices/{ingredient.id}',
        headers=mk_auth_headers,
        json={'unit_price': '8.25'},
    )
    assert typed.status_code == 200, typed.text
    assert typed.json() == {
        'product_template_id': str(ingredient.id),
        'unit_price': '8.25',
    }

    journal = db_session.scalars(
        select(AuditLog).where(AuditLog.target_id == ingredient.id)
    ).one()
    assert journal.snapshot is not None
    # The journal says what the figure is in: money, and per what.
    assert journal.snapshot['price_currency'] == mk_org.currency
    assert journal.snapshot['price_unit'] == 'kg'

    detail = client.get(f'/api/v1/maker/recipes/{recipe_id}', headers=mk_auth_headers)
    assert detail.status_code == 200, detail.text
    assert detail.json()['lines'][0]['typed_unit_price'] == '8.250000'
    # Nothing else prices the ingredient, so the estimate reached the typed
    # price and the card may say it is the one in use.
    assert detail.json()['lines'][0]['typed_unit_price_in_use'] is True
    # The estimate the recipe detail prints is the typed price at the line's
    # quantity (4.13 in grosze), not a zero nobody can plan from.
    assert Decimal(detail.json()['estimated_unit_cost']) == Decimal('0.413')

    retyped = client.put(
        f'/api/v1/maker/recipes/ingredient-prices/{ingredient.id}',
        headers=mk_auth_headers,
        json={'unit_price': '9.75'},
    )
    assert retyped.status_code == 200, retyped.text
    latest = db_session.scalars(
        select(AuditLog)
        .where(AuditLog.target_id == ingredient.id)
        .order_by(AuditLog.created_at.desc())
    ).first()
    assert latest is not None and latest.snapshot is not None
    assert latest.snapshot['typed_unit_price_before'] == '8.250000'
    assert Decimal(latest.snapshot['typed_unit_price_after']) == Decimal('9.75')

    cleared = client.put(
        f'/api/v1/maker/recipes/ingredient-prices/{ingredient.id}',
        headers=mk_auth_headers,
        json={'unit_price': None},
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()['unit_price'] is None
    detail = client.get(f'/api/v1/maker/recipes/{recipe_id}', headers=mk_auth_headers)
    assert detail.json()['lines'][0]['typed_unit_price'] is None


def test_a_typed_price_per_gram_keeps_the_grosz_of_its_kilogram(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    db_session: Session,
) -> None:
    """6.99 a kilogram typed on a product kept in grams is 0.00699 a gram.

    The typed price is per the product's stock unit. At four places it is
    held as 0.0070 and reads back as 7.00 a kilogram.
    """
    ingredient = ProductTemplate(organization_id=mk_org.id, name='Curing salt')
    db_session.add(ingredient)
    db_session.commit()
    db_session.refresh(ingredient)

    typed = client.put(
        f'/api/v1/maker/recipes/ingredient-prices/{ingredient.id}',
        headers=mk_auth_headers,
        json={'unit_price': '0.00699'},
    )

    assert typed.status_code == 200, typed.text
    db_session.expire_all()
    stored = db_session.scalars(
        select(MakerIngredientPrice).where(
            MakerIngredientPrice.product_template_id == ingredient.id
        )
    ).one()
    assert stored.unit_price == Decimal('0.00699')


def test_a_typed_price_the_layers_outrank_is_marked_unused(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_input_loc: StorageLocation,
    db_session: Session,
) -> None:
    """A typed price beside a stock cost is shown, but not as the one used.

    The card said "Typed price: 8.00" while the estimate read the 7.50 layer,
    so the number a reader saw beside the line was not the number that priced
    it. The line now says whether the estimate actually reached the fallback.
    """
    from app.modules.maker.tests.integration.conftest import post_bom_line

    output = ProductTemplate(organization_id=mk_org.id, name='Salve')
    ingredient = ProductTemplate(organization_id=mk_org.id, name='Oil')
    db_session.add_all([output, ingredient])
    db_session.commit()
    db_session.refresh(output)
    db_session.refresh(ingredient)

    recipe = client.post(
        '/api/v1/maker/recipes',
        headers=mk_auth_headers,
        json={
            'output_template_id': str(output.id),
            'name': 'Salve',
            'batch_yield_qty': '10',
        },
    )
    assert recipe.status_code == 201, recipe.text
    recipe_id = recipe.json()['id']
    line = post_bom_line(
        client,
        mk_auth_headers,
        db_session,
        mk_org.id,
        {
            'parent_template_id': str(output.id),
            'child_template_id': str(ingredient.id),
            'qty_per_batch': '0.5',
            'unit': 'kg',
        },
    )
    assert line.status_code == 201, line.text
    post_on_shelf(
        client,
        mk_auth_headers,
        ingredient,
        mk_input_loc.id,
        '10',
        purchase_price='7.50',
    )
    typed = client.put(
        f'/api/v1/maker/recipes/ingredient-prices/{ingredient.id}',
        headers=mk_auth_headers,
        json={'unit_price': '8.25'},
    )
    assert typed.status_code == 200, typed.text

    body = client.get(
        f'/api/v1/maker/recipes/{recipe_id}', headers=mk_auth_headers
    ).json()
    assert body['lines'][0]['typed_unit_price'] == '8.250000'
    assert body['lines'][0]['typed_unit_price_in_use'] is False
    # The layer of 7.50 per kilogram prices the line: 0.5 kg, ten to a batch.
    assert Decimal(body['estimated_unit_cost']) == Decimal('0.375')


def test_a_line_names_the_unit_its_typed_price_is_per(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    db_session: Session,
) -> None:
    """A typed price is per the stock unit, which a line in kg does not name.

    Curing salt kept in grams and written on the formula in kilograms: the
    read says grams, so the editor converts 4 a kilogram into 0.004 a gram
    without reading each product on its own.
    """
    from app.core.testing import ModuleTestHelper
    from app.modules.maker.tests.integration.conftest import post_bom_line

    grams = ModuleTestHelper(db_session).get_uom('g')
    output = ProductTemplate(organization_id=mk_org.id, name='Bacon')
    salt = ProductTemplate(
        organization_id=mk_org.id, name='Curing salt', uom_id=grams.id
    )
    db_session.add_all([output, salt])
    db_session.commit()
    db_session.refresh(output)
    db_session.refresh(salt)

    recipe = client.post(
        '/api/v1/maker/recipes',
        headers=mk_auth_headers,
        json={
            'output_template_id': str(output.id),
            'name': 'Bacon',
            'batch_yield_qty': '1',
        },
    )
    assert recipe.status_code == 201, recipe.text
    line = post_bom_line(
        client,
        mk_auth_headers,
        db_session,
        mk_org.id,
        {
            'parent_template_id': str(output.id),
            'child_template_id': str(salt.id),
            'qty_per_batch': '0.22',
            'unit': 'kg',
        },
    )
    assert line.status_code == 201, line.text

    detail = client.get(
        f'/api/v1/maker/recipes/{recipe.json()["id"]}', headers=mk_auth_headers
    )

    assert detail.status_code == 200, detail.text
    assert detail.json()['lines'][0]['stock_uom_id'] == str(grams.id)


def test_a_line_reads_the_price_the_estimate_used_and_where_from(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    mk_org: Organization,
    mk_input_loc: StorageLocation,
    db_session: Session,
) -> None:
    """Stock entered with a price prices the line, and the read says so.

    The card offered "Set price" on an ingredient whose price had just been
    entered with its stock: the read said which price was not in use but
    never which one was.
    """
    from app.core.testing import ModuleTestHelper
    from app.modules.maker.tests.integration.conftest import post_bom_line

    grams = ModuleTestHelper(db_session).get_uom('g')
    output = ProductTemplate(organization_id=mk_org.id, name='Sausage')
    pepper = ProductTemplate(organization_id=mk_org.id, name='Pepper', uom_id=grams.id)
    casing = ProductTemplate(organization_id=mk_org.id, name='Casing')
    marinade = ProductTemplate(organization_id=mk_org.id, name='Marinade')
    oil = ProductTemplate(organization_id=mk_org.id, name='Oil')
    db_session.add_all([output, pepper, casing, marinade, oil])
    db_session.commit()
    for template in (output, pepper, casing, marinade, oil):
        db_session.refresh(template)

    def recipe_for(template: ProductTemplate) -> str:
        created = client.post(
            '/api/v1/maker/recipes',
            headers=mk_auth_headers,
            json={
                'output_template_id': str(template.id),
                'name': template.name,
                'batch_yield_qty': '1',
            },
        )
        assert created.status_code == 201, created.text
        return str(created.json()['id'])

    def add_line(parent: ProductTemplate, child: ProductTemplate, unit: str) -> None:
        added = post_bom_line(
            client,
            mk_auth_headers,
            db_session,
            mk_org.id,
            {
                'parent_template_id': str(parent.id),
                'child_template_id': str(child.id),
                'qty_per_batch': '1',
                'unit': unit,
            },
        )
        assert added.status_code == 201, added.text

    recipe_id = recipe_for(output)
    recipe_for(marinade)
    add_line(marinade, oil, 'l')
    add_line(output, pepper, 'kg')
    add_line(output, casing, 'pc')
    add_line(output, marinade, 'l')
    post_on_shelf(
        client,
        mk_auth_headers,
        pepper,
        mk_input_loc.id,
        '500',
        purchase_price='0.032',
    )

    body = client.get(
        f'/api/v1/maker/recipes/{recipe_id}', headers=mk_auth_headers
    ).json()

    lines = {line['child_template_name']: line for line in body['lines']}
    # Per gram, the stock unit, although the line is written in kilograms.
    assert lines['Pepper']['price_source'] == 'layers'
    assert lines['Pepper']['used_unit_price'] == '0.032000'
    assert lines['Pepper']['stock_uom_id'] == str(grams.id)
    assert lines['Casing']['price_source'] == 'unknown'
    assert lines['Casing']['used_unit_price'] is None
    # Made through its own recipe, so no price of its own is asked of it.
    assert lines['Marinade']['price_source'] == 'recipe'
    assert lines['Marinade']['used_unit_price'] is None

    typed = client.put(
        f'/api/v1/maker/recipes/ingredient-prices/{casing.id}',
        headers=mk_auth_headers,
        json={'unit_price': '0.40'},
    )
    assert typed.status_code == 200, typed.text
    body = client.get(
        f'/api/v1/maker/recipes/{recipe_id}', headers=mk_auth_headers
    ).json()
    lines = {line['child_template_name']: line for line in body['lines']}
    assert lines['Casing']['price_source'] == 'typed'
    assert lines['Casing']['used_unit_price'] == '0.400000'
    assert lines['Casing']['typed_unit_price_in_use'] is True
