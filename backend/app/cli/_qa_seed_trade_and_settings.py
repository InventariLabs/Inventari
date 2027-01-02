"""Approvals, selling, purchasing and settings records, and the home organization.

Called by ``_qa_screen_seed``, under its rules: only what is missing is written,
through the screens' services, with dates counted from today.
"""

from __future__ import annotations

from datetime import timedelta
from decimal import Decimal
from typing import TYPE_CHECKING

from sqlalchemy import func, select

from app.cli.commands_qa import APPLICANT_EMAIL
from app.core.contracts import API_KEY_DEFAULT_PERMISSIONS
from app.core.public_api import core_api
from app.models.category import Category
from app.models.item import Item
from app.models.organization import OrganizationInvitation
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import LocationUsage, StorageLocation
from app.models.user import RegistrationRequest, User
from app.modules.api_keys.api_key_service import (
    create_api_key_async,
    resolve_key_permissions,
)
from app.modules.api_keys.models import ApiKey
from app.modules.approvals.approvals_api import approvals_api
from app.modules.approvals.models import ApprovalRequest, ApprovalWorkflow
from app.modules.maker.models import ProductionOrder
from app.modules.purchase_orders import pricelist_service, reorder_service
from app.modules.purchase_orders._service_approval import (
    request_purchase_order_approval,
)
from app.modules.purchase_orders._service_crud import (
    create_purchase_order,
    get_purchase_order,
)
from app.modules.purchase_orders._service_settings import upsert_po_settings
from app.modules.purchase_orders.models import (
    PartnerPricelist,
    PurchaseOrder,
    ReorderRule,
)
from app.modules.purchase_orders.schemas import (
    PurchaseOrderCreate,
    PurchaseOrderLineCreate,
)
from app.modules.recipes._crud import create_recipe
from app.modules.recipes._meal_plan import add_entry_async, create_meal_plan_async
from app.modules.recipes._schemas_meal_planner import (
    MealPlanCreate,
    MealPlanEntryCreate,
)
from app.modules.recipes.models.meal_plan import MealPlan
from app.modules.recipes.models.recipe import MealSlot, Recipe
from app.modules.recipes.schemas import RecipeCreate, RecipeIngredientCreate
from app.modules.sales import _prices, _standing
from app.modules.sales._orders import create_order, load_order
from app.modules.sales._promises import add_promise
from app.modules.sales._workflow import confirm_order
from app.modules.sales.models import (
    SalesBasePrice,
    SalesOrder,
    SalesPriceList,
    SalesStandingOrder,
)
from app.modules.sales.schemas import (
    OrderCreate,
    OrderLineInput,
    PromiseInput,
    StandingIn,
    StandingLineIn,
)
from app.schemas.item import ItemCreate
from app.schemas.user import RegistrationRequestCreate
from app.services._org_membership import create_invitation_code
from app.services.auth_service import AuthService
from app.services.items._create import create_item_async

if TYPE_CHECKING:
    from uuid import UUID

    from app.cli._qa_screen_seed import _Seed

#: The reference that finds the fixture's short sales order again.
SHORT_ORDER_REFERENCE = 'QA-SHORT'

#: What the home keeps: product, category code, place, and for each pack the days
#: until it expires (negative: already past).
_HOME_PACKS: tuple[tuple[str, str, str, tuple[int, ...]], ...] = (
    ('Milk', 'dairy', 'Fridge', (3, 9)),
    ('Yoghurt', 'dairy', 'Fridge', (-1, 6, 14)),
    ('Eggs', 'eggs', 'Fridge', (12,)),
    ('Spaghetti', 'pasta', 'Shelf A', (200, 320)),
    ('Tomato passata', 'canned_goods', 'Shelf A', (90, 365)),
    ('Frozen peas', 'frozen_vegetables', 'Freezer', (150,)),
)


# ---------------------------------------------------------------------------
# Settings
# ---------------------------------------------------------------------------


async def _assistants(seed: _Seed) -> None:
    """Assistants, each with the first key the screen issues beside it."""

    existing = await seed.count(User, User.is_assistant.is_(True))
    for number in range(existing, seed.wanted):
        assistant = await core_api.users.create_assistant_async(
            seed.db,
            seed.org_id,
            user=seed.context,
            name=f'QA assistant {number + 1}',
            role='user',
            role_id=None,
            language='en',
        )
        await create_api_key_async(
            seed.db,
            seed.org_id,
            assistant.id,
            assistant.name,
            permissions=[],
        )
        seed.note('assistant')


