"""`qa fixture` — every module screen of the QA organizations has its state.

Each test runs the fixture the way the command does and asks the application
what a screen would find: a row in the one-record organization is exactly one,
a list in the large one has several, and the blank one holds nothing. The
warehouse records, where one screen's single state needs several documents, are in
``test_the_qa_fixture_holds_warehouse_records.py``.
"""

from __future__ import annotations

import asyncio
from datetime import date

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import database
from app.cli import commands_qa
from app.core.contracts import UserContextDTO
from app.core.template_models import DocumentTemplate
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import LocationUsage, StorageLocation
from app.models.user import User
from app.modules.equipment.models import EquipmentAssignment
from app.modules.example_widgets.models import Widget
from app.modules.maker import production_service
from app.modules.maker.exceptions import InsufficientStockError
from app.modules.maker.models import MakerRecipe, ProductionOrder
from app.modules.purchase_orders.models import (
    PartnerPricelist,
    PurchaseOrder,
    ReorderRule,
)
from app.modules.recipes.models.collections import RecipeCollection
from app.modules.recipes.models.extras import UnitConversion
from app.modules.recipes.models.recipe import Recipe
from app.modules.rentals.models import RentalBufferRule, RentalKit
from app.modules.sales.models import SalesOrder
from app.modules.shopping_lists.models import ShoppingList
from app.modules.warehouse.models import (
    Document,
    DocumentLine,
    InventoryPeriod,
    WmsPickLine,
    WmsPickSession,
)
from app.modules.warehouse.warehouse_api import warehouse_api
from app.services.items.low_stock import low_stock_template_ids
from tests.integration._demo_world import _forget_the_app_pool_connections

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


class _Org:
    def __init__(self, db: Session, variant: str) -> None:
        self.db = db
        self.admin = db.scalars(
            select(User).where(User.email == commands_qa._email(variant))
        ).one()
        self.org = db.get(Organization, self.admin.organization_id)

    def count(self, model, *where) -> int:
        return self.db.scalar(
            select(func.count())
            .select_from(model)
            .where(model.organization_id == self.org.id, *where)
        )

    def places(self, tag: str | None, *, archived: bool) -> int:
        flag = StorageLocation.settings['archived'].as_boolean()
        return self.count(
            StorageLocation,
            StorageLocation.usage == LocationUsage.INTERNAL,
            StorageLocation.context_tag == tag
            if tag
            else StorageLocation.context_tag.is_(None),
            flag.is_(True) if archived else flag.isnot(True),
        )


@pytest.fixture
def provisioned(db_session: Session):
    def provision(variant: str) -> _Org:
        commands_qa._provision_variants(
            [variant], commands_qa.DEFAULT_PASSWORD, 'equipment_wms', 20
        )
        db_session.expire_all()
        return _Org(db_session, variant)

    yield provision
    _forget_the_app_pool_connections()


def _screen_records(org: _Org) -> dict[str, int]:
    """How many of each thing a screen lists, by what the fixture promises."""
    return {
        'archived_products': org.count(Item, Item.is_deleted.is_(True)),
        'archived_places': org.places(None, archived=True),
        'archived_equipment_places': org.places('equipment', archived=True),
        'price_entries': org.count(PartnerPricelist),
        'order_templates': org.count(
            DocumentTemplate, DocumentTemplate.module == 'purchase_orders'
        ),
        'collections': org.count(RecipeCollection),
        'unit_conversions': org.count(UnitConversion),
        'widgets': org.count(Widget),
    }


def _issued_to(org: _Org, email: str) -> int:
    return org.count(
        EquipmentAssignment,
        EquipmentAssignment.assigned_to_email == email,
        EquipmentAssignment.checked_in_at.is_(None),
    )


def _short_products(org: _Org) -> int:
    short = low_stock_template_ids(org.org.id).subquery()
    return org.db.scalar(select(func.count()).select_from(short))


def _closed_months(org: _Org) -> int:
    """Months closed now: one opened again keeps the day it was first closed."""
    return org.count(
        InventoryPeriod,
        InventoryPeriod.closed_at.is_not(None),
        InventoryPeriod.reopened_at.is_(None),
    )


def _received_but_not_booked(org: _Org) -> int:
    """Receipts whose receiving session is finished and document still open."""
    return org.db.scalar(
        select(func.count())
        .select_from(WmsPickSession)
        .join(Document, Document.id == WmsPickSession.document_id)
        .where(
            WmsPickSession.organization_id == org.org.id,
            WmsPickSession.status == 'completed',
            Document.type == 'IN',
            Document.status == 'CONFIRMED',
        )
    )


def _default_dispatch_place(org: _Org) -> str | None:
    """The shelf a sales order that names none would leave from."""

    async def read() -> str | None:
        database.init_async_engine()
        async with database.AsyncSessionLocal() as adb:
            place = await warehouse_api.default_dispatch_location_async(adb, org.org.id)
            if place is None:
                return None
            return (await adb.get_one(StorageLocation, place)).name

    return asyncio.run(read())


