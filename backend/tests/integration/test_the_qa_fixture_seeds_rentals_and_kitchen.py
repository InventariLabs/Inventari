"""`qa fixture` — what the rental, equipment, recipe and production screens show."""

from __future__ import annotations

import asyncio
from datetime import date, timedelta

import pytest
from sqlalchemy import select

from app import database
from app.cli import commands_qa
from app.core.file_storage.service import FileStorageService
from app.models.public_link import PublicLink
from app.models.stock_lot import StockLot
from app.modules.equipment.models import AuditCampaign, EquipmentAttachment
from app.modules.maker import ingredient_run
from app.modules.maker.models import (
    BoMLine,
    MakerRecipe,
    MakerRecipeCostLine,
    ProductionAttachment,
    ProductionOrder,
)
from app.modules.recipes.models.meal_plan import MealPlan, MealPlanEntry
from app.modules.recipes.models.recipe import Recipe, RecipeIngredient
from app.modules.rentals import service as rentals_service
from app.modules.rentals.models import (
    RentalBlock,
    RentalBooking,
    RentalCatalogueEntry,
    RentalKit,
    RentalPriceRule,
    RentalRequest,
)
from app.modules.shopping_lists.models import ShoppingList
from tests.integration import (
    test_the_qa_fixture_shows_something_on_every_screen as screens,
)

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

provisioned = screens.provisioned


def _records(org) -> dict[str, int]:
    counts = {
        model.__tablename__: org.count(model)
        for model in (
            AuditCampaign,
            EquipmentAttachment,
            MakerRecipe,
            MakerRecipeCostLine,
            MealPlan,
            ProductionAttachment,
            ProductionOrder,
            Recipe,
            RentalBlock,
            RentalBooking,
            RentalCatalogueEntry,
            RentalKit,
            RentalPriceRule,
            RentalRequest,
            ShoppingList,
        )
    }
    # The customer page's own link, filed under the organization; each request
    # has one more, and other modules publish theirs.
    counts['page_links'] = org.count(
        PublicLink, PublicLink.module == 'rentals', PublicLink.record_id == org.org.id
    )
    return counts


def _dishes(org) -> dict[str, list[date]]:
    """The days each meal plan has a dish on."""
    rows = org.db.execute(
        select(MealPlan.name, MealPlanEntry.date)
        .outerjoin(MealPlanEntry, MealPlanEntry.meal_plan_id == MealPlan.id)
        .where(MealPlan.organization_id == org.org.id, MealPlan.name.like('QA %'))
    ).all()
    plans: dict[str, list[date]] = {}
    for name, day in rows:
        plans.setdefault(name, []).extend([day] if day else [])
    return plans


def _booking(org):
    """The fixture's booking as its screen reads it."""

    async def read():
        database.init_async_engine()
        async with database.AsyncSessionLocal() as adb:
            booking_id = await adb.scalar(
                select(RentalBooking.id).where(
                    RentalBooking.organization_id == org.org.id,
                    RentalBooking.note == 'QA booking',
                )
            )
            booking = await rentals_service.require_booking(adb, org.org.id, booking_id)
            return await rentals_service.booking_schema(adb, booking)

    return asyncio.run(read())


def test_the_one_row_organization_has_one_of_each_record(provisioned):
    org = provisioned('one')

    records = _records(org)
    assert records == dict.fromkeys(records, 1)
    booking = _booking(org)
    assert booking.charges is not None
    assert booking.charges.total > 0
    assert booking.charges.additional_terms
    assert list(_dishes(org)) == ['QA today']
    assert len(_dishes(org)['QA today']) == 1
    unlinked = org.db.scalars(
        select(RecipeIngredient.name)
        .join(Recipe, Recipe.id == RecipeIngredient.recipe_id)
        .where(
            Recipe.organization_id == org.org.id,
            RecipeIngredient.template_id.is_(None),
        )
    ).all()
    assert unlinked == ['QA salt']
    assert org.db.scalars(
        select(Recipe.tags).where(Recipe.organization_id == org.org.id)
    ).all() == [['QA tag']]


def test_the_large_organization_has_the_long_lists_and_the_rare_states(
    provisioned, frozen_clock
):
    org = provisioned('many')

    records = _records(org)
    for model in (
        AuditCampaign,
        MealPlan,
        RentalBlock,
        RentalBooking,
        RentalCatalogueEntry,
        RentalKit,
        RentalPriceRule,
        RentalRequest,
        ShoppingList,
    ):
        assert records[model.__tablename__] >= 3, model.__name__

    today = _dishes(org)['QA today']
    assert len(today) == 1
    assert _dishes(org)['QA later'] == []
    later = org.db.scalars(
        select(MealPlan.start_date).where(
            MealPlan.organization_id == org.org.id, MealPlan.name == 'QA later'
        )
    ).one()
    assert later == today[0] + timedelta(days=7)

    # A recipe and a formula with nothing in them.
    assert org.db.scalars(
        select(Recipe.name).where(
            Recipe.organization_id == org.org.id,
            ~select(RecipeIngredient.id)
            .where(RecipeIngredient.recipe_id == Recipe.id)
            .exists(),
        )
    ).all() == ['QA plain recipe']
    bare = org.db.scalars(
        select(MakerRecipe).where(
            MakerRecipe.organization_id == org.org.id,
            MakerRecipe.name == 'QA bare formula',
        )
    ).one()
    assert (
        org.count(BoMLine, BoMLine.parent_template_id == bare.output_template_id) == 0
    )

    run = org.db.scalars(
        select(ProductionOrder)
        .join(MakerRecipe, MakerRecipe.id == ProductionOrder.recipe_id)
        .where(
            ProductionOrder.organization_id == org.org.id,
            MakerRecipe.name == 'QA ground mix',
        )
    ).one()
    assert run.status == 'COMPLETED'
    batch = org.db.get(StockLot, run.output_lot_id)
    assert batch.expiry_date is None
    assert batch.use_by_date is None

    async def yields():
        database.init_async_engine()
        async with database.AsyncSessionLocal() as adb:
            return await ingredient_run.recipe_yields(adb, org.org.id, run.recipe_id)

    assert asyncio.run(yields()).average_yield_qty is not None

    # The loan is out, and late once its end has passed.
    frozen_clock.shift(timedelta(minutes=2))
    booking = _booking(org)
    assert booking.status == 'PICKED_UP'
    assert booking.is_late
    assert booking.charges.late_fee.amount > 0
    assert booking.charges.additional_terms


@pytest.mark.parametrize('variant', ['one', 'many'])
def test_a_second_run_adds_none_of_these_records(provisioned, variant):
    first = _records(provisioned(variant))

    assert _records(provisioned(variant)) == first


def test_reset_removes_the_files_with_the_rows(provisioned):
    org_id = str(provisioned('one').org.id)
    storage = FileStorageService()
    assert asyncio.run(storage.list_files(org_id))

    async def reset():
        database.init_async_engine()
        async with database.AsyncSessionLocal() as adb:
            await commands_qa.reset_variant_async(adb, 'one')
            await adb.commit()

    asyncio.run(reset())

    assert asyncio.run(storage.list_files(org_id)) == []
