"""Rental, equipment, recipe and production records of the QA organizations.

The states a screen shows only once somebody has priced, booked, published, retired
or cooked something. Part of ``_qa_screen_seed``, under the same rules: every step
writes only what is missing, through the services the screens use.

One-row organizations hold no second asset, recipe or run, so their retired asset,
late booking, recipe without ingredients and finished run are in the long lists only.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import TYPE_CHECKING
from uuid import UUID, uuid4

from sqlalchemy import select

from app.core.module_sdk import PublicLinkVisit, public_page_owner
from app.core.public_api import core_api
from app.models.item import Item
from app.models.product_template import ProductTemplate
from app.models.public_link import PublicLink
from app.modules.equipment._assets_service import list_equipment_assets_async
from app.modules.equipment._attestation_campaigns import create_campaign
from app.modules.equipment._schemas_attestation import CampaignCreate
from app.modules.equipment.attachment_service import upload_attachment
from app.modules.equipment.equipment_api import equipment_api
from app.modules.equipment.model_service import create_equipment_model
from app.modules.equipment.models import AuditCampaign, EquipmentAttachment
from app.modules.equipment.services import retire_item
from app.modules.maker import production_attachments, production_service, recipe_service
from app.modules.maker._schemas_ingredient_run import (
    IngredientInput,
    IngredientRunInput,
)
from app.modules.maker._schemas_production import ProductionMadeCreate
from app.modules.maker._schemas_recipes import (
    BoMLineCreateForRecipe,
    RecipeCostLineCreate,
)
from app.modules.maker._schemas_recipes import RecipeCreate as FormulaCreate
from app.modules.maker.models import (
    MakerRecipe,
    MakerRecipeCostLine,
    ProductionAttachment,
    ProductionOrder,
)
from app.modules.recipes._crud import create_recipe
from app.modules.recipes._meal_plan import add_entry_async, create_meal_plan_async
from app.modules.recipes._schemas_meal_planner import (
    MealPlanCreate,
    MealPlanEntryCreate,
    MealSlot,
)
from app.modules.recipes.models.meal_plan import MealPlan
from app.modules.recipes.models.recipe import Recipe
from app.modules.recipes.schemas import RecipeCreate, RecipeIngredientCreate
from app.modules.rentals import _blocks, _catalogue, _kits, _money, _price_rules
from app.modules.rentals import _requests as rental_requests
from app.modules.rentals import service as rentals_service
from app.modules.rentals.models import (
    RentalBlock,
    RentalBooking,
    RentalCatalogueEntry,
    RentalKit,
    RentalPriceRule,
    RentalRequest,
)
from app.modules.rentals.schemas import (
    BlockCreate,
    BookingCreate,
    BookingLineIn,
    KitCreate,
    KitMemberIn,
    PickupRequest,
)
from app.modules.rentals.schemas_catalogue import (
    CatalogueRowsUpdate,
    CatalogueSettings,
    RequestIn,
    SelectionLine,
)
from app.modules.rentals.schemas_charges import PriceRuleIn
from app.modules.shopping_lists._list_crud import create_shopping_list
from app.modules.shopping_lists.models import ShoppingList

if TYPE_CHECKING:
    from app.cli._qa_screen_seed import _Seed

#: The long lists lend, block and retire a model of their own, apart from the demo's.
CAMERA = 'QA Camera'
CAMERA_UNITS = 5

_PDF = b'%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n'
_BOOKING_NOTE = 'QA booking'


async def seed_rentals_and_kitchen(
    seed: _Seed, product: ProductTemplate, short_formula: str
) -> None:
    units = await _camera_units(seed) if seed.several else await _the_asset(seed)
    await _asset_paperwork(seed, units[0])
    await _price_list(seed)
    await _booking(seed, units[0])
    await _kits_and_blocks(seed, units)
    await _customer_page(seed)
    await _meal_plans(seed, product)
    await _workshop_records(seed, short_formula)
    await _shopping_lists(seed)


# ---------------------------------------------------------------------------
# Equipment
# ---------------------------------------------------------------------------


async def _the_asset(seed: _Seed) -> list[UUID]:
    assets = await equipment_api.list_bookable_assets_async(seed.db, seed.org_id)
    return [asset.id for asset in assets]


async def _camera_units(seed: _Seed) -> list[UUID]:
    """The cameras still in service; the last one is retired on the first run."""
    model = await seed.first(ProductTemplate, ProductTemplate.name == CAMERA)
    if model is None:
        created = await create_equipment_model(
            seed.db, seed.org_id, CAMERA, user_id=seed.user.id
        )
        model = await seed.db.get_one(ProductTemplate, created.id)
    of_model = Item.template_id == model.id
    room = await seed.equipment_room()
    for _ in range(await seed.count(Item, of_model), CAMERA_UNITS):
        await seed.record(model, room, 1, 'equipment')
        seed.note('asset')
    units = list(
        await seed.db.scalars(
            select(Item.id)
            .where(Item.organization_id == seed.org_id, of_model)
            .order_by(Item.id)
        )
    )

    _, retired, _ = await list_equipment_assets_async(
        seed.db, seed.org_id, status='RETIRED', limit=1
    )
    if not retired:
        await retire_item(seed.db, seed.org_id, units[-1], seed.context)
        seed.note('retired_asset')
    return units[:-1]


async def _asset_paperwork(seed: _Seed, asset_id: UUID) -> None:
    if await seed.count(EquipmentAttachment) == 0:
        await upload_attachment(
            seed.db,
            seed.org_id,
            asset_id,
            seed.user.id,
            _PDF,
            'QA manual.pdf',
            'application/pdf',
            'MANUAL',
        )
        seed.note('asset_attachment')

    for number in range(await seed.count(AuditCampaign), seed.wanted):
        await create_campaign(
            seed.db,
            CampaignCreate(
                name=f'QA inventory check {number + 1}',
                deadline=datetime.now(UTC) + timedelta(days=14),
            ),
            seed.org_id,
            seed.user.id,
        )
        seed.note('campaign')


# ---------------------------------------------------------------------------
# Rentals
# ---------------------------------------------------------------------------


async def _price_list(seed: _Seed) -> None:
    """A rule a model; written before the bookings, which keep its prices."""
    assets = await equipment_api.list_bookable_assets_async(seed.db, seed.org_id)
    models = sorted(
        {asset.model for asset in assets if asset.model},
        key=lambda name: (name != CAMERA, name),
    )
    for model in models[: seed.wanted]:
        if await seed.first(RentalPriceRule, RentalPriceRule.model == model):
            continue
        await _price_rules.set_price_rule(
            seed.db,
            seed.org_id,
            PriceRuleIn(
                model=model,
                day=Decimal('40'),
                week=Decimal('200'),
                deposit_amount=Decimal('100'),
                late_fee=Decimal('25'),
            ),
            seed.user.id,
        )
        seed.note('price_rule')


async def _booking(seed: _Seed, unit: UUID) -> None:
    """A priced booking with terms of its own; in the long lists one running late."""
    if await seed.first(RentalBooking, RentalBooking.note == _BOOKING_NOTE):
        return
    now = datetime.now(UTC)
    if seed.several:
        # A hand-over after the end is refused, so the window closes a minute
        # from now and the loan is late from then on.
        starts, ends = now - timedelta(days=3), now + timedelta(minutes=1)
    else:
        # The one asset is issued to the administrator for the first two weeks.
        starts, ends = now + timedelta(days=21), now + timedelta(days=23)
    booking_id = await _book(seed, unit, starts, ends, _BOOKING_NOTE)
    await _money.set_terms_of_booking(
        seed.db,
        seed.org_id,
        booking_id,
        'Return it cleaned and with the battery charged.',
        seed.user.id,
    )
    if seed.several:
        await rentals_service.pickup_booking(
            seed.db,
            seed.org_id,
            booking_id,
            PickupRequest(item_ids=[unit]),
            seed.user.id,
        )
        # Priced and still without terms, for the sheet that writes them.
        await _book(
            seed,
            unit,
            now + timedelta(days=10),
            now + timedelta(days=12),
            'QA next booking',
        )


async def _book(
    seed: _Seed, unit: UUID, starts: datetime, ends: datetime, note: str
) -> UUID:
    booking = await rentals_service.create_booking(
        seed.db,
        seed.org_id,
        BookingCreate(
            # A member as the borrower adds no second partner to a one-row list.
            borrower_user_id=None if seed.several else seed.user.id,
            borrower_name='QA Borrower' if seed.several else None,
            starts_at=starts,
            ends_at=ends,
            note=note,
            lines=[BookingLineIn(item_id=unit)],
        ),
        seed.context,
    )
    seed.note('booking')
    return booking.id


async def _kits_and_blocks(seed: _Seed, units: list[UUID]) -> None:
    # A one-row organization already has its kit, so only the long lists get here.
    for number in range(await seed.count(RentalKit), seed.wanted):
        await _kits.create_kit(
            seed.db,
            seed.org_id,
            KitCreate(name=f'QA kit {number + 1}', members=[KitMemberIn(model=CAMERA)]),
            seed.user.id,
        )
        seed.note('rental_kit')

    # Past the days the bookings and the requests ask for.
    for number in range(await seed.count(RentalBlock), seed.wanted):
        starts = datetime.now(UTC) + timedelta(days=50 + 3 * number)
        await _blocks.create_block(
            seed.db,
            seed.org_id,
            BlockCreate(
                item_id=units[number % len(units)],
                starts_at=starts,
                ends_at=starts + timedelta(days=1),
                reason='QA service',
            ),
            seed.user.id,
        )
        seed.note('rental_block')


async def _customer_page(seed: _Seed) -> None:
    """The page published under its link, and requests sent through it."""
    if await seed.count(RentalCatalogueEntry) == 0:
        await _catalogue.set_settings(
            seed.db,
            seed.org_id,
            CatalogueSettings(
                phone='+48 600 000 000', opening_hours='Mon-Fri 9:00-17:00'
            ),
            seed.user.id,
        )
        listed = await _catalogue.things(seed.db, seed.org_id)
        await _catalogue.update_things(
            seed.db,
            seed.org_id,
            CatalogueRowsUpdate(keys=[row.key for row in listed.things], shown=True),
            seed.user.id,
        )
        seed.note('catalogue_page')

    # Filed under the organization; a request's own link is not the page's.
    if not await seed.first(PublicLink, PublicLink.record_id == seed.org_id):
        owner = await public_page_owner(seed.db, seed.org_id)
        await _catalogue.CATALOGUE_LINKS.issue_async(
            seed.db, seed.org_id, seed.org_id, user_id=seed.user.id, name=owner.name
        )
        seed.note('public_link')

    if await seed.count(RentalRequest):
        return
    listed = await _catalogue.things(seed.db, seed.org_id)
    wanted_name = CAMERA if seed.several else listed.things[0].name
    key = next(row.key for row in listed.things if row.name == wanted_name)
    entry = await seed.one(RentalCatalogueEntry, RentalCatalogueEntry.key == key)
    today = await core_api.organizations.today_async(seed.db, seed.org_id)
    for number in range(1, seed.wanted + 1):
        start = today + timedelta(days=32 + 3 * number)
        await rental_requests.submit(
            seed.db,
            PublicLinkVisit(
                organization_id=seed.org_id, record_id=seed.org_id, link_id=None
            ),
            RequestIn(
                submission_id=uuid4(),
                lines=[SelectionLine(thing_id=entry.id, quantity=1)],
                start_date=start,
                end_date=start + timedelta(days=1),
                name=f'QA Customer {number}',
                phone=f'+48 600 000 00{number}',
                email=f'qa-customer-{number}@example.com',
            ),
        )
        seed.note('rental_request')


# ---------------------------------------------------------------------------
# Recipes
# ---------------------------------------------------------------------------


async def _meal_plans(seed: _Seed, product: ProductTemplate) -> None:
    """A plan with one dish that can be cooked today.

    The long lists add a later plan without dishes and a recipe without ingredients.
    """
    dish = await seed.first(Recipe, Recipe.name == 'QA dish')
    if dish is None:
        dish = await create_recipe(
            seed.db,
            RecipeCreate(
                name='QA dish',
                servings=2,
                ingredients=[
                    RecipeIngredientCreate(
                        name=product.name,
                        template_id=product.id,
                        quantity=Decimal('1'),
                        uom_id=product.uom_id,
                    )
                ],
            ),
            seed.org_id,
            seed.user.id,
        )
        seed.note('recipe')
    if seed.several and not await seed.first(Recipe, Recipe.name == 'QA plain recipe'):
        await create_recipe(
            seed.db,
            RecipeCreate(name='QA plain recipe', servings=2),
            seed.org_id,
            seed.user.id,
        )
        seed.note('recipe')

    today = await core_api.organizations.today_async(seed.db, seed.org_id)
    plans = [('QA today', today, True)]
    if seed.several:
        plans.append(('QA later', today + timedelta(days=7), False))
    for name, start, with_dish in plans:
        if await seed.first(MealPlan, MealPlan.name == name):
            continue
        plan = await create_meal_plan_async(
            seed.db,
            MealPlanCreate(
                name=name, start_date=start, end_date=start + timedelta(days=6)
            ),
            seed.org_id,
            seed.user.id,
        )
        seed.note('meal_plan')
        if with_dish:
            await add_entry_async(
                seed.db,
                plan.id,
                MealPlanEntryCreate(
                    date=start, slot=MealSlot.DINNER, recipe_id=dish.id, servings=2
                ),
                seed.org_id,
            )


# ---------------------------------------------------------------------------
# Production
# ---------------------------------------------------------------------------


async def _workshop_records(seed: _Seed, short_formula: str) -> None:
    """A cost line and a run with one file; the long lists add a finished run."""
    formula = await seed.one(MakerRecipe, MakerRecipe.name == short_formula)
    if not await seed.first(
        MakerRecipeCostLine, MakerRecipeCostLine.recipe_id == formula.id
    ):
        await recipe_service.create_cost_line(
            seed.db,
            seed.org_id,
            formula.id,
            RecipeCostLineCreate(
                kind='PACKAGING', label='QA jar', amount=Decimal('1.50')
            ),
            seed.context,
        )
        seed.note('cost_line')

    if seed.several:
        await _bare_formula(seed)
        run_id = await _finished_run(seed)
    else:
        run = await seed.one(ProductionOrder, ProductionOrder.recipe_id == formula.id)
        run_id = run.id
    if await seed.count(ProductionAttachment) == 0:
        await production_attachments.upload_attachment(
            seed.db,
            seed.org_id,
            run_id,
            seed.context,
            content=_PDF,
            original_name='QA run note.pdf',
            content_type='application/pdf',
        )
        seed.note('run_file')


async def _bare_formula(seed: _Seed) -> None:
    if await seed.first(MakerRecipe, MakerRecipe.name == 'QA bare formula'):
        return
    output = await seed.product('QA Unwritten Goods')
    await recipe_service.create_recipe(
        seed.db,
        seed.org_id,
        FormulaCreate(output_template_id=output.id, name='QA bare formula'),
        seed.context,
    )
    seed.note('maker_recipe')


async def _finished_run(seed: _Seed) -> UUID:
    """A run sized by what went in, of a product without a shelf life.

    Its recipe shows a measured yield, and its batch has no best-before date.
    """
    recipe = await seed.first(MakerRecipe, MakerRecipe.name == 'QA ground mix')
    if recipe is not None:
        run = await seed.one(ProductionOrder, ProductionOrder.recipe_id == recipe.id)
        return run.id
    material = await seed.product('QA Ground Material')
    output = await seed.product('QA Ground Goods')
    shelf = await seed.location('QA Stock Shelf')
    await seed.record(material, shelf, 10)
    recipe = await recipe_service.create_recipe(
        seed.db,
        seed.org_id,
        FormulaCreate(
            output_template_id=output.id,
            name='QA ground mix',
            batch_yield_qty=Decimal('2'),
            lines=[
                BoMLineCreateForRecipe(
                    child_template_id=material.id,
                    qty_per_batch=Decimal('1'),
                    unit='pcs',
                    uom_id=material.uom_id,
                )
            ],
        ),
        seed.context,
    )
    seed.note('maker_recipe')
    run = await production_service.record_made(
        seed.db,
        seed.org_id,
        ProductionMadeCreate(
            output_template_id=output.id,
            recipe_id=recipe.id,
            from_ingredients=IngredientRunInput(
                method='LIMITING',
                ingredients=[IngredientInput(template_id=material.id, qty=Decimal(3))],
            ),
            output_location_id=shelf.id,
        ),
        seed.context,
    )
    seed.note('finished_run')
    return run.id


# ---------------------------------------------------------------------------
# Shopping lists
# ---------------------------------------------------------------------------


async def _shopping_lists(seed: _Seed) -> None:
    for number in range(await seed.count(ShoppingList), seed.wanted):
        await create_shopping_list(
            seed.db, seed.org_id, seed.user.id, f'QA shopping list {number + 1}', None
        )
        seed.note('shopping_list')
