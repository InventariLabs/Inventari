"""Shared helpers for meal plan services."""

from __future__ import annotations

from collections import Counter
from datetime import date
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import ConflictException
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


def listed_meals_of(plan: MealPlan) -> list[list[str | int]]:
    """The meals a shopping list made from this plan now is made from: recipe and
    servings, not the day.

    The servings are the effective ones the list is scaled by, so raising the plan's
    default counts as asking for more.
    """
    return [
        [str(entry.recipe_id), _get_effective_servings(entry, plan)]
        for entry in plan.entries
    ]


def _servings_by_recipe(meals: list[list[str | int]]) -> Counter[str]:
    servings: Counter[str] = Counter()
    for recipe_id, count in meals:
        servings[str(recipe_id)] += int(count)
    return servings


def meals_not_on_the_list(plan: MealPlan) -> bool:
    """Whether the plan asks for more of a dish than its shopping list was made for.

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
    listed = _servings_by_recipe(plan.listed_meals)
    planned = _servings_by_recipe(listed_meals_of(plan))
    return any(count > listed[recipe_id] for recipe_id, count in planned.items())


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
