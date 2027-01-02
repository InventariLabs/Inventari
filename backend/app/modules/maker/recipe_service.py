"""Recipe service: CRUD, catalog and module settings."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from typing import TYPE_CHECKING, Any
from uuid import UUID, uuid4

from sqlalchemy import func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType, UomDTO, UserContextDTO
from app.core.db_utils import acquire_advisory_lock, escape_ilike, paginate_async
from app.core.exceptions import (
    CodedRejectionError,
    EntityNotFoundError,
    ServiceRejectionError,
)
from app.core.module_sdk import PRICE_SCALE, UomResolverAsync
from app.core.money import quantise, quantise_or_none
from app.core.public_api import core_api
from app.i18n.service import get_unit_label

from . import bom_service, processing_loss
from ._schemas_recipes import (
    BoMLineCreateForRecipe,
    BoMLineUpdate,
    RecipeCostLineCreate,
    RecipeCostLineUpdate,
    RecipeCreate,
    RecipeFromCulinaryCreate,
    RecipeUpdate,
)
from .models import (
    BoMLine,
    MakerModuleSettings,
    MakerRecipe,
    MakerRecipeCostLine,
    ProductionOrder,
    ProductionOrderLine,
)

if TYPE_CHECKING:
    from app.modules.recipes.recipes_api import RecipeSnapshot

# ---------------------------------------------------------------------------
# The journal
# ---------------------------------------------------------------------------
#
# A production recipe decides what a run takes off the shelf and at what cost,
# and ``complete_production`` expands it *live*: a line edited while an order is
# open changes what that order will consume, and nothing else records that the
# formula moved. Every write below therefore leaves one row naming the recipe
# and, where a value moved, both sides of the move.


def _recipe_shape(recipe: MakerRecipe) -> dict[str, Any]:
    """The fields a reader would want back if a change turned out wrong."""
    return {
        'name': recipe.name,
        'batch_yield_qty': quantise_or_none(recipe.batch_yield_qty, 4),
        'reference_price': quantise_or_none(recipe.reference_price, 4),
        'is_default': recipe.is_default,
        'process_steps': recipe.process_steps,
        'consumption_rule': recipe.consumption_rule,
        'expected_loss_pct': quantise_or_none(recipe.expected_loss_pct, 2),
    }


def _line_shape(line: BoMLine, uom_symbol: str | None = None) -> dict[str, Any]:
    """The fields of an ingredient line that change what a run consumes.

    The unit travels as its symbol, resolved at write time: an id would be
    unreadable, and resolving it on the way out would let a rename rewrite
    history.
    """
    return {
        'qty_per_batch': quantise_or_none(line.qty_per_batch, 4),
        'uom': uom_symbol,
        'yield_loss_pct': quantise_or_none(line.yield_loss_pct, 2),
        'make_fresh': line.make_fresh,
        'group_name': line.group_name,
        'notes': line.notes,
    }


def _group_name(name: str | None) -> str | None:
    """A line's class as kept: trimmed, and blank for none."""
    return (name or '').strip() or None


async def _uom_symbol(
    db: AsyncSession, uom_id: UUID | None, organization_id: UUID
) -> str | None:
    """The unit's symbol, or None when the line names no unit."""
    if uom_id is None:
        return None
    uom = await core_api.uoms.get_async(db, uom_id, organization_id)
    return uom.symbol if uom is not None else None


def _cost_line_shape(line: MakerRecipeCostLine) -> dict[str, Any]:
    """The fields of a fixed-cost line that change what a batch costs."""
    return {
        'kind': line.kind,
        'label': line.label,
        'amount': quantise_or_none(line.amount, 2),
    }


def _changed_fields(
    before: dict[str, Any], after: dict[str, Any]
) -> dict[str, dict[str, Any]]:
    """Only what moved, as ``before``/``after``; empty when nothing did.

    The audit screen renders these two keys as "Field: old → new" and prints any
    other shape as raw JSON.
    """
    moved = [key for key in before if before[key] != after[key]]
    if not moved:
        return {}
    return {
        'before': {key: before[key] for key in moved},
        'after': {key: after[key] for key in moved},
    }


async def _line_count(db: AsyncSession, organization_id: UUID, recipe_id: UUID) -> int:
    """How many ingredient lines go away with a recipe."""
    return (
        await db.scalar(
            select(func.count(BoMLine.id)).where(
                BoMLine.organization_id == organization_id,
                BoMLine.recipe_id == recipe_id,
            )
        )
    ) or 0


async def log_recipe_change(
    db: AsyncSession,
    organization_id: UUID,
    user: UserContextDTO | None,
    recipe: MakerRecipe,
    action: AuditAction,
    detail: dict[str, Any] | None = None,
) -> None:
    """One journal row about *recipe*, always carrying its name."""
    await core_api.audit_log.log_action_async(
        db,
        organization_id=organization_id,
        user_id=user.id if user is not None else None,
        action=action,
        target_type=AuditTargetType.MAKER_RECIPE,
        target_id=recipe.id,
        snapshot={'name': recipe.name, **(detail or {})},
    )


async def ingredient_name(
    db: AsyncSession, organization_id: UUID, template_id: UUID
) -> str | None:
    """What an ingredient is called, so a journal entry reads without a join."""
    template = await core_api.product_templates.get_async(
        db, organization_id, template_id
    )
    return template.name if template else None


# ---------------------------------------------------------------------------
# Recipe CRUD
# ---------------------------------------------------------------------------


async def get_recipe(
    db: AsyncSession,
    organization_id: UUID,
    recipe_id: UUID,
) -> MakerRecipe | None:
    result = await db.execute(
        select(MakerRecipe).where(
            MakerRecipe.organization_id == organization_id,
            MakerRecipe.id == recipe_id,
        )
    )
    return result.scalar_one_or_none()


