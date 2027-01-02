"""The records that give each module screen of the QA organizations a row.

Every step writes only what is missing, so a second run changes nothing and leaves
the demo seeder's rows alone. ``several`` tells the two filled organizations apart;
``home`` is filled by ``_qa_seed_trade_and_settings``.
Writes go through the screens' services, so every row is one the application could
have made.

Kept out of ``commands_qa`` like ``_qa_sales_seed``: importing the command module
must not pull module tables into ``Base.metadata``.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from typing import cast
from uuid import UUID

from sqlalchemy import ColumnElement, func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

import app.modules.purchase_orders as purchase_orders
from app import database
from app.cli._qa_seed_rentals_and_kitchen import seed_rentals_and_kitchen
from app.cli._qa_seed_trade_and_settings import seed_home, seed_trade_and_settings
from app.core.contracts import UserContextDTO
from app.core.interceptors import interceptor_pipeline
from app.core.public_api import core_api
from app.database import Base
from app.models.category import Category
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import LocationUsage, StorageLocation
from app.models.user import User
from app.modules.equipment._assignment_service import checkout
from app.modules.equipment.equipment_api import equipment_api
from app.modules.equipment.interceptors import EquipmentItemInterceptor
from app.modules.equipment.model_service import create_equipment_model
from app.modules.equipment.models import EquipmentAssignment
from app.modules.equipment.schemas import AssignmentCreate
from app.modules.example_widgets.models import Widget
from app.modules.example_widgets.schemas import WidgetCreate
from app.modules.example_widgets.service import create_widget
from app.modules.maker import production_service, recipe_service
from app.modules.maker._schemas_production import ProductionOrderCreate
from app.modules.maker._schemas_recipes import BoMLineCreateForRecipe
from app.modules.maker._schemas_recipes import RecipeCreate as FormulaCreate
from app.modules.maker.models import MakerRecipe, ProductionOrder
from app.modules.purchase_orders import pricelist_service, reorder_service
from app.modules.purchase_orders._service_crud import create_purchase_order
from app.modules.purchase_orders.models import (
    PartnerPricelist,
    PurchaseOrder,
    ReorderRule,
)
from app.modules.purchase_orders.schemas import (
    PurchaseOrderCreate,
    PurchaseOrderLineCreate,
)
from app.modules.recipes._collections import (
    add_recipe_to_collection_async,
    create_collection_async,
)
from app.modules.recipes._crud import create_recipe
from app.modules.recipes.models.collections import RecipeCollection
from app.modules.recipes.models.extras import UnitConversion
from app.modules.recipes.models.recipe import Recipe
from app.modules.recipes.schemas import (
    RecipeCollectionCreate,
    RecipeCreate,
    RecipeIngredientCreate,
)
from app.modules.recipes.unit_conversion_service import create_conversion
from app.modules.rentals import _kits
from app.modules.rentals._blocks import set_buffer_rule
from app.modules.rentals.models import RentalBufferRule, RentalKit
from app.modules.rentals.schemas import BufferRuleIn, KitCreate, KitMemberIn
from app.modules.shopping_lists._item_crud import add_single_item
from app.modules.shopping_lists._list_crud import create_shopping_list
from app.modules.shopping_lists.models import ShoppingList
from app.modules.shopping_lists.schemas import ShoppingListItemCreate
from app.modules.warehouse import inventory_period_service as periods
from app.modules.warehouse._document_workflow_crud import create_document
from app.modules.warehouse._document_workflow_transitions import confirm_document
from app.modules.warehouse._picking_helpers import (
    start_pick_session_over_documents_async,
)
from app.modules.warehouse._receiving_helpers import start_receive_session_async
from app.modules.warehouse._receiving_session_ops import confirm_short_receive_async
from app.modules.warehouse.document_profile_service import get_or_create_profile
from app.modules.warehouse.models import Document
from app.modules.warehouse.schemas import DocumentCreate, DocumentLineCreate
from app.schemas.item import ItemCreate
from app.schemas.storage_location import StorageArchiveRequest
from app.services.items._create import _default_piece_uom_id_async, create_item_async
from app.services.items._lifecycle import delete_item
from app.services.storage._writes import archive_storage

#: How many of each a list that should read as a list gets.
SEVERAL = 3

#: The product the screens' documents, prices and rules stand on; the one-row
#: organization uses its own.
MANY_PRODUCT = 'QA Stock Product'

#: The maker formula whose planned run is short of its ingredient.
SHORT_FORMULA = 'QA formula'


class _Seed:
    """One organization being filled: who writes, and what they write on."""

    def __init__(
        self, db: AsyncSession, org: Organization, user: User, *, several: bool
    ) -> None:
        self.db = db
        self.org_id: UUID = org.id
        self.user = user
        self.context = UserContextDTO(
            id=user.id,
            email=user.email,
            role=user.role,
            organization_id=org.id,
            is_superuser=False,
        )
        self.several = several
        self.wanted = SEVERAL if several else 1
        self.created: dict[str, int] = {}

    def note(self, key: str, count: int = 1) -> None:
        self.created[key] = self.created.get(key, 0) + count

    def _select(self, model: type[Base], where: tuple[ColumnElement[bool], ...]):
        columns = model.__table__.c
        return (
            select(model)
            .where(columns.organization_id == self.org_id, *where)
            .order_by(columns.id)
            .limit(1)
        )

    async def first[M: Base](
        self, model: type[M], *where: ColumnElement[bool]
    ) -> M | None:
        return (await self.db.scalars(self._select(model, where))).first()

    async def one[M: Base](self, model: type[M], *where: ColumnElement[bool]) -> M:
        """``first``, for a row an earlier step is known to have written."""
        return (await self.db.scalars(self._select(model, where))).one()

    async def count(self, model: type[Base], *where: ColumnElement[bool]) -> int:
        return (
            await self.db.scalar(
                select(func.count())
                .select_from(model)
                .where(model.__table__.c.organization_id == self.org_id, *where)
            )
            or 0
        )

    # -- the rows everything else stands on ---------------------------------

    async def product(self, name: str) -> ProductTemplate:
        template = await self.first(ProductTemplate, ProductTemplate.name == name)
        if template is None:
            template = ProductTemplate(
                organization_id=self.org_id,
                name=name,
                uom_id=await _default_piece_uom_id_async(self.db, self.org_id),
            )
            self.db.add(template)
            await self.db.flush()
        return template

    async def location(self, name: str, tag: str | None = None) -> StorageLocation:
        location = await self.first(StorageLocation, StorageLocation.name == name)
        if location is None:
            location = StorageLocation(
                organization_id=self.org_id,
                name=name,
                context_tag=tag,
                created_by=self.user.id,
            )
            self.db.add(location)
            await self.db.flush()
        return location

    async def equipment_room(self) -> StorageLocation:
        """The profile's equipment place, or one of the fixture's own."""
        room = await self.first(
            StorageLocation,
            StorageLocation.context_tag == 'equipment',
            StorageLocation.usage == LocationUsage.INTERNAL,
            StorageLocation.settings['archived'].as_boolean().isnot(True),
        )
        return room or await self.location('QA Equipment Room', 'equipment')

    async def shelf_of(self, product: ProductTemplate) -> UUID:
        """Where *product* already stands.

        Another untagged shelf would give an order several places to be dispatched
        from, and so no default.
        """
        record = await self.one(
            Item, Item.template_id == product.id, Item.is_deleted.is_(False)
        )
        return record.storage_location_id

    async def category(self, tag: str | None) -> Category:
        category = await self.first(
            Category,
            Category.context_tag == tag if tag else Category.context_tag.is_(None),
        )
        if category is None:
            category = Category(
                organization_id=self.org_id,
                name='QA Equipment' if tag else 'QA Category',
                icon='box',
                context_tag=tag,
            )
            self.db.add(category)
            await self.db.flush()
        return category

    async def record(
        self,
        template: ProductTemplate,
        location: StorageLocation,
        quantity: int,
        tag: str | None = None,
    ) -> Item:
        return await create_item_async(
            self.db,
            ItemCreate(
                name=template.name,
                quantity=quantity,
                location_id=location.id,
                category_id=(await self.category(tag)).id,
                template_id=template.id,
            ),
            self.context,
        )

    async def supplier(self) -> Partner:
        partner = await self.first(Partner, Partner.type.in_(('SUPPLIER', 'BOTH')))
        if partner is None:
            partner = Partner(
                organization_id=self.org_id,
                name='QA Supplier',
                type='SUPPLIER',
                created_by=self.user.id,
            )
            self.db.add(partner)
            await self.db.flush()
        return partner

    async def stocked_product(self) -> ProductTemplate:
        """The product the steps below use, with stock on a shelf.

        Its threshold stands above that stock, so replenishment has a proposal.
        """
        if self.several:
            template = await self.product(MANY_PRODUCT)
            if await self.count(Item, Item.template_id == template.id) == 0:
                await self.record(template, await self.location('QA Stock Shelf'), 20)
        else:
            template = await self.one(
                ProductTemplate, ProductTemplate.name == 'QA Product'
            )
        if not template.min_quantity:
            template.min_quantity = 50 if self.several else 5
            await self.db.flush()
        return template


# ---------------------------------------------------------------------------
# Inventory
# ---------------------------------------------------------------------------


async def _archived(seed: _Seed, product: ProductTemplate) -> None:
    """Archived products and places.

    The equipment archive lists untagged places beside its own, so one untagged
    place is the single row of both; only a long list gets module places too.
    """
    archived = StorageLocation.settings['archived'].as_boolean().is_(True)
    kinds: list[tuple[str | None, str, ColumnElement[bool]]] = [
        (None, 'QA Old Shelf', StorageLocation.context_tag.is_(None))
    ]
    if seed.several:
        of_equipment = StorageLocation.context_tag == 'equipment'
        kinds.append(('equipment', 'QA Old Cabinet', of_equipment))
    shelves = [
        await seed.location(f'{name} {number}', tag)
        for tag, name, _ in kinds
        for number in range(1, seed.wanted + 1)
    ]

    # The records are written before their shelves are archived.
    missing = seed.wanted - await seed.count(Item, Item.is_deleted.is_(True))
    for shelf in shelves[: max(0, missing)]:
        item = await seed.record(product, shelf, 1)
        await delete_item(seed.db, item, seed.context)
        seed.note('archived_item')

    for tag, _, of_this_kind in kinds:
        missing = seed.wanted - await seed.count(
            StorageLocation, of_this_kind, archived
        )
        for shelf in [s for s in shelves if s.context_tag == tag][: max(0, missing)]:
            await archive_storage(seed.db, shelf, StorageArchiveRequest(), seed.context)
            seed.note('archived_location')


# ---------------------------------------------------------------------------
# Purchasing
# ---------------------------------------------------------------------------


async def _purchasing(seed: _Seed, product: ProductTemplate) -> None:

    supplier = await seed.supplier()

    # One offer per quantity break: the same offer twice is refused.
    for number in range(await seed.count(PartnerPricelist), seed.wanted):
        await pricelist_service.create_async(
            seed.db,
            organization_id=seed.org_id,
            partner_id=supplier.id,
            product_template_id=product.id,
            unit_price=Decimal(10 - number),
            currency=await pricelist_service.house_currency_async(seed.db, seed.org_id),
            min_quantity=Decimal(1 + 10 * number),
            valid_from=date.today(),
            valid_to=None,
            uom_id=product.uom_id,
            notes=None,
        )
        seed.note('price_entry')

    body = (
        Path(purchase_orders.__file__).parent / 'templates' / 'po_standard.html'
    ).read_text(encoding='utf-8')
    existing = await core_api.templates.list_async(
        seed.db, seed.org_id, module='purchase_orders'
    )
    for number in range(len(existing), seed.wanted):
        await core_api.templates.create_async(
            db=seed.db,
            organization_id=seed.org_id,
            module='purchase_orders',
            user_id=seed.user.id,
            name=f'QA order layout {number + 1}',
            body_html=body,
            document_type='STANDARD',
            is_default=False,
        )
        seed.note('order_template')

    if await seed.count(PurchaseOrder) == 0:
        await create_purchase_order(
            seed.db,
            seed.org_id,
            PurchaseOrderCreate(
                partner_id=supplier.id,
                lines=[
                    PurchaseOrderLineCreate(
                        product_template_id=product.id,
                        quantity_ordered=Decimal('5'),
                        unit_price=Decimal('10'),
                    )
                ],
            ),
            seed.user.id,
        )
        seed.note('purchase_order')

    if await seed.count(ReorderRule) == 0:
        threshold = Decimal(str(product.min_quantity))
        await reorder_service.create_async(
            seed.db,
            organization_id=seed.org_id,
            product_template_id=product.id,
            storage_location_id=await seed.shelf_of(product),
            min_quantity=threshold,
            max_quantity=threshold * 2,
            preferred_partner_id=supplier.id,
        )
        seed.note('reorder_rule')


# ---------------------------------------------------------------------------
# Equipment and rentals
# ---------------------------------------------------------------------------


async def _equipment(seed: _Seed) -> None:
    """Assets issued to people who can sign in, a layout, a kit and a buffer."""

    assets = await equipment_api.list_bookable_assets_async(seed.db, seed.org_id)
    if not assets:
        model = await create_equipment_model(
            seed.db, seed.org_id, 'QA Asset', user_id=seed.user.id
        )
        template = await seed.db.get_one(ProductTemplate, model.id)
        room = await seed.equipment_room()
        for _ in range(seed.wanted):
            await seed.record(template, room, 1, 'equipment')
            seed.note('asset')
        assets = await equipment_api.list_bookable_assets_async(seed.db, seed.org_id)

    # The signed-in administrator's own screen, and the ordinary member's.
    holders = [seed.user]
    if seed.several:
        member = (
            await seed.db.scalars(
                select(User)
                .where(
                    User.organization_id == seed.org_id,
                    User.role == 'user',
                    # Assistants hold an ordinary role too, but their placeholder
                    # address cannot be issued an asset.
                    User.is_assistant.is_(False),
                )
                .order_by(User.id)
            )
        ).first()
        holders = [seed.user, seed.user, seed.user, *([member] if member else [])]
    held = await seed.count(
        EquipmentAssignment,
        EquipmentAssignment.checked_in_at.is_(None),
        EquipmentAssignment.assigned_to_email.in_({h.email for h in holders}),
    )
    # From the far end: the demo books its rentals from the near one.
    free = [a for a in reversed(assets) if a.status == 'AVAILABLE']
    for holder, asset in zip(holders[held:], free, strict=False):
        await checkout(
            seed.db,
            seed.org_id,
            AssignmentCreate(
                item_id=asset.id,
                assigned_to_name=holder.full_name,
                assigned_to_email=holder.email,
                # Without a date the asset is taken for good and cannot be booked.
                expected_return_at=datetime.now(UTC) + timedelta(days=14),
            ),
            seed.user.id,
        )
        seed.note('issued_asset')

    if not await core_api.templates.list_async(
        seed.db, seed.org_id, module='equipment'
    ):
        await core_api.templates.create_async(
            db=seed.db,
            organization_id=seed.org_id,
            module='equipment',
            user_id=seed.user.id,
            name='QA hand-over form',
            body_html='<h1>Hand-over form</h1><p>{{item_name}}</p>',
            document_type='DEFAULT',
            is_default=False,
        )
        seed.note('document_template')

    asset = assets[0]
    if await seed.count(RentalKit) == 0:
        await _kits.create_kit(
            seed.db,
            seed.org_id,
            KitCreate(name='QA loan kit', members=[KitMemberIn(item_id=asset.id)]),
            seed.user.id,
        )
        seed.note('rental_kit')
    if await seed.count(RentalBufferRule) == 0:
        record = await seed.db.get_one(Item, asset.id)
        await set_buffer_rule(
            seed.db,
            seed.org_id,
            BufferRuleIn(category_id=record.category_id, hours_after=2),
            seed.user.id,
        )
        seed.note('buffer_rule')


# ---------------------------------------------------------------------------
# Workshop, kitchen and lists
# ---------------------------------------------------------------------------


async def _workshop(seed: _Seed, product: ProductTemplate) -> None:
    """A maker recipe and a planned run that asks for more than is in stock.

    Starting it is refused with the shortage list, so the dialog opens and nothing
    is written.
    """

    recipe = await seed.first(MakerRecipe, MakerRecipe.name == SHORT_FORMULA)
    if recipe is None:
        finished = await seed.product('QA Finished Product')
        recipe = await recipe_service.create_recipe(
            seed.db,
            seed.org_id,
            FormulaCreate(
                output_template_id=finished.id,
                name=SHORT_FORMULA,
                lines=[
                    BoMLineCreateForRecipe(
                        child_template_id=product.id,
                        # More than any of these organizations holds.
                        qty_per_batch=Decimal('1000'),
                        unit='pcs',
                        uom_id=product.uom_id,
                    )
                ],
            ),
            seed.context,
        )
        seed.note('maker_recipe')

    # The last day of this week: the plan opens on the week, and only what
    # spills out of its last column spills out of the page.
    sunday = date.today() + timedelta(days=6 - date.today().weekday())
    if (
        await seed.count(
            ProductionOrder,
            ProductionOrder.recipe_id == recipe.id,
            ProductionOrder.production_date == sunday,
        )
        == 0
    ):
        await production_service.create_order(
            seed.db,
            seed.org_id,
            ProductionOrderCreate(
                output_template_id=recipe.output_template_id,
                recipe_id=recipe.id,
                planned_qty=Decimal('1'),
                output_location_id=await seed.shelf_of(product),
                production_date=sunday,
                confirm_shortage=True,
            ),
            seed.context,
        )
        seed.note('planned_run')


async def _kitchen(seed: _Seed, product: ProductTemplate) -> None:

    if await seed.count(Recipe) == 0:
        await create_recipe(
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
                    ),
                    # One line without a product, and one tag: the single row of
                    # the unlinked ingredients and of the tags.
                    *(
                        []
                        if seed.several
                        else [
                            RecipeIngredientCreate(
                                name='QA salt',
                                quantity=Decimal(1),
                                uom_id=product.uom_id,
                            )
                        ]
                    ),
                ],
                tags=['QA tag'],
            ),
            seed.org_id,
            seed.user.id,
        )
        seed.note('recipe')

    for number in range(await seed.count(RecipeCollection), seed.wanted):
        collection = await create_collection_async(
            seed.db,
            seed.org_id,
            seed.user.id,
            RecipeCollectionCreate(name=f'QA collection {number + 1}'),
        )
        seed.note('collection')
        # Only a long list fills one collection with a recipe; an empty collection
        # is the only thing offering the existing-recipes picker.
        if number == 0 and seed.several:
            recipe = await seed.one(Recipe)
            await add_recipe_to_collection_async(
                seed.db, seed.org_id, collection.id, recipe.id
            )

    for number in range(await seed.count(UnitConversion), seed.wanted):
        await create_conversion(
            seed.db,
            seed.org_id,
            None,
            f'QA flour {number + 1}',
            'cup',
            Decimal('125'),
            'g',
        )
        seed.note('unit_conversion')

    if await seed.count(ShoppingList) == 0:
        shopping_list = await create_shopping_list(
            seed.db, seed.org_id, seed.user.id, 'QA shopping list', None
        )
        # Its own wording: naming the short product would count as already listed
        # and close replenishment.
        await add_single_item(
            seed.db,
            shopping_list.id,
            ShoppingListItemCreate(name='QA napkins', quantity=Decimal('1')),
            seed.org_id,
        )
        seed.note('shopping_list')


async def _widgets(seed: _Seed) -> None:

    for number in range(await seed.count(Widget), seed.wanted):
        await create_widget(
            seed.db,
            seed.org_id,
            WidgetCreate(name=f'QA widget {number + 1}', quantity=number + 1),
            seed.user.id,
        )
        seed.note('widget')


# ---------------------------------------------------------------------------
# Warehouse
# ---------------------------------------------------------------------------


async def _warehouse(seed: _Seed, product: ProductTemplate) -> None:
    """A closed month, a delivery received but not yet booked, a picking walk.

    The delivery stays confirmed with receiving finished: its screen then opens on
    the receiving summary.
    """

    # Built and committed on first use: do it before anything here is loaded.
    await get_or_create_profile(seed.db, seed.org_id)

    # January of the panel's own year; in January, the December before it.
    today = datetime.now(UTC).date()
    year, month = (today.year, 1) if today.month > 1 else (today.year - 1, 12)
    period = await periods.get_period(seed.db, seed.org_id, year, month)
    if not periods.period_is_closed(period):
        await periods.close_period(seed.db, seed.org_id, year, month, seed.user.id)
        seed.note('closed_period')

    if await seed.first(Document, Document.external_reference == 'QA-RECEIVED') is None:
        supplier = await seed.supplier()
        document = await _confirmed_document(
            seed, 'PZ', 'QA-RECEIVED', product, Decimal('2'), supplier.id
        )
        session = await start_receive_session_async(
            seed.db, document.id, seed.org_id, seed.user.id
        )
        for line in list(session.lines):
            await confirm_short_receive_async(
                seed.db, session.id, seed.org_id, line.id, line.expected_quantity
            )
        seed.note('received_delivery')

    # One session over several deliveries takes several documents, and the
    # one-row board holds exactly one.
    if not seed.several:
        return
    if await seed.first(Document, Document.external_reference == 'QA-PICK-1') is None:
        customer = await seed.first(Partner, Partner.type.in_(('CUSTOMER', 'BOTH')))
        ids = [
            (
                await _confirmed_document(
                    seed,
                    'WZ',
                    f'QA-PICK-{number}',
                    product,
                    Decimal('2'),
                    customer.id if customer else None,
                )
            ).id
            for number in (1, 2)
        ]
        await start_pick_session_over_documents_async(
            seed.db, ids, seed.org_id, seed.user.id
        )
        seed.note('picking_session')


async def _confirmed_document(
    seed: _Seed,
    doc_type: str,
    reference: str,
    product: ProductTemplate,
    quantity: Decimal,
    partner_id: UUID | None,
) -> Document:

    record = (
        await seed.db.scalars(
            select(Item)
            .join(StorageLocation, Item.storage_location_id == StorageLocation.id)
            .where(
                Item.organization_id == seed.org_id,
                Item.template_id == product.id,
                Item.is_deleted.is_(False),
                StorageLocation.usage == LocationUsage.INTERNAL,
                Item.quantity > 0,
            )
            .limit(1)
        )
    ).one()
    shelf = record.storage_location_id
    received = doc_type == 'PZ'
    document = await create_document(
        seed.db,
        seed.org_id,
        DocumentCreate(
            type=doc_type,
            partner_id=partner_id,
            source_location_id=None if received else shelf,
            target_location_id=shelf if received else None,
            external_reference=reference,
            lines=[
                DocumentLineCreate(
                    # A dispatch names the record its goods come off.
                    item_id=None if received else record.id,
                    product_template_id=product.id,
                    expected_quantity=quantity,
                    unit_price=Decimal('10'),
                )
            ],
        ),
        seed.user.id,
    )
    await seed.db.flush()
    return await confirm_document(seed.db, seed.org_id, document.id, seed.user.id)


# ---------------------------------------------------------------------------
# Entry points
# ---------------------------------------------------------------------------


async def seed_screens(
    db: AsyncSession, org: Organization, user: User, *, several: bool
) -> dict[str, int]:
    """Give every module screen of *org* something to show.

    The caller commits. Returns what was written, per kind of record.
    """
    seed = _Seed(db, org, user, several=several)
    product = await seed.stocked_product()
    await _archived(seed, product)
    await _purchasing(seed, product)
    await _equipment(seed)
    await _workshop(seed, product)
    await _kitchen(seed, product)
    await _widgets(seed)
    await _warehouse(seed, product)
    await seed_rentals_and_kitchen(seed, product, SHORT_FORMULA)
    # Last: the approval flow it switches on holds what the steps above would write.
    await seed_trade_and_settings(seed, product)
    return seed.created


async def empty_the_floor(
    db: AsyncSession, org: Organization, user: User
) -> dict[str, int]:
    """Archive every location, for the screens of a warehouse with no places."""

    seed = _Seed(db, org, user, several=False)
    locations = (
        await db.scalars(
            select(StorageLocation).where(
                StorageLocation.organization_id == org.id,
                StorageLocation.usage == LocationUsage.INTERNAL,
            )
        )
    ).all()
    for location in locations:
        if (location.settings or {}).get('archived') is True:
            continue
        await archive_storage(db, location, StorageArchiveRequest(), seed.context)
        seed.note('archived_location')
    return seed.created


async def seed_variant(
    variant: str, organization_id: UUID, admin_id: UUID
) -> dict[str, int]:
    """Run what *variant* needs in a session of its own, and commit it."""
    database.init_async_engine()
    factory = cast('async_sessionmaker[AsyncSession]', database.AsyncSessionLocal)
    async with factory() as db:
        org = await db.get_one(Organization, organization_id)
        admin = await db.get_one(User, admin_id)
        if variant == 'blank':
            counts = await empty_the_floor(db, org, admin)
        elif variant == 'home':
            seed = _Seed(db, org, admin, several=False)
            await seed_home(seed)
            counts = seed.created
        else:
            # Startup wires this in a server; without it an equipment-category
            # record is not an asset anybody can be issued.
            interceptor_pipeline.register_item_interceptor(EquipmentItemInterceptor())
            counts = await seed_screens(db, org, admin, several=variant == 'many')
        await db.commit()
        return counts
