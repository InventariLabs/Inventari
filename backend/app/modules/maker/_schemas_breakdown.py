"""Pydantic schemas for cost breakdown endpoints."""

from __future__ import annotations

from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

#: A product with no formula and a formula with no lines are different
#: answers: the reader is sent to create the first and to fill the second.
RecipeState = Literal['no_recipe', 'empty', 'has_lines']


class CostBreakdownPlannedDraw(BaseModel):
    """One shelf a planned draw would take from, and how much of it.

    The same plan completion draws by, read before anything leaves stock, while
    the run can still be changed. It moves no stock.
    """

    location_id: UUID
    # None when the location row was deleted after stock landed on it.
    location_name: str | None = None
    quantity: Decimal


class CostBreakdownEntry(BaseModel):
    """Per-ingredient cost contribution to a production run."""

    model_config = ConfigDict(from_attributes=True)

    child_template_id: UUID
    consumed_qty: Decimal
    unit: str
    # The average rate of the layers still on hand. The stock value itself is
    # FIFO; ``cost_source`` calls the rate 'avco'.
    unit_cost: Decimal | None = None
    cost: Decimal | None
    # Percentage of the response's ``total_cost``, which includes fixed costs
    # and labour, so the ingredients' shares can add up to less than 100.
    percentage_of_total: Decimal | None
    # 'avco' | 'supplier' | 'last_purchase' | 'typed' (estimates) | 'fifo'
    # (actual) | 'none'
    cost_source: str
    # Denormalised display name (None when the template was deleted).
    child_template_name: str | None = None
    # Shelf by shelf, in the order the run would draw. Empty when no shelf
    # holds any; a shelf short of the whole need still names what it would give.
    planned_draws: list[CostBreakdownPlannedDraw] = Field(default_factory=list)


class CostBreakdownResponse(BaseModel):
    """Output for GET /breakdown and POST /production/orders/preview."""

    model_config = ConfigDict(from_attributes=True)

    output_template_id: UUID
    planned_qty: Decimal
    planned_uom_symbol: str | None = None
    """Unit ``planned_qty`` is counted in (the output product's)."""

    total_cost: Decimal
    """What the quantity costs to make: ingredients, fixed costs and labour."""
    ingredients_cost: Decimal = Decimal('0.00')
    """The ingredients' part of ``total_cost`` — what ``entries`` add up to."""
    fixed_cost: Decimal = Decimal('0.00')
    """The formula's fixed cost lines, scaled to the quantity."""
    labour_cost: Decimal = Decimal('0.00')
    """The formula's timed steps at the organization's rate, scaled to the quantity."""
    unit_cost: Decimal | None = None
    """``total_cost`` per unit; None when nothing was costed."""
    entries: list[CostBreakdownEntry]
    missing_cost_lines: list[str]  # template IDs with no layer rate or usable offer
    recipe_state: RecipeState
    """Which of the two zero-entry truths this answer is about."""
    recipe_id: UUID | None = None
    """The formula the answer costed — the door each sentence leads through."""