async def _own_api_key(seed: _Seed) -> None:
    """A key of the administrator's own, beside the assistants' keys."""

    if await seed.count(ApiKey, ApiKey.user_id == seed.user.id):
        return
    await create_api_key_async(
        seed.db,
        seed.org_id,
        seed.user.id,
        'QA integration',
        permissions=resolve_key_permissions(
            grantable=API_KEY_DEFAULT_PERMISSIONS, permissions=None, scopes=()
        ),
    )
    seed.note('api_key')


async def _invitations(seed: _Seed) -> None:
    """Pending invitations; no mail is sent."""

    pending = await seed.count(
        OrganizationInvitation,
        OrganizationInvitation.is_used.is_(False),
        OrganizationInvitation.revoked_at.is_(None),
    )
    for number in range(pending, seed.wanted):
        await create_invitation_code(
            seed.db,
            seed.org_id,
            seed.user.id,
            invited_email=f'qa-invited-{number + 1}@example.com',
        )
        seed.note('invitation')


async def _registration_request(seed: _Seed) -> None:
    """Somebody asking the installation for an account.

    An address holds one request, and a decided one is left decided.
    """

    asked = await seed.db.scalar(
        select(RegistrationRequest.id).where(
            RegistrationRequest.email == APPLICANT_EMAIL
        )
    )
    if asked is not None:
        return
    await AuthService.create_registration_request_async(
        seed.db,
        RegistrationRequestCreate(
            email=APPLICANT_EMAIL,
            full_name='QA Applicant',
            preferred_language='en',
        ),
    )
    seed.note('registration_request')


# ---------------------------------------------------------------------------
# Selling
# ---------------------------------------------------------------------------


async def _price_lists(seed: _Seed) -> None:

    for number in range(await seed.count(SalesPriceList), seed.wanted):
        await _prices.create_list(
            seed.db,
            seed.org_id,
            f'QA price list {number + 1}',
            Decimal(-5 - number),
            None,
        )
        seed.note('price_list')


async def _standing_orders(
    seed: _Seed, customer: Partner, product: ProductTemplate
) -> None:
    """Standing orders whose first day is still ahead, so none is written yet."""

    existing = await seed.count(SalesStandingOrder)
    if existing >= seed.wanted:
        return
    priced = await seed.count(
        SalesBasePrice, SalesBasePrice.product_template_id == product.id
    )
    if not priced:
        await _prices.save_base_price(
            seed.db, seed.org_id, product.id, Decimal('12'), None
        )
    today = await core_api.organizations.today_async(seed.db, seed.org_id)
    for number in range(existing, seed.wanted):
        await _standing.save_standing(
            seed.db,
            seed.org_id,
            customer.id,
            StandingIn(
                every_days=7,
                next_date=today + timedelta(days=7 + number),
                lines=[
                    StandingLineIn(
                        product_template_id=product.id, quantity=Decimal(number + 1)
                    )
                ],
            ),
            seed.user.id,
        )
        seed.note('standing_order')


async def _short_order(seed: _Seed, customer: Partner) -> None:
    """A confirmed order the shelf cannot fill, partly promised from a planned run."""

    if await seed.count(
        SalesOrder, SalesOrder.customer_reference == SHORT_ORDER_REFERENCE
    ):
        return
    finished = await seed.product('QA Finished Product')
    today = await core_api.organizations.today_async(seed.db, seed.org_id)
    order = await create_order(
        seed.db,
        seed.org_id,
        seed.user.id,
        OrderCreate(
            partner_id=customer.id,
            promised_date=today + timedelta(days=7),
            customer_reference=SHORT_ORDER_REFERENCE,
            lines=[
                OrderLineInput(
                    product_template_id=finished.id,
                    quantity=Decimal('5'),
                    unit_price=Decimal('25'),
                )
            ],
        ),
    )
    await confirm_order(seed.db, seed.org_id, order.id, seed.user.id)
    seed.note('short_sales_order')

    run = await seed.first(
        ProductionOrder,
        ProductionOrder.output_template_id == finished.id,
        ProductionOrder.status == 'DRAFT',
        ProductionOrder.production_date >= today,
    )
    if run is None:
        return
    order = await load_order(seed.db, seed.org_id, order.id, for_update=True)
    await add_promise(
        seed.db,
        seed.org_id,
        order,
        order.lines[0],
        PromiseInput(source_type='run', source_id=run.id, quantity=Decimal('1')),
        seed.context,
    )
    await seed.db.flush()
    seed.note('promise')


# ---------------------------------------------------------------------------
# Purchasing
# ---------------------------------------------------------------------------


