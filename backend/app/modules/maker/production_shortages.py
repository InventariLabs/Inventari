"""What a planned run lacks, and the purchase order or shopping list for it."""

from __future__ import annotations

from decimal import Decimal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import (
    PurchaseOrderCreateInput,
    PurchaseOrderLineInput,
    ShoppingListItemCreateDTO,
    ShoppingListItemDTO,
    UserContextDTO,
)
from app.core.public_api import core_api
from app.i18n import Language
from app.modules.purchase_orders.purchase_orders_api import purchase_orders_api
from app.modules.shopping_lists.shopping_lists_api import shopping_lists_api

from . import bom_service
from ._schemas_production import ProductionOrderCreate, ShortageShoppingListResponse
from ._schemas_recipes import ShortagePurchaseOrderResponse
from .availability_service import (
    ShortageItem,
    _get_available_stock_batch,
    compute_shortage_list,
    resolve_check_location,
)
from .ingredient_prices import order_line_price, typed_rates_async
from .models import MakerRecipe
from .production_plan import plan_of, recipe_of
from .stock_first import StockPool


async def short_for_run(
    db: AsyncSession,
    organization_id: UUID,
    recipe_id: UUID,
    qty: Decimal,
    *,
    output_location_id: UUID | None,
    formula: MakerRecipe | None = None,
) -> list[ShortageItem]:
    """What a run of *qty* lacks, read where the run would take it from.

    *formula* stands in for the recipe's own lines when the run was sized from
    its ingredients.
    """
    return await compute_shortage_list(
        db,
        organization_id,
        recipe_id,
        qty,
        location_id=await resolve_check_location(
            db, organization_id, context_location_id=output_location_id
        ),
        formula=formula,
    )


async def _missing_in_stock_units(
    db: AsyncSession,
    organization_id: UUID,
    recipe: MakerRecipe,
    qty: Decimal,
    *,
    output_location_id: UUID | None,
    formula: MakerRecipe | None = None,
) -> dict[UUID, Decimal]:
    """How much of each ingredient a run of *qty* lacks, in its stock unit.

    Short by the verdict completion refuses with (:func:`short_for_run`). An
    ingredient whose measure cannot be compared with its stock has no quantity
    to buy and is left out.
    """
    check_location_id = await resolve_check_location(
        db, organization_id, context_location_id=output_location_id
    )
    shortages = await compute_shortage_list(
        db,
        organization_id,
        recipe.id,
        qty,
        location_id=check_location_id,
        formula=formula,
    )
    short_ids = [
        item.child_template_id
        for item in shortages
        if item.shortage is not None and item.shortage > 0
    ]
    if not short_ids:
        return {}

    needs: dict[UUID, Decimal] = {}
    for child_id, child_qty, _unit in await bom_service.explode_in_stock_units(
        db,
        organization_id,
        recipe.output_template_id,
        qty,
        recipe_id=recipe.id,
        pool=StockPool(db, organization_id, check_location_id),
        formula=formula,
        whole=True,
    ):
        needs[child_id] = needs.get(child_id, Decimal('0')) + child_qty
    stocks = await _get_available_stock_batch(
        db, organization_id, short_ids, location_id=check_location_id
    )
    missing = {
        child_id: needs.get(child_id, Decimal('0')) - stocks.get(child_id, Decimal('0'))
        for child_id in short_ids
    }
    return {child_id: qty for child_id, qty in missing.items() if qty > 0}


async def create_shortage_purchase_order(
    db: AsyncSession,
    organization_id: UUID,
    recipe_id: UUID,
    user: UserContextDTO,
) -> ShortagePurchaseOrderResponse:
    """Order what one batch of a formula's ingredients the records lack.

    A draft purchase order with one line per ingredient short by completion's own
    verdict, for what is missing rounded up to the ingredient's stock unit step.
    The price is the one typed on the product, or left for the buyer to fill in.

    What an open order already expects is not bought again, or a second click
    would raise an identical order: ordering moves no stock. When open orders
    cover everything, no draft is created and the response counts those
    ingredients.
    """
    recipe = await bom_service.resolve_recipe(db, organization_id, recipe_id)
    missing_by_template = await _missing_in_stock_units(
        db, organization_id, recipe, recipe.batch_yield_qty, output_location_id=None
    )
    if not missing_by_template:
        return ShortagePurchaseOrderResponse()
    short_ids = list(missing_by_template)
    templates = await core_api.product_templates.get_many_async(
        db, organization_id, short_ids
    )
    uoms = {
        uom.id: uom
        for uom in await core_api.uoms.list_for_org_async(db, organization_id)
    }
    typed_prices = await typed_rates_async(db, organization_id, short_ids)
    on_order = await purchase_orders_api.outstanding_ordered_quantities_async(
        db, organization_id, short_ids
    )

    lines: list[PurchaseOrderLineInput] = []
    already_ordered = 0
    for child_id, missing in missing_by_template.items():
        template = templates.get(child_id)
        if template is None:
            continue
        remaining = missing - on_order.get(child_id, Decimal('0'))
        if remaining <= 0:
            already_ordered += 1
            continue
        lines.append(
            PurchaseOrderLineInput(
                product_template_id=child_id,
                name=template.name,
                quantity_ordered=core_api.uoms.round_up(
                    remaining,
                    uoms.get(template.uom_id) if template.uom_id is not None else None,
                ),
                uom_id=template.uom_id,
                unit_price=order_line_price(typed_prices.get(child_id)),
            )
        )
    if not lines:
        return ShortagePurchaseOrderResponse(already_ordered_count=already_ordered)

    order = await purchase_orders_api.create_purchase_order_async(
        db,
        organization_id,
        PurchaseOrderCreateInput(lines=lines),
        user.id,
    )
    return ShortagePurchaseOrderResponse(
        purchase_order_id=order.id,
        number=order.number,
        added_count=len(lines),
        already_ordered_count=already_ordered,
    )