def _start_refusal(org: _Org) -> str:
    """What starting the short planned run answers, writing nothing."""
    run = org.db.scalars(
        select(ProductionOrder)
        .join(MakerRecipe, MakerRecipe.id == ProductionOrder.recipe_id)
        .where(
            ProductionOrder.organization_id == org.org.id,
            ProductionOrder.status == 'DRAFT',
            MakerRecipe.name == 'QA formula',
        )
    ).one()
    # The last day of the week the plan opens on, whichever day this runs.
    assert run.production_date.isoweekday() == 7
    assert 0 <= (run.production_date - date.today()).days < 7
    context = UserContextDTO(
        id=org.admin.id,
        email=org.admin.email,
        role=org.admin.role,
        organization_id=org.org.id,
        is_superuser=False,
    )

    async def start() -> str:
        database.init_async_engine()
        async with database.AsyncSessionLocal() as adb:
            try:
                await production_service.start_production(
                    adb, org.org.id, run.id, context, started_on=date.today()
                )
            except InsufficientStockError as exc:
                return type(exc).__name__
            return 'started'

    return asyncio.run(start())


def test_the_one_row_organization_has_exactly_one_of_each(provisioned):
    org = provisioned('one')

    # The equipment archive lists the untagged places too, so a tagged one
    # beside the single untagged one would be its second row.
    assert _screen_records(org) == {
        **dict.fromkeys(_screen_records(org), 1),
        'archived_equipment_places': 0,
    }
    for model in (
        PurchaseOrder,
        ReorderRule,
        RentalKit,
        RentalBufferRule,
        MakerRecipe,
        ProductionOrder,
        Recipe,
        ShoppingList,
    ):
        assert org.count(model) == 1, model.__name__
    assert org.count(DocumentTemplate, DocumentTemplate.module == 'equipment') == 1
    # A type the module does not offer, as an older database can hold: the
    # templates screen has a row that must be named in words.
    assert (
        org.db.scalars(
            select(DocumentTemplate.document_type).where(
                DocumentTemplate.organization_id == org.org.id,
                DocumentTemplate.module == 'equipment',
            )
        ).one()
        == 'DEFAULT'
    )
    assert _issued_to(org, org.admin.email) == 1
    assert org.count(EquipmentAssignment) == 1
    # Due back on a day, so the one asset is still there to be booked later.
    assert (
        org.count(EquipmentAssignment, EquipmentAssignment.expected_return_at.is_(None))
        == 0
    )
    assert _closed_months(org) == 1
    assert _received_but_not_booked(org) == 1
    assert _short_products(org) == 1
    assert _start_refusal(org) == 'InsufficientStockError'
    assert 'example_widgets' in org.org.enabled_modules
    # A second shelf or equipment store would leave an order with no default
    # place to leave from, and the location screens with two rows.
    assert _default_dispatch_place(org) == 'Main Warehouse'
    assert org.places('equipment', archived=False) == 1
    # The one asset, and every live record on a shelf and not a virtual place.
    live = org.db.execute(
        select(Item.name, StorageLocation.usage)
        .join(StorageLocation, Item.storage_location_id == StorageLocation.id)
        .where(Item.organization_id == org.org.id, Item.is_deleted.is_(False))
    ).all()
    assert [name for name, _ in live].count('QA Asset') == 1
    assert {usage for _, usage in live} == {LocationUsage.INTERNAL}


def test_the_large_organization_has_several_of_each(provisioned):
    org = provisioned('many')

    records = _screen_records(org)
    assert all(count >= 3 for count in records.values()), records
    for model in (
        RentalKit,
        RentalBufferRule,
        MakerRecipe,
        ProductionOrder,
        Recipe,
        ShoppingList,
        ReorderRule,
    ):
        assert org.count(model) >= 1, model.__name__
    member = commands_qa._email('many', '-user')
    assert _issued_to(org, org.admin.email) >= 2
    assert _issued_to(org, member) == 1
    assert org.count(DocumentTemplate, DocumentTemplate.module == 'equipment') >= 1
    assert _closed_months(org) == 3
    assert _received_but_not_booked(org) == 1
    assert _short_products(org) >= 1
    assert _start_refusal(org) == 'InsufficientStockError'

    deliveries_per_open_walk = org.db.execute(
        select(func.count(func.distinct(DocumentLine.document_id)))
        .select_from(WmsPickSession)
        .join(WmsPickLine, WmsPickLine.session_id == WmsPickSession.id)
        .join(DocumentLine, DocumentLine.id == WmsPickLine.document_line_id)
        .join(Document, Document.id == DocumentLine.document_id)
        .where(
            WmsPickSession.organization_id == org.org.id,
            WmsPickSession.status == 'active',
            Document.type == 'OUT',
        )
        .group_by(WmsPickSession.id)
    ).scalars()
    # One walk over two dispatches, and one of a single line.
    assert sorted(deliveries_per_open_walk) == [1, 2]


def test_the_blank_organization_has_the_modules_and_nothing_in_them(provisioned):
    org = provisioned('blank')

    assert {'sales', 'warehouse', 'example_widgets'} <= set(org.org.enabled_modules)
    for model in (
        Item,
        ProductTemplate,
        Partner,
        Document,
        SalesOrder,
        Widget,
    ):
        assert org.count(model) == 0, model.__name__
    assert org.places(None, archived=False) == 0
    assert org.places('equipment', archived=False) == 0


def test_the_empty_organization_keeps_what_its_profile_switched_on(provisioned):
    org = provisioned('empty')

    assert 'sales' not in org.org.enabled_modules
    assert org.count(Item) == 0


@pytest.mark.parametrize('variant', ['one', 'blank'])
def test_a_second_run_adds_nothing(provisioned, variant):
    def tally(org: _Org) -> dict[str, int]:
        models = (Item, ProductTemplate, StorageLocation, Document, Widget, Recipe)
        return {model.__name__: org.count(model) for model in models}

    first = tally(provisioned(variant))
    assert tally(provisioned(variant)) == first
