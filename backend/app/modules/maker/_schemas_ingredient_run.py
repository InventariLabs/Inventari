"""Pydantic schemas of a production run started from its ingredients."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from app.core.exceptions import ServiceRejectionError

#: How a run's output is estimated from what went in: by the weight put in
#: times the recipe's yield by weight, or by the ingredient there is the least
#: of, measured in batches of the recipe.
EstimateMethod = Literal['WEIGHT', 'LIMITING']

#: Why a run's output cannot be estimated: an ingredient with no weight (the
#: weight method only), a unit that cannot be converted to the recipe's, a
#: quantity finer than the product's stock unit takes, or nothing put in.
EstimateProblem = Literal['weight', 'unit', 'fraction', 'nothing']


class IngredientInput(BaseModel):
    """How much of one ingredient of the recipe went in; 0 says none did."""

    template_id: UUID
    qty: Decimal = Field(ge=0, max_digits=12, decimal_places=4)
    #: The unit ``qty`` is written in; the recipe line's when left out.
    uom_id: UUID | None = None


def _each_once(inputs: list[IngredientInput]) -> list[IngredientInput]:
    if len({each.template_id for each in inputs}) != len(inputs):
        raise ServiceRejectionError('production_estimate_ingredient_twice')
    return inputs


class IngredientRunInput(BaseModel):
    """What went into a run: every ingredient of the recipe, once each."""

    method: EstimateMethod
    ingredients: list[IngredientInput] = Field(min_length=1, max_length=500)

    _once = field_validator('ingredients')(_each_once)


class EstimateRequest(BaseModel):
    """Input for POST /production/orders/estimate.

    Without ``ingredients`` the answer is for one batch of the recipe, which
    is where the form starts; without ``method`` it is the recipe's own.
    """

    output_template_id: UUID
    recipe_id: UUID | None = None
    method: EstimateMethod | None = None
    ingredients: list[IngredientInput] | None = Field(None, max_length=500)

    @field_validator('ingredients')
    @classmethod
    def _once(cls, value: list[IngredientInput] | None) -> list[IngredientInput] | None:
        return None if value is None else _each_once(value)


class UnitOption(BaseModel):
    """A unit an ingredient's quantity may be written in."""

    id: UUID
    symbol: str


class EstimateIngredientRead(BaseModel):
    """One ingredient of the recipe: what one batch takes of it.

    ``batch_qty`` includes the line's yield loss and sits on the unit's step:
    it is what the form starts from.
    """

    template_id: UUID
    name: str
    batch_qty: Decimal
    uom_id: UUID | None = None
    uom_symbol: str | None = None
    #: The units that convert to the recipe's: its category, and weights where
    #: the product says what one unit weighs.
    unit_options: list[UnitOption] = Field(default_factory=list)


class EstimateRead(BaseModel):
    """The estimated output of a run and how it was reached.

    ``planned_qty`` (on the output unit's step) and ``batches`` are null when
    ``problem`` says why no estimate can be given; ``unweighed``,
    ``mismatched`` and ``fractional`` name the ingredients behind it. ``weight_in_g`` and ``batch_weight_g`` are set on
    the weight method, ``limiting_*`` on the other. ``skipped`` names the
    ingredients put in as 0, which the limiting method leaves out of count.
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
    limiting_template_id: UUID | None = None
    limiting_name: str | None = None
    skipped: list[str] = Field(default_factory=list)
    problem: EstimateProblem | None = None
    unweighed: list[str] = Field(default_factory=list)
    mismatched: list[str] = Field(default_factory=list)
    fractional: list[str] = Field(default_factory=list)


class RunIngredientRead(BaseModel):
    """What went into a run, one ingredient, as the person wrote it."""

    template_id: UUID
    name: str | None = None
    qty: Decimal
    uom_id: UUID | None = None
    uom_symbol: str | None = None


class IngredientRunRead(BaseModel):
    """The ingredient side of a run started from what went in.

    ``recipe_yield_qty`` is what one batch of the recipe gave on the day the
    run was estimated. Once the run is closed ``batch_yield_qty`` is what a
    batch's worth of these ingredients actually gave, and ``loss_percent`` and
    ``loss_cost`` what fell short of ``batches`` times ``recipe_yield_qty``, in
    percent and in money. That figure is not rounded to the output's step as the
    order's ``planned_qty`` is. Both are negative when more came out;
    ``loss_cost`` is null when the run carries no cost.
    """

    method: EstimateMethod
    batches: Decimal
    ingredients: list[RunIngredientRead] = Field(default_factory=list)
    recipe_yield_qty: Decimal
    batch_yield_qty: Decimal | None = None
    loss_percent: Decimal | None = None
    loss_cost: Decimal | None = None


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
    precision the recipe's own yield keeps; null when no run is listed.
    """

    recipe_id: UUID
    batch_yield_qty: Decimal
    output_uom_symbol: str | None = None
    average_yield_qty: Decimal | None = None
    runs: list[RecipeYieldRun] = Field(default_factory=list)