async def add_shortages_to_shopping_list(
    db: AsyncSession,
    organization_id: UUID,
    data: ProductionOrderCreate,
    user: UserContextDTO,
    lang: Language,
) -> ShortageShoppingListResponse:
    """Put what a planned run lacks on the shopping list being filled.

    Short by the verdict completion refuses with, for as much as is missing in
    each ingredient's stock unit. An ingredient already on the list is topped up
    to what the run needs, never lowered. One whose measure cannot be compared
    with its stock has no quantity to buy and is left out.
    """

    recipe = await recipe_of(
        db, organization_id, data.output_template_id, data.recipe_id
    )
    plan = await plan_of(db, organization_id, data, recipe)
    missing = await _missing_in_stock_units(
        db,
        organization_id,
        recipe,
        plan.planned_qty,
        output_location_id=data.output_location_id,
        formula=plan.formula,
    )
    return await put_missing_on_shopping_list(
        db, organization_id, user, lang, list(missing.items())
    )


async def put_missing_on_shopping_list(
    db: AsyncSession,
    organization_id: UUID,
    user: UserContextDTO,
    lang: Language,
    missing_by_template: list[tuple[UUID, Decimal]],
) -> ShortageShoppingListResponse:
    """Write what is missing, per ingredient in its stock unit, on the list being filled.

    Every shortage reaches the shopping list through here. An ingredient already
    on that list is topped up to what is missing, never lowered.
    """

    wanted = [(tid, qty) for tid, qty in missing_by_template if qty > 0]
    if not wanted:
        return ShortageShoppingListResponse()
    short_ids = [tid for tid, _qty in wanted]
    templates = await core_api.product_templates.get_many_async(
        db, organization_id, short_ids
    )
    uoms = {
        uom.id: uom
        for uom in await core_api.uoms.list_for_org_async(db, organization_id)
    }
    shopping_list = await shopping_lists_api.active_list_async(
        db, organization_id, user.id, lang
    )
    lines_by_template: dict[UUID, list[ShoppingListItemDTO]] = {}
    for line in await shopping_lists_api.get_list_items_async(
        db, shopping_list.id, organization_id
    ):
        if line.template_id is not None:
            lines_by_template.setdefault(line.template_id, []).append(line)
    to_buy: list[ShoppingListItemCreateDTO] = []
    topped_up = 0
    for child_id, missing in wanted:
        template = templates.get(child_id)
        if template is None:
            continue
        need = ShoppingListItemCreateDTO(
            name=template.name,
            # Up, not to the nearest: a gram less than the run needs leaves it
            # short, and part of a piece is a piece.
            quantity=core_api.uoms.round_up(
                missing,
                uoms.get(template.uom_id) if template.uom_id is not None else None,
            ),
            uom_id=template.uom_id,
            template_id=child_id,
            source='production',
        )
        lines = lines_by_template.get(child_id)
        if not lines:
            to_buy.append(need)
        # What the list already asks for is the sum of the product's lines,
        # bought ones included, in the stock unit. Only the shortfall is added.
        elif (
            await shopping_lists_api.top_up_async(
                db, shopping_list.id, need, lines, organization_id
            )
            is not None
        ):
            topped_up += 1
    added = (
        await shopping_lists_api.add_items_async(
            db, shopping_list.id, to_buy, organization_id
        )
        if to_buy
        else []
    )
    return ShortageShoppingListResponse(
        shopping_list_id=shopping_list.id,
        list_name=shopping_list.name,
        added_count=len(added),
        raised_count=topped_up,
    )