def _normalise_process_steps(steps: list[Any] | None) -> list[dict[str, Any]] | None:
    """One shape for the row, however the caller wrote a step.

    A bare sentence is a step nobody timed; stored as an object too, so the
    shape does not depend on the client that saved it. Blank steps are dropped.
    """
    if steps is None:
        return None
    normalised: list[dict[str, Any]] = []
    for step in steps:
        if isinstance(step, str):
            text, minutes, wait = step.strip(), None, None
        else:
            text = step.text.strip()
            minutes, wait = step.minutes, step.wait_minutes
        if not text:
            continue
        normalised.append(
            {
                'text': text,
                'minutes': str(minutes) if minutes is not None else None,
                'wait_minutes': str(wait) if wait is not None else None,
            }
        )
    return normalised


async def _culinary_source(
    db: AsyncSession, organization_id: UUID, recipe_id: UUID
) -> RecipeSnapshot:
    """The culinary recipe a formula is a snapshot of, the organization's own."""
    # Imported here so the maker module loads without the recipes module.
    from app.modules.recipes.recipes_api import recipes_api

    source = await recipes_api.get_recipe_snapshot_async(db, organization_id, recipe_id)
    if source is None:
        raise EntityNotFoundError('maker_recipe', 'Source recipe not found')
    return source


async def create_recipe(
    db: AsyncSession,
    organization_id: UUID,
    data: RecipeCreate,
    user: UserContextDTO | None = None,
) -> MakerRecipe:
    """Create a new recipe with its ingredients. The first is auto-default.

    Each ingredient goes through :func:`add_bom_line`, so a line is refused on
    the same grounds as one added later, and the refusal rolls back the whole
    recipe. With neither a loss nor a yield, the yield is what the batch weighs.
    """
    if (
        data.batch_yield_uom_id is not None
        and await core_api.uoms.get_async(db, data.batch_yield_uom_id, organization_id)
        is None
    ):
        raise EntityNotFoundError('uom')
    if data.source_recipe_id is not None:
        await _culinary_source(db, organization_id, data.source_recipe_id)
    await acquire_advisory_lock(
        db, bom_service.first_default_lock_key(organization_id, data.output_template_id)
    )
    existing_count = await db.scalar(
        select(func.count(MakerRecipe.id)).where(
            MakerRecipe.organization_id == organization_id,
            MakerRecipe.output_template_id == data.output_template_id,
        )
    )
    is_first = (existing_count or 0) == 0
    is_default = data.is_default if not is_first else True

    recipe = MakerRecipe(
        organization_id=organization_id,
        output_template_id=data.output_template_id,
        name=data.name,
        batch_yield_qty=data.batch_yield_qty or Decimal('1'),
        batch_yield_uom_id=data.batch_yield_uom_id,
        yield_stated=data.batch_yield_qty is not None,
        # Set before the lines: with a loss stated, a line nothing weighs must
        # not be refused for a missing yield. Validated once every line is in.
        expected_loss_pct=data.expected_loss_pct,
        process_steps=_normalise_process_steps(data.process_steps),
        reference_price=data.reference_price,
        is_default=is_default,
        consumption_rule=data.consumption_rule,
        source_recipe_id=data.source_recipe_id,
        # A recipe with a culinary source is a frozen snapshot of it. Set here
        # because the column is read only through ORM serialization, which the
        # dead-code check does not see.
        source_snapshot_at=(
            datetime.now(tz=UTC) if data.source_recipe_id is not None else None
        ),
    )
    db.add(recipe)
    await db.flush()
    await log_recipe_change(
        db,
        organization_id,
        user,
        recipe,
        AuditAction.CREATE,
        {
            'output': await ingredient_name(
                db, organization_id, data.output_template_id
            ),
            'batch_yield_qty': quantise_or_none(data.batch_yield_qty, 4),
            'is_default': is_default,
        },
    )
    for line in data.lines:
        await add_bom_line(db, organization_id, recipe.id, line, user)
    await db.refresh(recipe, ['lines'])
    if data.expected_loss_pct is not None:
        await processing_loss.state_expected_loss(
            db, organization_id, recipe, data.expected_loss_pct
        )
    elif data.batch_yield_qty is None:
        await processing_loss.yield_what_goes_in(db, organization_id, recipe)
    await db.flush()
    return recipe


#: UoM categories whose quantity is a measure, not a count: a recipe's servings
#: cannot stand for a yield in one of these.
_MEASURED_UOM_CATEGORIES = frozenset({'Weight', 'Volume'})


async def batch_yield_uom(
    db: AsyncSession,
    organization_id: UUID,
    output_template_id: UUID,
    uom_id: UUID | None,
) -> UomDTO | None:
    """The unit a batch yield is counted in.

    The recipe may state its own; otherwise the output product's applies.
    """
    if uom_id is None:
        template = await core_api.product_templates.get_async(
            db, organization_id, output_template_id
        )
        uom_id = template.uom_id if template else None
    if uom_id is None:
        return None
    return await core_api.uoms.get_async(db, uom_id, organization_id)


async def _is_measured_unit(
    db: AsyncSession, organization_id: UUID, uom: UomDTO
) -> bool:
    """Whether *uom* belongs to a weight or volume category."""
    return await _is_unit_of(db, organization_id, uom, _MEASURED_UOM_CATEGORIES)


async def _is_unit_of(
    db: AsyncSession, organization_id: UUID, uom: UomDTO, names: frozenset[str]
) -> bool:
    """Whether *uom* belongs to one of the categories named."""
    categories = await core_api.uoms.list_categories_for_org_async(db, organization_id)
    return any(
        category.id == uom.category_id and category.name in names
        for category in categories
    )