async def _other_stock(seed: _Seed, product: ProductTemplate) -> list[tuple]:
    """Other products in stock, as (product, location, quantity); no assets."""

    rows = await seed.db.execute(
        select(Item.template_id, Item.storage_location_id, func.sum(Item.quantity))
        .join(StorageLocation, Item.storage_location_id == StorageLocation.id)
        .join(ProductTemplate, Item.template_id == ProductTemplate.id)
        .where(
            Item.organization_id == seed.org_id,
            Item.is_deleted.is_(False),
            Item.quantity > 0,
            Item.template_id != product.id,
            StorageLocation.usage == LocationUsage.INTERNAL,
            StorageLocation.context_tag.is_distinct_from('equipment'),
        )
        .group_by(ProductTemplate.name, Item.template_id, Item.storage_location_id)
        .order_by(ProductTemplate.name, Item.template_id, Item.storage_location_id)
        # Enough to step over the few products that already have a rule or a price.
        .limit(50)
    )
    return [tuple(row) for row in rows]


async def _reorder_rules(seed: _Seed, product: ProductTemplate) -> None:
    """More than one rule, each above its stock so replenishment lists it."""

    missing = seed.wanted - await seed.count(ReorderRule)
    if missing <= 0:
        return
    ruled = set(
        await seed.db.scalars(
            select(ReorderRule.product_template_id).where(
                ReorderRule.organization_id == seed.org_id
            )
        )
    )
    supplier = await seed.supplier()
    for template_id, location_id, quantity in await _other_stock(seed, product):
        if template_id in ruled:
            continue
        threshold = quantity + 5
        await reorder_service.create_async(
            seed.db,
            organization_id=seed.org_id,
            product_template_id=template_id,
            storage_location_id=location_id,
            min_quantity=threshold,
            max_quantity=threshold * 2,
            preferred_partner_id=supplier.id,
        )
        seed.note('reorder_rule')
        ruled.add(template_id)
        missing -= 1
        if not missing:
            return


async def _single_price(seed: _Seed, product: ProductTemplate) -> None:
    """A supplier and a product with exactly one price between them."""

    single = await seed.db.scalar(
        select(PartnerPricelist.partner_id)
        .where(PartnerPricelist.organization_id == seed.org_id)
        .group_by(PartnerPricelist.partner_id)
        .having(func.count() == 1)
        .limit(1)
    )
    if single is not None:
        return
    priced = select(PartnerPricelist.partner_id).where(
        PartnerPricelist.organization_id == seed.org_id
    )
    supplier = await seed.first(
        Partner,
        Partner.type.in_(('SUPPLIER', 'BOTH')),
        Partner.id.not_in(priced),
        Partner.id != (await seed.supplier()).id,
    )
    if supplier is None:
        supplier = Partner(
            organization_id=seed.org_id,
            name='QA Single-price Supplier',
            type='SUPPLIER',
            created_by=seed.user.id,
        )
        seed.db.add(supplier)
        await seed.db.flush()
    offered = set(
        await seed.db.scalars(
            select(PartnerPricelist.product_template_id).where(
                PartnerPricelist.organization_id == seed.org_id
            )
        )
    )
    template_id = next(
        (
            template_id
            for template_id, _, _ in await _other_stock(seed, product)
            if template_id not in offered
        ),
        product.id,
    )
    template = await seed.db.get_one(ProductTemplate, template_id)
    await pricelist_service.create_async(
        seed.db,
        organization_id=seed.org_id,
        partner_id=supplier.id,
        product_template_id=template.id,
        unit_price=Decimal('7'),
        currency=await pricelist_service.house_currency_async(seed.db, seed.org_id),
        min_quantity=Decimal('1'),
        valid_from=await core_api.organizations.today_async(seed.db, seed.org_id),
        valid_to=None,
        uom_id=template.uom_id,
        notes=None,
    )
    seed.note('price_entry')


# ---------------------------------------------------------------------------
# Approvals
# ---------------------------------------------------------------------------


async def _workflows(seed: _Seed) -> None:
    """One flow switched on and one switched off.

    The one that is on holds purchase orders, with the setting that makes them
    wait: a flow over warehouse documents or checkouts would stand between a pass
    and most other screens.
    """

    for target_type, name, active in (
        ('purchase_order', 'QA purchase approval', True),
        ('equipment_checkout', 'QA checkout approval', False),
    ):
        if await seed.count(
            ApprovalWorkflow, ApprovalWorkflow.target_type == target_type
        ):
            continue
        await approvals_api.create_workflow(
            seed.db,
            seed.org_id,
            target_type,
            name,
            [{'label': 'Approval', 'approver_user_ids': []}],
            is_active=active,
            created_by=seed.user.id,
        )
        if active:
            await upsert_po_settings(seed.db, seed.org_id, approval_required=True)
        seed.note('approval_workflow')


