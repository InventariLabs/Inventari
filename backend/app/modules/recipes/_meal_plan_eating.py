"""Planned products: what may be planned, and eating one, which takes it from stock."""

from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import ItemAction, ProductTemplateDTO
from app.core.exceptions import NotFoundException, ServiceRejectionError
from app.core.public_api import core_api
from app.i18n.service import get_current_lang

from ._meal_plan_async_schema import _entry_to_schema_async, _require_plan_async
from ._references import ensure_references_visible
from .models import MealPlanEntry
from .schemas import MealPlanEntryCreate, MealPlanEntrySchema

#: What the stock ledger files an eaten product under.
EATEN_MOVE_REFERENCE_TYPE = 'meal_plan'


async def _quantity_from_stock_async(
    db: AsyncSession,
    org_id: UUID,
    template: ProductTemplateDTO,
    quantity: Decimal,
    uom_id: UUID | None,
) -> Decimal:
    """*quantity* in the product's stock unit, refused when stock would keep none."""
    stored = await core_api.uoms.to_stock_uom_async(
        db, org_id, template.id, quantity, uom_id
    )
    if not stored:
        raise ServiceRejectionError(
            'stock_quantity_below_precision', product=template.name
        )
    return stored


async def check_planned_product(
    db: AsyncSession, data: MealPlanEntryCreate, org_id: UUID
) -> None:
    """Refuse a product, a unit or an amount that could never be eaten as planned."""
    await ensure_references_visible(
        db, org_id, template_ids=[data.template_id], uom_ids=[data.uom_id]
    )
    assert data.template_id is not None and data.quantity is not None
    template = await core_api.product_templates.get_async(db, org_id, data.template_id)
    assert template is not None
    unit_id = data.uom_id or template.uom_id
    if unit_id is None:
        return
    await core_api.uoms.validate_quantity_precision_async(
        db, unit_id, data.quantity, org_id
    )
    await _quantity_from_stock_async(db, org_id, template, data.quantity, data.uom_id)


async def carried_over_eaten(
    db: AsyncSession, plan_id: UUID, planned: list[MealPlanEntryCreate]
) -> list[datetime | None]:
    """When each of *planned* was eaten, for a plan whose entries are written anew.

    An entry that says what an eaten one said is that meal; without this, saving
    the plan again would let it be taken from stock a second time.
    """
    rows = await db.scalars(
        select(MealPlanEntry)
        .where(
            MealPlanEntry.meal_plan_id == plan_id,
            MealPlanEntry.eaten_at.is_not(None),
        )
        .with_for_update()
    )
    eaten: dict[tuple[object, ...], list[datetime | None]] = {}
    for row in rows:
        key = (row.date, row.slot, row.template_id, row.quantity, row.uom_id)
        eaten.setdefault(key, []).append(row.eaten_at)
    carried: list[datetime | None] = []
    for entry in planned:
        key = (entry.date, entry.slot, entry.template_id, entry.quantity, entry.uom_id)
        carried.append(eaten[key].pop() if eaten.get(key) else None)
    return carried


async def eat_entry_async(
    db: AsyncSession, plan_id: UUID, entry_id: UUID, org_id: UUID, user_id: UUID
) -> MealPlanEntrySchema:
    """Take a planned product out of stock and mark the meal eaten.

    All of the planned quantity or nothing: a shelf that holds less refuses.
    """
    plan = await _require_plan_async(db, plan_id, org_id)
    entry = await db.scalar(
        select(MealPlanEntry)
        .where(MealPlanEntry.id == entry_id, MealPlanEntry.meal_plan_id == plan_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if entry is None:
        raise NotFoundException('meal_plan_entry', get_current_lang())
    if entry.template_id is None or entry.quantity is None:
        raise ServiceRejectionError('meal_plan_only_a_product_is_eaten')
    if entry.eaten_at is not None:
        raise ServiceRejectionError('meal_plan_already_eaten')

    await core_api.periods.check_not_closed_async(
        db, org_id, await core_api.organizations.today_async(db, org_id)
    )
    template = await core_api.product_templates.get_async(db, org_id, entry.template_id)
    assert template is not None
    quantity = await _quantity_from_stock_async(
        db, org_id, template, entry.quantity, entry.uom_id
    )
    taken = await core_api.stock.take_from_the_records_async(
        db,
        org_id,
        entry.template_id,
        None,
        quantity,
        user_id=user_id,
        history_changes={'reason': 'meal_plan', 'meal_plan_entry_id': str(entry.id)},
        reference_type=EATEN_MOVE_REFERENCE_TYPE,
        reference_id=entry.id,
        file_when_emptied=True,
    )
    # Recorded as used up, so the consumption report counts it like stock taken
    # off the shelf by hand.
    for record in taken:
        await core_api.valuation.record_delivery_async(
            db,
            org_id,
            entry.template_id,
            record.consumed,
            reason=ItemAction.USED.value,
            item_id=record.record_id,
        )
    entry.eaten_at = datetime.now(UTC)
    await db.flush()
    return await _entry_to_schema_async(entry, plan, db, org_id)