async def create_recipe_from_culinary(
    db: AsyncSession,
    organization_id: UUID,
    output_template_id: UUID,
    data: RecipeFromCulinaryCreate,
    user: UserContextDTO | None = None,
) -> tuple[MakerRecipe, bool]:
    """Create a maker recipe as a one-way snapshot of a culinary recipe.

    The snapshot is frozen: later edits of the culinary recipe never propagate.
    Only ingredients linked to a product template become lines; free-text ones
    have no stock to consume and are kept as the recipe's missing ingredients.
    ``source_recipe_id`` is a plain UUID, no FK across modules.

    Idempotent per (output_template_id, source_recipe_id): an existing snapshot
    is returned as it is, or refused with ``ServiceRejectionError`` when a
    different batch yield is asked for.

    Returns the recipe and whether this call created it. The caller goes on to
    create a production order, and if that is abandoned it must know whether
    the snapshot is its own to remove.

    Raises ``EntityNotFoundError`` when the culinary recipe is not in the
    organization or its module is disabled.
    """
    # The lock of create_recipe: serializes the idempotency select and insert.
    await acquire_advisory_lock(
        db, bom_service.first_default_lock_key(organization_id, output_template_id)
    )
    existing = await db.scalar(
        select(MakerRecipe.id).where(
            MakerRecipe.organization_id == organization_id,
            MakerRecipe.output_template_id == output_template_id,
            MakerRecipe.source_recipe_id == data.source_recipe_id,
        )
    )
    if existing is not None:
        recipe = await get_recipe(db, organization_id, existing)
        assert recipe is not None  # fetched by id from the same org
        # The snapshot's lines are scaled to its own yield, and orders may
        # already use it. Ignoring a different answer would plan the typed
        # output against ingredients for another amount.
        if (
            data.batch_yield_qty is not None
            and data.batch_yield_qty != recipe.batch_yield_qty
        ):
            stored_uom = await batch_yield_uom(
                db,
                organization_id,
                recipe.output_template_id,
                recipe.batch_yield_uom_id,
            )
            amount = f'{recipe.batch_yield_qty.normalize():f}'
            raise ServiceRejectionError(
                'bridge_yield_differs',
                qty=f'{amount} {stored_uom.symbol}' if stored_uom else amount,
            )
        return recipe, False

    snapshot = await _culinary_source(db, organization_id, data.source_recipe_id)
    if (
        data.batch_yield_uom_id is not None
        and await core_api.uoms.get_async(db, data.batch_yield_uom_id, organization_id)
        is None
    ):
        raise EntityNotFoundError('uom')

    # Servings are portions, so they stand for the yield only where the output
    # is counted. For a weight or volume the caller must say what a batch makes.
    if data.batch_yield_qty is None:
        output_uom = await batch_yield_uom(
            db, organization_id, output_template_id, data.batch_yield_uom_id
        )
        if output_uom is not None and await _is_measured_unit(
            db, organization_id, output_uom
        ):
            raise ServiceRejectionError('bridge_yield_required', unit=output_uom.symbol)

    # A second culinary recipe for the same product must not become default too:
    # the partial unique index allows one. Race-safe under the lock above.
    has_default = (
        await db.scalar(
            select(MakerRecipe.id).where(
                MakerRecipe.organization_id == organization_id,
                MakerRecipe.output_template_id == output_template_id,
                MakerRecipe.is_default.is_(True),
            )
        )
    ) is not None

    # Refused here as a line saved by hand is, or the run that uses the formula
    # would be refused later.
    for ing in snapshot.ingredients:
        if ing.template_id is not None:
            await _refuse_unconvertible_unit(
                db,
                organization_id,
                ing.template_id,
                ing.uom_id,
                ing.uom_symbol,
                ingredient_name=ing.name,
            )

    recipe = MakerRecipe(
        organization_id=organization_id,
        output_template_id=output_template_id,
        name=data.name or snapshot.name,
        batch_yield_qty=data.batch_yield_qty or Decimal(snapshot.servings),
        batch_yield_uom_id=data.batch_yield_uom_id,
        is_default=not has_default,
        source_recipe_id=snapshot.id,
        source_snapshot_at=datetime.now(tz=UTC),
        missing_ingredients=[
            {
                'id': str(uuid4()),
                'name': ing.name,
                'quantity': str(ing.quantity),
                'uom_id': str(ing.uom_id) if ing.uom_id else None,
                'unit': ing.uom_symbol,
            }
            for ing in snapshot.ingredients
            if ing.template_id is None
        ],
    )
    db.add(recipe)
    await db.flush()

    for ing in snapshot.ingredients:
        if ing.template_id is None:
            continue
        # `unit` is an 8-character label column and symbols are user-editable;
        # uom_id carries the unit.
        unit = (ing.uom_symbol or 'szt')[:8]
        db.add(
            BoMLine(
                organization_id=organization_id,
                recipe_id=recipe.id,
                parent_template_id=output_template_id,
                child_template_id=ing.template_id,
                qty_per_batch=ing.quantity,
                uom_id=ing.uom_id,
                unit=unit,
                yield_loss_pct=Decimal('0'),
            )
        )
    await db.flush()
    # Only the call that created it logs: the early return changed nothing.
    await log_recipe_change(
        db,
        organization_id,
        user,
        recipe,
        AuditAction.CREATE,
        {
            'output': await ingredient_name(db, organization_id, output_template_id),
            'copied_from_culinary_recipe': snapshot.name,
            'lines': await _line_count(db, organization_id, recipe.id),
        },
    )
    return recipe, True


