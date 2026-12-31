"""Pydantic schemas of a production run started from its ingredients."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from app.core.exceptions import ServiceRejectionError

#: How a run's output is estimated: the weight put in times the recipe's yield
#: by weight, or the scarcest ingredient, measured in batches of the recipe.
EstimateMethod = Literal['WEIGHT', 'LIMITING']

#: Why it cannot be estimated: nothing to weigh (weight method only), a unit that cannot be converted to the recipe's, a quantity finer
#: than the product's stock unit takes, or nothing put in.
EstimateProblem = Literal['weight', 'unit', 'fraction', 'nothing']


class IngredientInput(BaseModel):
    """How much of one ingredient of the recipe went in; 0 says none did.

    On a line that stands for a class ("Meat class I"), ``template_id`` is the
    product that went in and ``fills`` the line's own product, which names the
    line. One product may fill several lines, stated once for each.
    """

    template_id: UUID
    qty: Decimal = Field(ge=0, max_digits=12, decimal_places=4)
    #: The unit ``qty`` is written in; the recipe line's when left out.
    uom_id: UUID | None = None
    fills: UUID | None = None

    @property
    def line_product(self) -> UUID:
        """The recipe line's own product, which names the line."""
        return self.fills or self.template_id


def _each_line_once(inputs: list[IngredientInput]) -> list[IngredientInput]:
    if len({each.line_product for each in inputs}) != len(inputs):
        raise ServiceRejectionError('production_estimate_ingredient_twice')
    return inputs


class IngredientRunInput(BaseModel):
    """What went into a run: every line of the recipe, once each."""

    method: EstimateMethod
    ingredients: list[IngredientInput] = Field(min_length=1, max_length=500)

    _once = field_validator('ingredients')(_each_line_once)


class EstimateRequest(BaseModel):
    """Input for POST /production/orders/estimate.

    Without ``ingredients`` the answer is for one batch of the recipe; without
    ``method`` it uses the recipe's own, or the limiting ingredient where that is
    the weight and an ingredient has none to count by.
    """

    output_template_id: UUID
    recipe_id: UUID | None = None
    method: EstimateMethod | None = None
    ingredients: list[IngredientInput] | None = Field(None, max_length=500)

    @field_validator('ingredients')
    @classmethod
    def _once(cls, value: list[IngredientInput] | None) -> list[IngredientInput] | None:
        return None if value is None else _each_line_once(value)


class UnitOption(BaseModel):
    """A unit an ingredient's quantity may be written in.

    One of this unit is ``factor`` of the line's own unit.
    """

    id: UUID
    symbol: str
    factor: Decimal | None = None


class EstimateIngredientRead(BaseModel):
    """One ingredient of the recipe: what one batch takes of it.

    ``batch_qty`` includes the line's yield loss and is rounded up to the unit's
    step.
    """

    template_id: UUID
    name: str
    batch_qty: Decimal
    uom_id: UUID | None = None
    uom_symbol: str | None = None
    #: The units that convert to the recipe's: its category, plus weights when
    #: the product says what one unit weighs.
    unit_options: list[UnitOption] = Field(default_factory=list)
    #: What one of the line's unit weighs, in grams; null when unknown.
    grams_per_unit: Decimal | None = None
    #: The finest quantity the run can take, in the line's unit: that unit's
    #: own step, or the stock unit's when it is coarser.
    qty_step: Decimal | None = None
    #: The class the line stands for, which any product may fill.
    group_name: str | None = None


class ClassShare(BaseModel):
    """One class's share of the classes' weight, in percent, in the recipe and
    in what went in, and the product that filled it."""

    group_name: str
    product_name: str
    recipe_percent: Decimal
    percent: Decimal | None = None


