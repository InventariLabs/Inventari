"""Contracts of the production module's door for other modules.

What a trade module (cured meats, preserves, soap) hands production — the rules
of its labels, the recipes and batches it creates — and nothing about how
production stores them.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field


class LabelStatementDTO(BaseModel):
    """One sentence a label carries, in the languages the module wrote it in.

    ``en`` is the fallback for a language the module did not write.
    """

    en: str = Field(min_length=1, max_length=300)
    pl: str | None = Field(None, max_length=300)
    de: str | None = Field(None, max_length=300)
    fr: str | None = Field(None, max_length=300)
    es: str | None = Field(None, max_length=300)
    pt: str | None = Field(None, max_length=300)


class LabelRulesDTO(BaseModel):
    """What a trade module says about the label of the products it makes.

    A provider registered through ``maker_api.register_label_rules`` answers
    this for a made product, and production composes the product's label
    with it: ``order`` is how the ingredient list is ordered (``weight``,
    heaviest first, is the food regulation's own and the default; ``recipe``
    keeps the order the recipe lists them in; ``name`` sorts them by name),
    ``exclude_template_ids`` are recipe lines that are no ingredient of the
    label (the lye and the packaging of a soap), and ``statements`` are
    sentences added after the list ("Prepared with 55 g of fruit per 100 g").
    A rule that says nothing leaves the label as production composes it.
    """

    order: Literal['weight', 'recipe', 'name'] | None = None
    exclude_template_ids: list[UUID] = Field(default_factory=list)
    statements: list[LabelStatementDTO] = Field(default_factory=list)


class RecipeLineInputDTO(BaseModel):
    """One ingredient of a recipe a module creates (``maker_api.create_recipe_async``).

    Checked as the recipe screen checks a line: the product must exist and be
    convertible to the unit, and a product is listed once. ``meta_data`` is
    the module's own fields for the line, ``{'<module>': {...}}``.
    """

    child_template_id: UUID
    qty_per_batch: Decimal = Field(gt=0, max_digits=12, decimal_places=4)
    unit: str = Field(min_length=1, max_length=8)
    uom_id: UUID | None = None
    yield_loss_pct: Decimal = Field(
        Decimal('0'), ge=0, le=100, max_digits=5, decimal_places=2
    )
    make_fresh: bool = False
    group_name: str | None = Field(None, max_length=60)
    notes: str | None = Field(None, max_length=500)
    meta_data: dict[str, dict[str, Any]] = Field(default_factory=dict)


class RecipeInputDTO(BaseModel):
    """A recipe a module creates, with its ingredients, in one transaction."""

    output_template_id: UUID
    name: str = Field(min_length=1, max_length=200)
    lines: list[RecipeLineInputDTO] = Field(default_factory=list, max_length=200)
    #: What one batch makes; left out, the batch makes what goes in.
    batch_yield_qty: Decimal | None = Field(None, gt=0, max_digits=12, decimal_places=4)
    batch_yield_uom_id: UUID | None = None
    expected_loss_pct: Decimal | None = Field(
        None, ge=0, lt=100, max_digits=5, decimal_places=2
    )
    is_default: bool = False
    meta_data: dict[str, dict[str, Any]] = Field(default_factory=dict)


class BatchBaseDTO(BaseModel):
    """The one ingredient a batch is sized from, and how much of it there is."""

    template_id: UUID
    qty: Decimal = Field(gt=0, max_digits=12, decimal_places=4)
    #: The unit ``qty`` is in; the recipe line's own when left out.
    uom_id: UUID | None = None


class BatchInputDTO(BaseModel):
    """A batch (a draft production run) a module creates.

    Size it one way: ``planned_qty`` of the product, or ``base`` — the recipe
    is scaled so that ingredient is as much as stated and every other line
    follows. ``meta_data`` is the module's own fields for the batch.
    """

    output_template_id: UUID
    recipe_id: UUID | None = None
    output_location_id: UUID
    planned_qty: Decimal | None = Field(None, gt=0, max_digits=12, decimal_places=3)
    base: BatchBaseDTO | None = None
    production_date: date | None = None
    notes: str | None = Field(None, max_length=500)
    output_lot_name: str | None = Field(None, max_length=100)
    #: Answers a shortage warning the way the screen's "go on" does.
    confirm_shortage: bool = False
    meta_data: dict[str, dict[str, Any]] = Field(default_factory=dict)


__all__ = [
    'BatchBaseDTO',
    'BatchInputDTO',
    'LabelRulesDTO',
    'LabelStatementDTO',
    'RecipeInputDTO',
    'RecipeLineInputDTO',
]


class DemandDTO(BaseModel):
    """Goods somebody will ask for on a day, before any order says so.

    What a module tells production planning to expect (a standing order's coming days).
    ``quantity`` is in the unit the product's stock is kept in.
    """

    product_template_id: UUID
    day: date
    quantity: Decimal
    #: Who asks, or why: shown beside the figure.
    note: str | None = None