async def update_recipe(
    db: AsyncSession,
    organization_id: UUID,
    recipe_id: UUID,
    data: RecipeUpdate,
    user: UserContextDTO | None = None,
) -> MakerRecipe:
    recipe = await get_recipe(db, organization_id, recipe_id)
    if recipe is None:
        raise EntityNotFoundError('maker_recipe', f'Recipe {recipe_id} not found')

    if (
        data.batch_yield_uom_id is not None
        and await core_api.uoms.get_async(db, data.batch_yield_uom_id, organization_id)
        is None
    ):
        raise EntityNotFoundError('uom')

    # Read before the assignments, so the entry can carry both sides.
    before = _recipe_shape(recipe)

    if data.name is not None:
        recipe.name = data.name
    if data.batch_yield_qty is not None:
        recipe.batch_yield_qty = data.batch_yield_qty
        recipe.yield_stated = True
    if data.batch_yield_uom_id is not None:
        recipe.batch_yield_uom_id = data.batch_yield_uom_id
    if data.process_steps is not None:
        recipe.process_steps = _normalise_process_steps(data.process_steps)
    if data.reference_price is not None:
        recipe.reference_price = data.reference_price
    if data.consumption_rule is not None:
        recipe.consumption_rule = data.consumption_rule
    if 'expected_loss_pct' in data.model_fields_set:
        await processing_loss.state_expected_loss(
            db, organization_id, recipe, data.expected_loss_pct
        )
    elif recipe.yield_stated and (
        data.batch_yield_qty is not None or data.batch_yield_uom_id is not None
    ):
        await processing_loss.follow_stated_yield(db, organization_id, recipe)
    elif data.batch_yield_uom_id is not None:
        # Nobody gave the yield: it is counted again in the unit now named.
        await processing_loss.follow_expected_loss(db, organization_id, recipe)
    if data.is_default is True and not recipe.is_default:
        # The lock the creating paths hold: two interleaved clear-then-set turns
        # would end with two defaults, which the index refuses with a raw
        # IntegrityError, or with none.
        await acquire_advisory_lock(
            db,
            bom_service.first_default_lock_key(
                organization_id, recipe.output_template_id
            ),
        )
        # The existing default must be cleared first, by an immediate UPDATE:
        # the ORM flushes both changes in one batch ordered by primary key, so
        # its clear could come after the set and the partial unique index would
        # refuse.
        await db.execute(
            update(MakerRecipe)
            .where(
                MakerRecipe.organization_id == organization_id,
                MakerRecipe.output_template_id == recipe.output_template_id,
                MakerRecipe.is_default.is_(True),
                MakerRecipe.id != recipe_id,
            )
            .values(is_default=False)
        )
        recipe.is_default = True

    await db.flush()
    changed = _changed_fields(before, _recipe_shape(recipe))
    if changed:
        await log_recipe_change(
            db, organization_id, user, recipe, AuditAction.UPDATE, changed
        )
    return recipe


async def delete_recipe(
    db: AsyncSession,
    organization_id: UUID,
    recipe_id: UUID,
    user: UserContextDTO | None = None,
) -> UUID:
    """Delete the recipe and answer the product it made."""
    from .exceptions import RecipeInUseError

    # Locked from the first read, so two deletes of the default cannot both
    # promote a successor.
    recipe = (
        await db.execute(
            select(MakerRecipe)
            .where(
                MakerRecipe.organization_id == organization_id,
                MakerRecipe.id == recipe_id,
            )
            .with_for_update()
        )
    ).scalar_one_or_none()
    if recipe is None:
        raise EntityNotFoundError('maker_recipe', f'Recipe {recipe_id} not found')

    # Production orders keep an FK to the recipe: refuse here, or the delete
    # fails with a raw IntegrityError (500).
    referenced_order = await db.scalar(
        select(ProductionOrder.id)
        .where(
            ProductionOrder.organization_id == organization_id,
            ProductionOrder.recipe_id == recipe_id,
        )
        .limit(1)
    )
    if referenced_order is not None:
        raise RecipeInUseError(f'Recipe {recipe_id} is referenced by production orders')

    # Logged before the delete: afterwards the name is gone.
    await log_recipe_change(
        db,
        organization_id,
        user,
        recipe,
        AuditAction.HARD_DELETE,
        {
            'output': await ingredient_name(
                db, organization_id, recipe.output_template_id
            ),
            'lines_removed': await _line_count(db, organization_id, recipe_id),
        },
    )
    template_id = recipe.output_template_id
    was_default = recipe.is_default
    await db.delete(recipe)
    await db.flush()

    if was_default:
        # A template with at least one recipe always has exactly one default:
        # the oldest remaining recipe takes over.
        next_default = (
            await db.execute(
                select(MakerRecipe)
                .where(
                    MakerRecipe.organization_id == organization_id,
                    MakerRecipe.output_template_id == template_id,
                )
                .order_by(MakerRecipe.created_at.asc())
                .limit(1)
            )
        ).scalar_one_or_none()
        if next_default is not None:
            next_default.is_default = True
            await db.flush()
    return template_id


async def formula_names_product(
    db: AsyncSession, organization_id: UUID, template_id: UUID
) -> bool:
    """Whether any formula makes this product or takes it as an ingredient."""
    makes = select(MakerRecipe.id).where(
        MakerRecipe.organization_id == organization_id,
        MakerRecipe.output_template_id == template_id,
    )
    takes = select(BoMLine.id).where(
        BoMLine.organization_id == organization_id,
        BoMLine.child_template_id == template_id,
    )
    return bool(await db.scalar(select(or_(makes.exists(), takes.exists()))))


# ---------------------------------------------------------------------------
# BOM lines (per recipe)
# ---------------------------------------------------------------------------


