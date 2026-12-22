"""Putting leftovers away: portions of the dish go back into stock.

A finished cook took its ingredients off the shelf. What nobody ate becomes a
record of the dish's product, at any location, dated like any other record of
that product and valued at its share of what the ingredients cost.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import ItemCreateDTO, ProductTemplateDTO, UserContextDTO
from app.core.exceptions import NotFoundException, ServiceRejectionError
from app.core.module_sdk import PRICE_SCALE, keeps_until
from app.core.money import quantise
from app.core.public_api import core_api
from app.i18n.service import get_current_lang, stated_quantity

from ._picking_consume import PICKING_MOVE_REFERENCE_TYPE
from ._picking_session_helpers import _get_session_or_404
from .models import PickingSession, Recipe
from .schemas import LeftoversRequest, LeftoversResponse


async def put_leftovers_away(
    db: AsyncSession,
    recipe_id: UUID,
    session_id: UUID,
    org_id: UUID,
    user: UserContextDTO,
    data: LeftoversRequest,
) -> LeftoversResponse:
    """Open a record of the dish's product for the portions left of one cook.

    The session's row is locked for the whole of it, so two requests cannot
    both put away the same last portion.
    """
    from .services import get_recipe

    session = await _get_session_or_404(
        db, session_id, org_id, for_update=True, include_terminal=True
    )
    recipe = await get_recipe(db, recipe_id, org_id)
    if (
        recipe is None
        or session.recipe_id != recipe_id
        or session.status != 'completed'
    ):
        raise NotFoundException('picking_session', get_current_lang())

    cooked = _portions_cooked(session, recipe)
    already_away = session.leftover_portions or Decimal('0')
    if data.portions > cooked - already_away:
        raise ServiceRejectionError(
            'leftovers_more_than_cooked',
            left=stated_quantity(max(Decimal('0'), cooked - already_away)),
            cooked=stated_quantity(cooked),
        )

    product = await _dish_product(db, org_id, recipe, data)
    quantity = data.quantity
    if quantity is None:
        if not await _counted_in_pieces(db, org_id, product):
            raise ServiceRejectionError(
                'leftovers_amount_required', product=product.name
            )
        quantity = data.portions

    today = await core_api.organizations.today_async(db, org_id)
    await core_api.periods.check_not_closed_async(db, org_id, today)
    freezes = await _destination_freezes(db, org_id, data.location_id)
    expiry_date = data.expiry_date or keeps_until(
        product.frozen_shelf_life_days if freezes else product.shelf_life_days,
        today,
    )
    unit_cost = _unit_cost(session, data.portions / cooked, quantity)

    item_id = await _receive(
        db,
        org_id,
        user,
        product,
        quantity,
        data.location_id,
        expiry_date=expiry_date,
        freeze_date=today if freezes else None,
        unit_cost=unit_cost,
        session_id=session.id,
        recipe_name=recipe.name,
    )

    recipe.dish_template_id = product.id
    session.leftover_portions = already_away + data.portions
    await db.flush()

    uom = (
        await core_api.uoms.get_async(db, product.uom_id, org_id)
        if product.uom_id
        else None
    )
    return LeftoversResponse(
        item_id=item_id,
        product_template_id=product.id,
        product_name=product.name,
        quantity=quantity,
        uom_symbol=uom.symbol if uom else None,
        expiry_date=expiry_date,
        unit_cost=unit_cost,
        portions_left=cooked - session.leftover_portions,
    )


def _portions_cooked(session: PickingSession, recipe: Recipe) -> Decimal:
    if session.scale is not None:
        return Decimal(recipe.servings) * session.scale
    return Decimal(session.servings)


def _unit_cost(
    session: PickingSession, share: Decimal, quantity: Decimal
) -> Decimal | None:
    """What one unit of the leftovers cost: their share of the ingredients.

    ``None`` when nothing the cook took carried a price — the stock is then
    posted as unpriced, not as worth nothing.
    """
    total = sum(
        (row.consumed_cost or Decimal('0') for row in session.items),
        Decimal('0'),
    )
    if total <= 0:
        return None
    return quantise(total * share / quantity, PRICE_SCALE)


async def _dish_product(
    db: AsyncSession, org_id: UUID, recipe: Recipe, data: LeftoversRequest
) -> ProductTemplateDTO:
    """The product the leftovers are: named now, or the one the recipe keeps."""
    new_name = (data.new_product_name or '').strip()
    if data.product_template_id is None and new_name:
        return await core_api.product_templates.resolve_default_async(
            db, org_id, name=new_name
        )
    template_id = data.product_template_id or recipe.dish_template_id
    if template_id is None:
        raise ServiceRejectionError('leftovers_product_required')
    found = await core_api.product_templates.get_many_async(db, org_id, [template_id])
    if template_id not in found:
        raise NotFoundException('template', get_current_lang())
    return found[template_id]


async def _counted_in_pieces(
    db: AsyncSession, org_id: UUID, product: ProductTemplateDTO
) -> bool:
    """Whether a portion of the product is one of its units."""
    if product.uom_id is None:
        return True
    uom = await core_api.uoms.get_async(db, product.uom_id, org_id)
    return uom is not None and uom.symbol == 'pcs'


async def _destination_freezes(
    db: AsyncSession, org_id: UUID, location_id: UUID
) -> bool:
    """Whether the location freezes what is put in it; refuses one that keeps nothing."""
    location = await core_api.locations.get_with_type_async(db, org_id, location_id)
    if location is None:
        raise NotFoundException('storage', get_current_lang())
    if location_id in await core_api.locations.held_back_async(db, org_id):
        raise ServiceRejectionError('leftovers_location_held_back')
    kind = location.location_type
    return kind is not None and kind.behavior_mode == 'FREEZING'


async def _receive(
    db: AsyncSession,
    org_id: UUID,
    user: UserContextDTO,
    product: ProductTemplateDTO,
    quantity: Decimal,
    location_id: UUID,
    *,
    expiry_date: date | None,
    freeze_date: date | None,
    unit_cost: Decimal | None,
    session_id: UUID,
    recipe_name: str,
) -> UUID:
    """The record, its movement and its cost layer, in one transaction."""
    await core_api.stock.lock_async(db, org_id, keys=[(product.id, location_id)])
    item = await core_api.items.create_async(
        db,
        org_id,
        ItemCreateDTO(
            name=product.name,
            template_id=product.id,
            category_id=await core_api.items.inherited_category_async(
                db, org_id, template_id=product.id
            ),
            location_id=location_id,
            quantity=quantity,
            uom_id=product.uom_id,
            purchase_price=unit_cost,
            expiry_date=expiry_date,
            freeze_date=freeze_date,
        ),
        user=user,
        history_changes={
            'reason': 'recipe_leftovers',
            'picking_session_id': str(session_id),
            'recipe_name': recipe_name,
        },
        post_the_change=False,
    )
    await core_api.stock.post_movement_async(
        db,
        org_id,
        product.id,
        quantity,
        to_location_id=location_id,
        reference_type=PICKING_MOVE_REFERENCE_TYPE,
        reference_id=session_id,
        created_by=user.id,
    )
    await core_api.valuation.record_receipt_async(
        db,
        org_id,
        product.id,
        quantity,
        unit_cost,
        internal=True,
        item_id=item.id,
    )
    return item.id