async def _new_order(
    seed: _Seed, product: ProductTemplate, quantity: int, user_id: UUID
) -> UUID:
    order = await create_purchase_order(
        seed.db,
        seed.org_id,
        PurchaseOrderCreate(
            partner_id=(await seed.supplier()).id,
            lines=[
                PurchaseOrderLineCreate(
                    product_template_id=product.id,
                    quantity_ordered=Decimal(quantity),
                    unit_price=Decimal('10'),
                )
            ],
        ),
        user_id,
    )
    seed.note('purchase_order')
    return order.id


async def _submit(seed: _Seed, order_id: UUID, requester_id: UUID) -> None:
    order = await get_purchase_order(seed.db, seed.org_id, order_id, for_update=True)
    if order is None:
        return
    await request_purchase_order_approval(seed.db, seed.org_id, order, requester_id)
    seed.note('approval_request')


async def _requests(seed: _Seed, product: ProductTemplate) -> None:
    """Orders waiting for the administrator; a long list also has one they sent.

    Nobody decides their own request, so a manager sends the waiting ones. The
    one-row organization sends its single draft order.
    """

    if await seed.count(
        ApprovalRequest, ApprovalRequest.target_type == 'purchase_order'
    ):
        return
    manager = await seed.one(User, User.role == 'manager')
    if not seed.several:
        draft = await seed.first(PurchaseOrder, PurchaseOrder.status == 'DRAFT')
        if draft is not None:
            await _submit(seed, draft.id, manager.id)
        return
    for number in range(1, seed.wanted + 1):
        order_id = await _new_order(seed, product, 10 * number, manager.id)
        await _submit(seed, order_id, manager.id)
    order_id = await _new_order(seed, product, 8, seed.user.id)
    await _submit(seed, order_id, seed.user.id)


# ---------------------------------------------------------------------------
# The home
# ---------------------------------------------------------------------------


async def seed_home(seed: _Seed) -> None:
    """Products in several packs, a recipe and this week's meal plan."""

    today = await core_api.organizations.today_async(seed.db, seed.org_id)
    for name, code, place, days in _HOME_PACKS:
        template = await seed.product(name)
        # Deleted packs count too: what was used up is not bought again.
        if await seed.count(Item, Item.template_id == template.id):
            continue
        location = await seed.location(place)
        category = await seed.first(Category, Category.code == code)
        for number in days:
            await create_item_async(
                seed.db,
                ItemCreate(
                    name=name,
                    quantity=1,
                    location_id=location.id,
                    category_id=category.id if category else None,
                    template_id=template.id,
                    expiry_date=today + timedelta(days=number),
                ),
                seed.context,
            )
            seed.note('pack')

    if not await seed.count(Recipe):
        ingredients = [
            await seed.product(name) for name in ('Spaghetti', 'Tomato passata')
        ]
        await create_recipe(
            seed.db,
            RecipeCreate(
                name='Spaghetti with tomato sauce',
                servings=4,
                ingredients=[
                    RecipeIngredientCreate(
                        name=template.name,
                        template_id=template.id,
                        quantity=Decimal('1'),
                        uom_id=template.uom_id,
                    )
                    for template in ingredients
                ],
            ),
            seed.org_id,
            seed.user.id,
        )
        seed.note('recipe')

    if not await seed.count(MealPlan):
        recipe = await seed.one(Recipe)
        plan = await create_meal_plan_async(
            seed.db,
            MealPlanCreate(start_date=today, end_date=today + timedelta(days=6)),
            seed.org_id,
            seed.user.id,
        )
        for offset, slot in ((0, MealSlot.DINNER), (2, MealSlot.LUNCH)):
            await add_entry_async(
                seed.db,
                plan.id,
                MealPlanEntryCreate(
                    date=today + timedelta(days=offset),
                    slot=slot,
                    recipe_id=recipe.id,
                ),
                seed.org_id,
            )
        seed.note('meal_plan')


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------


async def seed_trade_and_settings(seed: _Seed, product: ProductTemplate) -> None:
    """Fill the approvals, sales, purchasing and settings screens.

    A long list also gets what one row cannot hold: a second sales order beside
    the one from the order link, and the installation's registration request.
    """

    customer = await seed.one(Partner, Partner.type.in_(('CUSTOMER', 'BOTH')))
    await _assistants(seed)
    await _invitations(seed)
    await _price_lists(seed)
    await _standing_orders(seed, customer, product)
    if seed.several:
        await _own_api_key(seed)
        await _short_order(seed, customer)
        await _reorder_rules(seed, product)
        await _single_price(seed, product)
        await _registration_request(seed)
    await _workflows(seed)
    await _requests(seed, product)