async def _get_line_of_recipe(
    db: AsyncSession,
    organization_id: UUID,
    recipe_id: UUID,
    line_id: UUID,
) -> BoMLine:
    """Fetch a line by (id, recipe, org) or raise 404.

    Scoped on ``recipe_id`` too, or a caller could edit a sibling formula's line
    by naming the wrong recipe in the path.
    """
    result = await db.execute(
        select(BoMLine).where(
            BoMLine.id == line_id,
            BoMLine.recipe_id == recipe_id,
            BoMLine.organization_id == organization_id,
        )
    )
    line = result.scalar_one_or_none()
    if line is None:
        # Logs only: ``map_service_errors`` builds the 404 from the resource
        # slug, so this text never reaches a response body.
        raise EntityNotFoundError('bom_line', f'BOM line {line_id} not found')
    return line


async def _stock_unit_from_items_async(
    db: AsyncSession,
    organization_id: UUID,
    template_id: UUID,
) -> UUID | None:
    """The unit this product's items hold, for a template that names none.

    None when the items disagree, since there is no single stock unit to compare
    a line with. Reads the whole set: in a paginated sample the newest rows
    could outvote an older one.
    """
    units = {
        uom_id
        for uom_id in await core_api.items.distinct_uom_ids_for_template_async(
            db, organization_id, template_id=template_id
        )
        if uom_id is not None
    }
    return units.pop() if len(units) == 1 else None


async def _refuse_unconvertible_unit(
    db: AsyncSession,
    organization_id: UUID,
    child_template_id: UUID,
    line_uom_id: UUID | None,
    line_unit_text: str | None = None,
    *,
    ingredient_name: str | None = None,
) -> str | None:
    """Refuse a line written in a unit the ingredient's stock cannot be read in.

    Otherwise "7 pieces of flour" against stock kept in kilograms would be
    costed and consumed as a number with no unit.

    The line names its unit by id or by free text, which the catalogue resolves,
    aliases included. Text no unit knows is refused too; blank text beside no id
    is a bare number counted in the stock unit.

    The stock unit comes from the template, else from its items. When neither
    knows it, nothing is refused.

    *ingredient_name* is given where a whole recipe is written at once, so the
    refusal says which line it is about.

    Returns the line's unit symbol, for the label the row stores, or ``None``
    when the line names no unit the catalogue knows or the stock unit is not
    known.
    """
    templates = await core_api.product_templates.get_many_async(
        db, organization_id, [child_template_id]
    )
    template = templates.get(child_template_id)
    stock_uom_id = template.uom_id if template else None
    if stock_uom_id is None:
        stock_uom_id = await _stock_unit_from_items_async(
            db, organization_id, child_template_id
        )
    if stock_uom_id is None:
        if (
            line_uom_id is not None
            and await core_api.uoms.get_async(db, line_uom_id, organization_id) is None
        ):
            raise EntityNotFoundError('uom')
        return None

    uoms = {
        uom.id: uom
        for uom in await core_api.uoms.list_for_org_async(db, organization_id)
    }
    stock_uom = uoms.get(stock_uom_id)
    text = (line_unit_text or '').strip()
    if line_uom_id is None and text:
        line_uom_id = await UomResolverAsync(db, organization_id).resolve(text)
    line_uom = uoms.get(line_uom_id) if line_uom_id is not None else None

    if not bom_service.unit_reads_as_stock(
        line_uom_id, line_uom, text, stock_uom, product=template, uoms=uoms
    ):
        raise await _unit_refusal(
            db, organization_id, line_uom, stock_uom, text, ingredient_name
        )
    return line_uom.symbol if line_uom else None


async def _unit_refusal(
    db: AsyncSession,
    organization_id: UUID,
    line_uom: UomDTO | None,
    stock_uom: UomDTO | None,
    line_text: str,
    ingredient_name: str | None,
) -> CodedRejectionError:
    """The refusal of a line whose unit the ingredient's stock cannot be read in.

    Recording what one stock unit weighs or holds is offered only where it could
    help: a weight or volume on the line, against a stock that is not a weight.
    """
    offer_measure = (
        line_uom is not None
        and stock_uom is not None
        and await _is_measured_unit(db, organization_id, line_uom)
        and not await _is_unit_of(db, organization_id, stock_uom, frozenset({'Weight'}))
    )
    context: dict[str, Any] = {
        'line_unit': get_unit_label(line_uom.symbol) if line_uom else line_text,
        'stock_unit': get_unit_label(stock_uom.symbol) if stock_uom else '?',
    }
    if ingredient_name:
        return CodedRejectionError(
            'bridge_line_unit_not_convertible'
            if offer_measure
            else 'bridge_line_unit_other_kind',
            code='BRIDGE_LINE_UNIT_NOT_CONVERTIBLE',
            name=ingredient_name,
            **context,
        )
    return CodedRejectionError(
        'bom_line_unit_not_convertible'
        if offer_measure
        else 'bom_line_unit_other_kind',
        code='BOM_LINE_UNIT_NOT_CONVERTIBLE',
        **context,
    )


