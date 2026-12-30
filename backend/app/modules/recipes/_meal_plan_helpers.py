"""Shared helpers for meal plan services."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UomDTO
from app.core.exceptions import ConflictException
from app.core.public_api import core_api
from app.i18n.service import get_current_lang, get_error_message

from .models import MealPlan, MealPlanEntry, MealSlot, Recipe

#: A plan covers at most this many calendar days, first and last included.
_MAX_PLAN_DAYS = 14


def _plan_is_too_long(start: date, end: date) -> bool:
    """Whether a plan from *start* to *end* spans more than ``_MAX_PLAN_DAYS`` days,
    both ends counted.
    """
    return (end - start).days >= _MAX_PLAN_DAYS


def _get_effective_servings(
    entry: MealPlanEntry, plan: MealPlan, recipe: Recipe | None = None
) -> int:
    """How many servings this entry stands for.

    The entry decides, then the plan, then the recipe itself. The constant 2 is the
    last resort: ahead of the recipe it would make the shopping list ask for twice the
    ingredients of a one-serving recipe, which nobody agreed to.
    """
    if entry.servings:
        return entry.servings
    if plan.default_servings:
        return plan.default_servings
    # Only a recipe already in hand: `entry.recipe` is a lazy relationship, and
    # touching an unloaded one in an async session raises.
    source = recipe if recipe is not None else entry.__dict__.get('recipe')
    if source is not None and source.servings:
        return int(source.servings)
    return 2


@dataclass(frozen=True)
class PlannedProductLine:
    """A planned product, shaped as the one ingredient the stock and nutrition
    readings understand.
    """

    entry_id: UUID
    date: date
    template_id: UUID
    name: str
    quantity: Decimal
    uom_id: UUID | None
    uom: UomDTO | None
    template: None = None
    ingredient_group_name: None = None
    calories_kcal_per_100g: None = None
    is_optional: bool = False


async def planned_products_async(
    db: AsyncSession,
    entries: Iterable[MealPlanEntry],
    org_id: UUID,
    uoms_by_id: Mapping[UUID, UomDTO],
) -> list[PlannedProductLine]:
    """The products *entries* plan, their definitions read in one go.

    A line without a unit of its own is in the product's.
    """
    planned = [e for e in entries if e.template_id is not None]
    if not planned:
        return []
    templates = await core_api.product_templates.get_many_async(
        db, org_id, list({e.template_id for e in planned if e.template_id})
    )
    lines = []
    for entry in planned:
        template = templates.get(entry.template_id) if entry.template_id else None
        if template is None or entry.quantity is None:
            continue
        uom_id = entry.uom_id or template.uom_id
        lines.append(
            PlannedProductLine(
                entry_id=entry.id,
                date=entry.date,
                template_id=template.id,
                name=template.name,
                quantity=entry.quantity,
                uom_id=uom_id,
                uom=uoms_by_id.get(uom_id) if uom_id else None,
            )
        )
    return lines


def listed_meals_of(plan: MealPlan) -> list[list[str | int]]:
    """What a shopping list made from this plan now is made from: each recipe and its
    servings, each product not yet eaten and its quantity, not the day.

    The servings are the effective ones the list is scaled by, so raising the plan's
    default counts as asking for more. A product is keyed with its unit, so grams
    and pieces of it are not added up. A note asks for nothing.
    """
    meals: list[list[str | int]] = []
    for entry in plan.entries:
        if entry.recipe_id is not None:
            meals.append([str(entry.recipe_id), _get_effective_servings(entry, plan)])
        elif entry.template_id is not None and entry.eaten_at is None:
            key = f'product:{entry.template_id}:{entry.uom_id}'
            meals.append([key, str(entry.quantity)])
    return meals


def _amounts_by_meal(meals: list[list[str | int]]) -> defaultdict[str, Decimal]:
    amounts: defaultdict[str, Decimal] = defaultdict(Decimal)
    for key, amount in meals:
        amounts[str(key)] += Decimal(str(amount))
    return amounts


def meals_not_on_the_list(plan: MealPlan) -> bool:
    """Whether the plan asks for more of a dish or a product than its shopping list
    was made for.

    Compares the meals planned now with those the list was generated from, by each
    recipe's servings in total: a list made for five servings covers a plan cut to
    two, and the dish planned twice at two each. Without a list the answer is no. A
    list whose meals were not recorded is not vouched for, so the screen offers the
    refresh that records them.
    """
    if plan.shopping_list_id is None:
        return False
    if plan.listed_meals is None:
        return True
    listed = _amounts_by_meal(plan.listed_meals)
    planned = _amounts_by_meal(listed_meals_of(plan))
    return any(amount > listed[key] for key, amount in planned.items())


def _validate_entry(plan: MealPlan, entry_date: date, slot: MealSlot) -> None:
    if entry_date < plan.start_date or entry_date > plan.end_date:
        raise ConflictException(
            'ENTRY_DATE_OUT_OF_RANGE',
            get_error_message('meal_plan_entry_date_out_of_range', get_current_lang()),
        )
    if slot.value not in plan.enabled_slots:
        raise ConflictException(
            'SLOT_NOT_ENABLED',
            get_error_message('meal_plan_slot_not_enabled', get_current_lang()),
        )


async def _next_order_in_cell_async(
    db: AsyncSession, plan_id: UUID, entry_date: date, slot: MealSlot
) -> int:
    """The next free position in (date, slot), after the dishes already there.

    A cell holds several dishes and the unique constraint covers the order within it.
    """
    max_order = await db.scalar(
        select(func.max(MealPlanEntry.order)).where(
            MealPlanEntry.meal_plan_id == plan_id,
            MealPlanEntry.date == entry_date,
            MealPlanEntry.slot == slot,
        )
    )
    return (max_order if max_order is not None else -1) + 1
