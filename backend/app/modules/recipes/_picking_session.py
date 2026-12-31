from __future__ import annotations

import uuid
from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import NotFoundException, ServiceRejectionError
from app.core.public_api import core_api
from app.i18n.service import get_current_lang, stated_quantity

from ._picking_session_helpers import (
    _ingredient_to_checklist_item,
)
from ._schemas_recipe import INGREDIENT_QUANTITY_MAX
from ._substitutes import drop_recipe_choices
from .models import PickingSession, PickingSessionItem
from .schemas import (
    PickingStartResponse,
)


async def record_cooking_session(
    db: AsyncSession,
    recipe_id: UUID,
    org_id: UUID,
    user_id: UUID,
    servings: int | None,
    session_id: UUID | None = None,
) -> PickingSession:
    """Record a finished step-by-step cook, or close the one it continues.

    A step-by-step cook takes nothing from the shelf but gets its own history entry,
    so its rating does not land on another cook. Given a ``session_id`` it closes that
    picking run instead: one dinner is one entry.
    """
    from .services import get_recipe

    lang = get_current_lang()
    recipe = await get_recipe(db, recipe_id, org_id)
    if not recipe:
        raise NotFoundException('recipe', lang)
    await drop_recipe_choices(db, org_id, recipe_id)

    finished_at = datetime.now(UTC)
    if session_id is not None:
        continued = await _session_to_continue(
            db, session_id, recipe_id, org_id, user_id
        )
        if continued is None:
            raise NotFoundException('picking_session', lang)
        # Dated by the cook, not by the shelf: picked in the morning and cooked in the
        # evening is the evening's dinner in the meal plan. Only ``completed_at``
        # moves; ``created_at`` stays the start of the picking.
        continued.status = 'completed'
        continued.completed_at = finished_at
        if servings is not None:
            continued.servings = servings
        await db.flush()
        await db.refresh(continued)
        return continued

    session = PickingSession(
        organization_id=org_id,
        recipe_id=recipe_id,
        user_id=user_id,
        servings=servings if servings is not None else recipe.servings,
        status='completed',
        created_at=finished_at,
        completed_at=finished_at,
    )
    db.add(session)
    await db.flush()
    await db.refresh(session)
    return session


async def _session_to_continue(
    db: AsyncSession,
    session_id: UUID,
    recipe_id: UUID,
    org_id: UUID,
    user_id: UUID,
) -> PickingSession | None:
    """The run this cook says it continues, when it is this cook's to close.

    It must belong to the same organization, recipe and person, so one member cannot
    rate another's dinner. A run that already carries a rating or a note is a finished
    meal: continuing it would overwrite the first evening's notes.
    """
    result = await db.execute(
        select(PickingSession).where(
            PickingSession.id == session_id,
            PickingSession.organization_id == org_id,
            PickingSession.recipe_id == recipe_id,
            PickingSession.user_id == user_id,
            PickingSession.status.in_(('active', 'completed')),
            PickingSession.rating.is_(None),
            PickingSession.notes.is_(None),
        )
    )
    return result.scalar_one_or_none()


async def start_picking_session(
    db: AsyncSession,
    recipe_id: UUID,
    org_id: UUID,
    user_id: UUID,
    servings: int | None,
    scale: Decimal | None = None,
    meal_plan_entry_id: UUID | None = None,
) -> PickingStartResponse:
    from ._picking_refresh import read_picking_session
    from .services import get_recipe

    lang = get_current_lang()
    result = await db.execute(
        select(PickingSession)
        .where(
            PickingSession.recipe_id == recipe_id,
            PickingSession.organization_id == org_id,
            PickingSession.status == 'active',
        )
        .with_for_update()
    )
    unfinished = list(result.scalars().all())

    # An unfinished session is handed back, never cancelled on sight: cancelling
    # returns every ingredient to the shelf, also those of a meal already cooked. Only
    # the reader may ask for that.
    if unfinished:
        if meal_plan_entry_id is not None:
            # Cook Now on a card means this card, even when the cook in hand began
            # from another card of the same recipe.
            unfinished[0].meal_plan_entry_id = meal_plan_entry_id
        resumed = await read_picking_session(db, unfinished[0].id, org_id)
        return resumed.model_copy(update={'resumed': True})

    recipe = await get_recipe(db, recipe_id, org_id)
    if not recipe:
        raise NotFoundException('recipe', lang)

    from ._scaling import resolve_multiplier

    requested_servings = servings or recipe.servings
    multiplier = resolve_multiplier(recipe.servings, servings, scale)

    # A scale is stored in its own column; folded into the integer ``servings`` it
    # would be rounded.
    session = PickingSession(
        id=uuid.uuid4(),
        organization_id=org_id,
        recipe_id=recipe_id,
        user_id=user_id,
        meal_plan_entry_id=meal_plan_entry_id,
        servings=recipe.servings if scale is not None else requested_servings,
        scale=scale,
        status='active',
    )
    db.add(session)

    uoms_by_id = {
        uom.id: uom for uom in await core_api.uoms.list_for_org_async(db, org_id)
    }
    items_to_pick = []
    for ing in recipe.ingredients:
        item = await _ingredient_to_checklist_item(
            ing, multiplier, db, org_id, uoms_by_id
        )
        items_to_pick.append(item)

    for ing, todo in zip(recipe.ingredients, items_to_pick, strict=True):
        # The same step the sheet was rounded to, so both show one number.
        required = core_api.uoms.round_up(
            Decimal(str(todo.quantity_to_pick)),
            uoms_by_id.get(ing.uom_id) if ing.uom_id else None,
        )
        # A line the recipe holds can scale past what the session holds.
        if required > INGREDIENT_QUANTITY_MAX:
            raise ServiceRejectionError(
                'picking_quantity_above_ceiling',
                ingredient=todo.name,
                ceiling=stated_quantity(INGREDIENT_QUANTITY_MAX),
            )
        db.add(
            PickingSessionItem(
                id=uuid.uuid4(),
                session_id=session.id,
                ingredient_id=todo.ingredient_id,
                # Snapshot taken here, not on consume: the session must stay readable
                # even if the recipe drops the ingredient afterwards.
                ingredient_name=todo.name,
                required_quantity=required,
                required_uom_symbol=todo.uom_symbol,
                item_id=None,
                quantity_consumed=None,
                status=todo.status,
            )
        )

    await db.flush()

    return PickingStartResponse(
        picking_session_id=session.id,
        recipe_name=recipe.name,
        servings=session.servings,
        scale=session.scale,
        items_to_pick=items_to_pick,
    )