async def add_bom_line(
    db: AsyncSession,
    organization_id: UUID,
    recipe_id: UUID,
    data: BoMLineCreateForRecipe,
    user: UserContextDTO | None = None,
) -> BoMLine:
    """Add an ingredient line to the recipe named in the path.

    The parent product is the recipe's own output, so a product with several
    formulas is edited like any other.
    """
    from .exceptions import DuplicateBomLineError

    recipe = await get_recipe(db, organization_id, recipe_id)
    if recipe is None:
        raise EntityNotFoundError('maker_recipe', f'Recipe {recipe_id} not found')

    if recipe.output_template_id == data.child_template_id:
        raise ServiceRejectionError('bom_line_self_reference')

    # A payload foreign key, which the tenancy linter cannot see: unchecked, a
    # line could point into another organization's catalogue.
    ingredient_template = await core_api.product_templates.get_async(
        db, organization_id, data.child_template_id
    )
    if ingredient_template is None:
        raise EntityNotFoundError(
            'product_template',
            f'Template {data.child_template_id} not found',
        )

    await bom_service.ensure_no_cycle(
        db, organization_id, recipe.output_template_id, data.child_template_id
    )

    unit_symbol = await _refuse_unconvertible_unit(
        db, organization_id, data.child_template_id, data.uom_id, data.unit
    )
    line = BoMLine(
        organization_id=organization_id,
        recipe_id=recipe.id,
        parent_template_id=recipe.output_template_id,
        child_template_id=data.child_template_id,
        qty_per_batch=data.qty_per_batch,
        uom_id=data.uom_id,
        # The label follows the unit when one is named. The column holds eight
        # characters, a symbol up to ten.
        unit=(unit_symbol or data.unit)[:8],
        yield_loss_pct=data.yield_loss_pct,
        make_fresh=data.make_fresh,
        group_name=_group_name(data.group_name),
        notes=data.notes,
    )
    db.add(line)
    try:
        await db.flush()
    except IntegrityError as exc:
        raise DuplicateBomLineError(
            f'Recipe {recipe_id} already lists ingredient {data.child_template_id}'
        ) from exc
    await processing_loss.follow_expected_loss(db, organization_id, recipe)
    await log_recipe_change(
        db,
        organization_id,
        user,
        recipe,
        AuditAction.UPDATE,
        {
            'ingredient_added': await ingredient_name(
                db, organization_id, data.child_template_id
            ),
            'qty_per_batch': quantise(data.qty_per_batch, 4),
            'quantity_unit': await _uom_symbol(db, line.uom_id, organization_id)
            or line.unit,
        },
    )
    return line


async def delete_bom_line(
    db: AsyncSession,
    organization_id: UUID,
    recipe_id: UUID,
    line_id: UUID,
    user: UserContextDTO | None = None,
) -> None:
    """Remove one ingredient line from a recipe."""
    line = await _get_line_of_recipe(db, organization_id, recipe_id, line_id)
    recipe = await get_recipe(db, organization_id, recipe_id)
    ingredient = await ingredient_name(db, organization_id, line.child_template_id)
    removed_qty = quantise(line.qty_per_batch, 4)
    removed_unit = await _uom_symbol(db, line.uom_id, organization_id) or line.unit
    await db.delete(line)
    await db.flush()
    if recipe is not None:
        # Taking a line away must not be refused by the ones still there.
        await processing_loss.follow_expected_loss(
            db, organization_id, recipe, keep_yield=True
        )
        await log_recipe_change(
            db,
            organization_id,
            user,
            recipe,
            AuditAction.UPDATE,
            {
                'ingredient_removed': ingredient,
                'qty_per_batch': removed_qty,
                'quantity_unit': removed_unit,
            },
        )


async def update_bom_line(
    db: AsyncSession,
    organization_id: UUID,
    recipe_id: UUID,
    line_id: UUID,
    data: BoMLineUpdate,
    user: UserContextDTO | None = None,
) -> BoMLine:
    """Update a BOM line in-place (qty_per_batch / uom_id / yield_loss / notes).

    The yield follows only an edit to the quantity, unit or yield loss: a class,
    a freshness flag or a note does not change what the batch weighs.
    """
    line = await _get_line_of_recipe(db, organization_id, recipe_id, line_id)
    before = _line_shape(line, await _uom_symbol(db, line.uom_id, organization_id))

    # The add path's gate, or a refused unit could be patched in afterwards.
    # What is checked is the unit that will stand after this edit, so a line
    # already mismatched cannot pass as a bare quantity edit.
    resulting_uom_id = data.uom_id if data.uom_id is not None else line.uom_id
    unit_symbol = await _refuse_unconvertible_unit(
        db,
        organization_id,
        line.child_template_id,
        resulting_uom_id,
        line.unit,
    )

    if data.qty_per_batch is not None:
        line.qty_per_batch = data.qty_per_batch
    if data.uom_id is not None:
        line.uom_id = data.uom_id
        # The label follows the unit, or the row would show grams beside a
        # number the shelf reads in pieces.
        if unit_symbol:
            line.unit = unit_symbol[:8]
    if data.yield_loss_pct is not None:
        line.yield_loss_pct = data.yield_loss_pct
    if data.make_fresh is not None:
        line.make_fresh = data.make_fresh
    if data.group_name is not None:
        line.group_name = _group_name(data.group_name)
    if data.notes is not None:
        line.notes = data.notes

    await db.flush()
    after = _line_shape(line, await _uom_symbol(db, line.uom_id, organization_id))
    changed = _changed_fields(before, after)
    recipe = await get_recipe(db, organization_id, recipe_id)
    # Only these three change what the batch weighs, and a recipe holding a line
    # nothing weighs must not be refused for an edit that changes no weight.
    if recipe is not None and any(
        before[field] != after[field]
        for field in ('qty_per_batch', 'uom', 'yield_loss_pct')
    ):
        await processing_loss.follow_expected_loss(db, organization_id, recipe)
    if changed and recipe is not None:
        # One unit speaks for both sides only while the line keeps it; a changed
        # unit is listed among the changes.
        kept_unit = before['uom'] == after['uom']
        await log_recipe_change(
            db,
            organization_id,
            user,
            recipe,
            AuditAction.UPDATE,
            {
                'ingredient': await ingredient_name(
                    db, organization_id, line.child_template_id
                ),
                **changed,
                **({'quantity_unit': after['uom'] or line.unit} if kept_unit else {}),
            },
        )
    return line


# ---------------------------------------------------------------------------
# Cost lines
# ---------------------------------------------------------------------------