class EstimateRead(BaseModel):
    """The estimated output of a run and how it was reached.

    ``planned_qty`` (on the output unit's step) and ``batches`` are null when
    ``problem`` says why no estimate can be given; ``unweighed``,
    ``mismatched`` and ``fractional`` name the ingredients behind it.
    On the weight method ``unweighed`` also names, beside an estimate, the
    ingredients nothing weighs, which the two weights leave out.
    ``weight_in_g`` and ``batch_weight_g`` are set on the weight method,
    ``limiting_*`` on the other. ``skipped`` names the ingredients put in as
    0, which the limiting method ignores.
    """

    recipe_id: UUID
    method: EstimateMethod
    batch_yield_qty: Decimal
    output_uom_symbol: str | None = None
    ingredients: list[EstimateIngredientRead] = Field(default_factory=list)
    planned_qty: Decimal | None = None
    batches: Decimal | None = None
    weight_in_g: Decimal | None = None
    batch_weight_g: Decimal | None = None
    #: What the stated ingredients weigh, in the output's own unit: the most
    #: the run can give. Null when the output or a line put in cannot be
    #: weighed; a recipe counted in pieces gives no such bound.
    put_in_qty: Decimal | None = None
    limiting_template_id: UUID | None = None
    limiting_name: str | None = None
    skipped: list[str] = Field(default_factory=list)
    problem: EstimateProblem | None = None
    unweighed: list[str] = Field(default_factory=list)
    mismatched: list[str] = Field(default_factory=list)
    fractional: list[str] = Field(default_factory=list)
    #: Each class's share in the recipe and in what is put in: a hint, never a
    #: refusal. Empty when the recipe has no classes or cannot weigh one of them.
    class_split: list[ClassShare] = Field(default_factory=list)


class RunIngredientRead(BaseModel):
    """What went into a run, one ingredient, as the person wrote it.

    On a line that stands for a class, ``group_name`` names the class and
    ``fills`` the line's own product when another product filled it.
    ``put_in_qty`` is the line's weight in the run's output unit; null when
    it cannot be weighed.
    """

    template_id: UUID
    name: str | None = None
    qty: Decimal
    uom_id: UUID | None = None
    uom_symbol: str | None = None
    fills: UUID | None = None
    group_name: str | None = None
    put_in_qty: Decimal | None = None


class IngredientRunRead(BaseModel):
    """The ingredient side of a run started from what went in.

    ``recipe_yield_qty`` is what one batch of the recipe gave when the run was
    estimated. Once the run is closed, ``batch_yield_qty`` is what a batch's
    worth of these ingredients gave, and ``loss_percent`` and ``loss_cost`` are
    what fell short of ``batches`` times ``recipe_yield_qty``, in percent and in
    money. That product is not rounded to the output's step, as the order's
    ``planned_qty`` is. Both are negative when more came out; ``loss_cost`` is
    null when the run carries no cost.
    """

    method: EstimateMethod
    batches: Decimal
    ingredients: list[RunIngredientRead] = Field(default_factory=list)
    #: What went in, in the output's own unit: the most the run can give. Null
    #: when the output or a line put in cannot be weighed; a run of counted
    #: pieces has no such bound.
    put_in_qty: Decimal | None = None
    recipe_yield_qty: Decimal
    batch_yield_qty: Decimal | None = None
    loss_percent: Decimal | None = None
    loss_cost: Decimal | None = None
    #: The recipe's classes as this run filled them.
    class_split: list[ClassShare] = Field(default_factory=list)


class RecipeYieldRun(BaseModel):
    """One closed run of a recipe: what went in, what came out, the yield."""

    order_id: UUID
    number: str | None = None
    day: date | None = None
    ingredients: list[RunIngredientRead] = Field(default_factory=list)
    batches: Decimal
    actual_qty: Decimal
    #: What a batch's worth of the ingredients gave.
    yield_qty: Decimal


class RecipeYields(BaseModel):
    """The yields of a recipe's recent runs from ingredients, with their average.

    ``average_yield_qty`` is the mean of the listed runs' yields, to the
    precision of the recipe's own yield; null when no run is listed.
    """

    recipe_id: UUID
    batch_yield_qty: Decimal
    output_uom_symbol: str | None = None
    average_yield_qty: Decimal | None = None
    runs: list[RecipeYieldRun] = Field(default_factory=list)