async def create_cost_line(
    db: AsyncSession,
    organization_id: UUID,
    recipe_id: UUID,
    data: RecipeCostLineCreate,
    user: UserContextDTO | None = None,
) -> MakerRecipeCostLine:
    recipe = await get_recipe(db, organization_id, recipe_id)
    if recipe is None:
        raise EntityNotFoundError('maker_recipe', f'Recipe {recipe_id} not found')

    cost_line = MakerRecipeCostLine(
        recipe_id=recipe_id,
        organization_id=organization_id,
        kind=data.kind,
        label=data.label,
        amount=data.amount,
        sort_order=data.sort_order,
    )
    db.add(cost_line)
    await db.flush()
    await log_recipe_change(
        db,
        organization_id,
        user,
        recipe,
        AuditAction.UPDATE,
        {'cost_line_added': data.label, 'amount': quantise(data.amount, 2)},
    )
    return cost_line


async def update_cost_line(
    db: AsyncSession,
    organization_id: UUID,
    line_id: UUID,
    data: RecipeCostLineUpdate,
    user: UserContextDTO | None = None,
) -> MakerRecipeCostLine:

    result = await db.execute(
        select(MakerRecipeCostLine).where(
            MakerRecipeCostLine.id == line_id,
            MakerRecipeCostLine.organization_id == organization_id,
        )
    )
    cost_line = result.scalar_one_or_none()
    if cost_line is None:
        raise EntityNotFoundError('cost_line', f'Cost line {line_id} not found')

    before = _cost_line_shape(cost_line)

    if data.kind is not None:
        cost_line.kind = data.kind
    if data.label is not None:
        cost_line.label = data.label
    if data.amount is not None:
        cost_line.amount = data.amount
    if data.sort_order is not None:
        cost_line.sort_order = data.sort_order

    await db.flush()
    changed = _changed_fields(before, _cost_line_shape(cost_line))
    recipe = await get_recipe(db, organization_id, cost_line.recipe_id)
    if changed and recipe is not None:
        await log_recipe_change(
            db,
            organization_id,
            user,
            recipe,
            AuditAction.UPDATE,
            {'cost_line': cost_line.label, **changed},
        )
    return cost_line


async def delete_cost_line(
    db: AsyncSession,
    organization_id: UUID,
    line_id: UUID,
    user: UserContextDTO | None = None,
) -> None:
    result = await db.execute(
        select(MakerRecipeCostLine).where(
            MakerRecipeCostLine.id == line_id,
            MakerRecipeCostLine.organization_id == organization_id,
        )
    )
    cost_line = result.scalar_one_or_none()
    if cost_line is None:
        raise EntityNotFoundError('cost_line', f'Cost line {line_id} not found')
    recipe = await get_recipe(db, organization_id, cost_line.recipe_id)
    label, amount = cost_line.label, quantise(cost_line.amount, 2)
    await db.delete(cost_line)
    await db.flush()
    if recipe is not None:
        await log_recipe_change(
            db,
            organization_id,
            user,
            recipe,
            AuditAction.UPDATE,
            {'cost_line_removed': label, 'amount': amount},
        )


# ---------------------------------------------------------------------------
# Catalog (GET /maker/recipes)
# ---------------------------------------------------------------------------


async def list_catalog(
    db: AsyncSession,
    organization_id: UUID,
    *,
    search: str | None = None,
    output_template_id: UUID | None = None,
    sort: str = 'newest',
    offset: int = 0,
    limit: int = 50,
) -> tuple[list[MakerRecipe], int]:
    """A page of the organization's recipes, and how many match in all.

    ``output_template_id`` narrows the list to one product's formulas.
    """
    base_where = [MakerRecipe.organization_id == organization_id]
    if search:
        base_where.append(MakerRecipe.name.ilike(f'%{escape_ilike(search)}%'))
    if output_template_id is not None:
        base_where.append(MakerRecipe.output_template_id == output_template_id)

    stmt = select(MakerRecipe).where(*base_where)
    if sort == 'oldest':
        stmt = stmt.order_by(MakerRecipe.created_at.asc())
    elif sort == 'name':
        stmt = stmt.order_by(MakerRecipe.name.asc())
    else:
        stmt = stmt.order_by(MakerRecipe.created_at.desc())

    return await paginate_async(db, stmt, limit=limit, offset=offset)


@dataclass(frozen=True)
class LastProduction:
    """What the most recent completed run of a recipe cost, and how well.

    ``uncosted_ingredients`` is how many of that run's ingredients had no known
    purchase rate. Completion prices those at zero, so without the count a cost
    nobody knows reads like a product that costs nothing to make.
    """

    unit_cost: Decimal | None
    completed_at: datetime | None
    uncosted_ingredients: int = 0
    #: The run closed with more than it planned, so its per-unit cost spreads
    #: the batch over a quantity the ingredients did not grow with.
    overproduced: bool = False


async def get_last_unit_costs(
    db: AsyncSession,
    organization_id: UUID,
    recipe_ids: list[UUID],
) -> dict[UUID, LastProduction]:
    """The last completed run of each recipe; recipes never completed are absent."""
    if not recipe_ids:
        return {}

    result = await db.execute(
        select(
            ProductionOrder.id,
            ProductionOrder.recipe_id,
            ProductionOrder.total_cost,
            ProductionOrder.unit_cost_snapshot,
            ProductionOrder.planned_qty,
            ProductionOrder.actual_qty,
            ProductionOrder.overproduced,
            ProductionOrder.completed_at,
        )
        .where(
            ProductionOrder.organization_id == organization_id,
            ProductionOrder.recipe_id.in_(recipe_ids),
            ProductionOrder.status == 'COMPLETED',
        )
        .order_by(
            ProductionOrder.recipe_id,
            ProductionOrder.completed_at.desc().nullslast(),
        )
    )
    rows = result.all()

    latest: dict[UUID, Any] = {}
    for row in rows:
        latest.setdefault(row.recipe_id, row)

    uncosted = await uncosted_line_counts(db, [row.id for row in latest.values()])

    costs: dict[UUID, LastProduction] = {}
    for rid, row in latest.items():
        # The rate the run closed at. A legacy row without one divides its
        # stored total, once.
        effective_qty = row.actual_qty or row.planned_qty
        unit_cost = row.unit_cost_snapshot
        if unit_cost is None and row.total_cost is not None:
            if effective_qty and effective_qty > 0:
                unit_cost = quantise(row.total_cost / effective_qty, PRICE_SCALE)
        if unit_cost is not None:
            # Quantized so the API never emits a Decimal in scientific notation
            # (``Decimal('0E+1')`` from a zero-cost division).
            unit_cost = quantise(unit_cost, PRICE_SCALE)
        costs[rid] = LastProduction(
            unit_cost=unit_cost,
            completed_at=row.completed_at,
            uncosted_ingredients=uncosted.get(row.id, 0),
            overproduced=row.overproduced,
        )
    return costs


async def uncosted_line_counts(
    db: AsyncSession, order_ids: list[UUID]
) -> dict[UUID, int]:
    """How many ingredients each run consumed without a known cost rate.

    Read from what completion wrote on each line, not derived again from prices
    that may have moved since.
    """
    if not order_ids:
        return {}

    rows = await db.execute(
        select(
            ProductionOrderLine.production_order_id,
            func.count(ProductionOrderLine.id),
        )
        .where(
            ProductionOrderLine.production_order_id.in_(order_ids),
            ProductionOrderLine.unit_cost_snapshot.is_(None),
            ProductionOrderLine.consumed_qty > 0,
        )
        .group_by(ProductionOrderLine.production_order_id)
    )
    return {row[0]: row[1] for row in rows.all()}


async def uncosted_line_names(
    db: AsyncSession, organization_id: UUID, order_ids: list[UUID]
) -> dict[UUID, list[str]]:
    """The names behind :func:`uncosted_line_counts`, for a card without lines.

    The same rule as the count: a line the run consumed with no recorded rate.
    """
    if not order_ids:
        return {}

    rows = await db.execute(
        select(
            ProductionOrderLine.production_order_id,
            ProductionOrderLine.child_template_id,
        ).where(
            ProductionOrderLine.production_order_id.in_(order_ids),
            ProductionOrderLine.unit_cost_snapshot.is_(None),
            ProductionOrderLine.consumed_qty > 0,
        )
    )
    ids_by_order: dict[UUID, list[UUID]] = {}
    for order_id, template_id in rows.all():
        ids_by_order.setdefault(order_id, []).append(template_id)
    if not ids_by_order:
        return {}
    found = await core_api.product_templates.names_and_units_async(
        db,
        organization_id,
        {template_id for ids in ids_by_order.values() for template_id in ids},
    )
    names_by_order: dict[UUID, list[str]] = {}
    for order_id, template_ids in ids_by_order.items():
        names: list[str] = []
        for template_id in template_ids:
            name = found.get(template_id, (None, None))[0]
            if name and name not in names:
                names.append(name)
        names_by_order[order_id] = names
    return names_by_order


# ---------------------------------------------------------------------------
# Module settings
# ---------------------------------------------------------------------------


async def get_settings(
    db: AsyncSession,
    organization_id: UUID,
    *,
    for_update: bool = False,
) -> MakerModuleSettings:
    """Return settings for the org; a missing row reads as all defaults.

    A read takes no lock and never writes, so readers do not wait on each other
    and a GET creates no row. A caller about to act on a setting, or change one,
    asks for ``for_update=True``: that holds the row until its transaction ends
    and creates it with the defaults when absent.

    Creation is serialised with an advisory lock: ``SELECT ... FOR UPDATE``
    cannot lock a row that does not exist, so two concurrent first requests
    would both INSERT and one would fail the primary key.
    """
    if for_update:
        await acquire_advisory_lock(db, f'maker_settings:{organization_id}')
    stmt = select(MakerModuleSettings).where(
        MakerModuleSettings.organization_id == organization_id,
    )
    if for_update:
        stmt = stmt.with_for_update()
    result = await db.execute(stmt)
    settings = result.scalar_one_or_none()
    if settings is None:
        if not for_update:
            # The unsaved instance answers with the values the insert would
            # write, timestamps included, so a reader cannot tell the two apart.
            return MakerModuleSettings(
                organization_id=organization_id,
                **{
                    column.key: column.default.arg(None)
                    if column.default.is_callable
                    else column.default.arg
                    for column in MakerModuleSettings.__table__.columns
                    if column.default is not None
                },
            )
        settings = MakerModuleSettings(organization_id=organization_id)
        db.add(settings)
        await db.flush()
    return settings


async def update_settings(
    db: AsyncSession,
    organization_id: UUID,
    reference_direction: str | None = None,
    allow_overproduction: bool | None = None,
    availability_check_scope: str | None = None,
    create_on_shortage_strategy: str | None = None,
    labor_hourly_rate: Decimal | None = None,
) -> MakerModuleSettings:
    settings = await get_settings(db, organization_id, for_update=True)
    if reference_direction is not None:
        settings.reference_direction = reference_direction
    if allow_overproduction is not None:
        settings.allow_overproduction = allow_overproduction
    if availability_check_scope is not None:
        settings.availability_check_scope = availability_check_scope
    if create_on_shortage_strategy is not None:
        settings.create_on_shortage_strategy = create_on_shortage_strategy
    if labor_hourly_rate is not None:
        settings.labor_hourly_rate = labor_hourly_rate
    await db.flush()
    return settings
