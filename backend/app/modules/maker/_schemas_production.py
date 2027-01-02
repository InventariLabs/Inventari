"""Pydantic schemas for Production Order endpoints."""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Any, Literal
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    field_validator,
    model_validator,
)

from app.core.exceptions import ServiceRejectionError
from app.schemas.pagination import PaginatedResponse

from ._schemas_batches import (
    IngredientBatchPlan,
    IngredientLotChoice,
    ProductionStepRead,
    RunBatchRead,
)
from ._schemas_breakdown import CostBreakdownResponse
from ._schemas_ingredient_run import IngredientRunInput, IngredientRunRead
from ._schemas_recipes import ConsumptionRule, IngredientAvailabilityItem


class UsedIngredient(BaseModel):
    """What one ingredient really used, in its stock unit; ``0`` says none."""

    template_id: UUID
    qty: Decimal = Field(ge=0, max_digits=16, decimal_places=4)


def _each_used_once(used: list[UsedIngredient]) -> list[UsedIngredient]:
    if len({each.template_id for each in used}) != len(used):
        raise ServiceRejectionError('production_estimate_ingredient_twice')
    return used


class UsedAtClosing(BaseModel):
    """What closing a run says each ingredient really used.

    An ingredient left out takes what the run takes of it. The recipe's rule
    decides on a difference; ``confirm_difference`` is the person's yes to the
    differences a recipe that warns named.
    """

    used: list[UsedIngredient] = Field(default_factory=list, max_length=500)
    confirm_difference: bool = False

    _once = field_validator('used')(_each_used_once)


class ProductionOrderCreate(BaseModel):
    """Input for POST /production/orders: a DRAFT order to fulfil later.

    There is no input location: completion draws ingredients from several
    (``stock_consumption.consume_across_locations``).
    """

    output_template_id: UUID
    recipe_id: UUID | None = None
    #: How much the run should make. Left out by a run from ingredients, whose
    #: planned quantity is the estimate of what they give.
    planned_qty: Decimal | None = Field(None, gt=0, max_digits=12, decimal_places=3)
    #: What went into the run, and how to estimate its output from it.
    from_ingredients: IngredientRunInput | None = None
    output_location_id: UUID
    production_date: date | None = None
    notes: str | None = Field(None, max_length=500)
    #: The batch the output goes into; left out, one named after the run's day.
    output_lot_name: str | None = Field(None, max_length=100)
    # Confirms the order despite the shortage list that
    # create_on_shortage_strategy=WARN answered with.
    confirm_shortage: bool = False

    @field_validator('output_lot_name')
    @classmethod
    def _blank_is_no_batch(cls, value: str | None) -> str | None:
        """A batch name of spaces names no batch."""
        if value is None:
            return None
        return value.strip() or None

    @model_validator(mode='after')
    def _one_way_to_size_the_run(self) -> ProductionOrderCreate:
        if (self.planned_qty is None) == (self.from_ingredients is None):
            raise ServiceRejectionError('production_run_one_size')
        return self


class ProductionMadeCreate(ProductionOrderCreate, UsedAtClosing):
    """Input for POST /production/orders/made: a run that already happened.

    Left out, ``best_before`` is the run's day plus the product's shelf life,
    ``ingredient_lots`` follows the removal order, and ``used`` is what the run
    takes.
    """

    best_before: date | None = None
    ingredient_lots: list[IngredientLotChoice] = Field(
        default_factory=list, max_length=500
    )
    #: What came out of a run from ingredients; its estimate when left out.
    #: Refused on a run sized by ``planned_qty``, which says it already.
    actual_qty: Decimal | None = Field(None, gt=0, max_digits=12, decimal_places=3)

    @model_validator(mode='after')
    def _actual_only_beside_ingredients(self) -> ProductionMadeCreate:
        if self.actual_qty is not None and self.from_ingredients is None:
            raise ServiceRejectionError('production_actual_without_ingredients')
        return self


class ProductionPreviewRequest(ProductionOrderCreate):
    """Input for POST /production/orders/preview — the run as the form has it."""

    #: What came out of a run from ingredients being recorded as made: the
    #: answer's ``planned_qty`` and cost per unit are read against it, not
    #: against the estimate.
    actual_qty: Decimal | None = Field(None, gt=0, max_digits=12, decimal_places=3)
    #: What each ingredient really used, where it differs from what the run
    #: takes; the preview's list and cost follow it.
    used: list[UsedIngredient] = Field(default_factory=list, max_length=500)

    _once = field_validator('used')(_each_used_once)


class ProductionOrderLineRead(BaseModel):
    """Snapshot of one consumed ingredient at completion time."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    production_order_id: UUID
    child_template_id: UUID
    consumed_qty: Decimal
    unit: str
    source_location_id: UUID | None
    unit_cost_snapshot: Decimal | None
    cost_source: str | None
    #: The formula's standard quantity for the planned run and its estimated
    #: rate when the run closed. Null on runs closed before it was kept.
    estimated_qty: Decimal | None = None
    estimated_unit_cost_snapshot: Decimal | None = None
    # What the records lacked of ``consumed_qty`` on a run recorded after the
    # fact (null when it drew it all): the ingredient is due a count.
    shortfall_qty: Decimal | None = None
    # Display names (null when the row they name was deleted).
    child_template_name: str | None = None
    source_location_name: str | None = None
    #: What one unit of the line weighs, in grams, on a run in progress; null
    #: when nothing weighs it.
    grams_per_unit: Decimal | None = None


class ProcessingLossRead(BaseModel):
    """What a closed run lost by weight between going in and coming out.

    ``lost_g`` and ``percent`` are of the weight put in, negative when the
    output came out heavier. ``expected_percent`` is the loss the recipe
    expected when the run closed (null when its batch could not be weighed).
    ``expected`` is false only for a loss above it by more than the tolerance
    (``processing_loss.TOLERANCE_POINTS``).
    """

    weight_in_g: Decimal
    weight_out_g: Decimal
    lost_g: Decimal
    percent: Decimal
    expected_percent: Decimal | None = None
    expected: bool = True


class ProductionPortionRead(BaseModel):
    """One portion of a run's output, put on the shelf on its own day."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    qty: Decimal
    made_on: date
    lot_name: str | None = None
    item_id: UUID | None = None
    unit_cost: Decimal | None = None
    created_at: datetime


class ShortageStockReading(BaseModel):
    """A shortage's figures in the ingredient's stock unit."""

    model_config = ConfigDict(from_attributes=True)

    uom_symbol: str | None
    needed: Decimal
    available: Decimal
    shortage: Decimal


class ShortageItemRead(BaseModel):
    """One ingredient that blocks the run, as completion refuses with it.

    ``shortage`` is null when the line's unit cannot be converted to the
    stock's: the ingredient still blocks the run, but by an unknown quantity.
    """

    model_config = ConfigDict(from_attributes=True)

    child_template_id: UUID
    child_template_name: str | None
    needed: Decimal
    available: Decimal
    shortage: Decimal | None
    uom_symbol: str | None
    convertible: bool = True
    available_uom_symbol: str | None = None
    in_stock_unit: ShortageStockReading | None = None
    #: What stands in batches on hold, in the unit of ``available``.
    held: Decimal | None = None


class ProductionOrderRead(BaseModel):
    """Output for GET/POST /production/orders/{id}."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    organization_id: UUID
    output_template_id: UUID
    recipe_id: UUID | None = None
    # "PR/2026/0001"; null on legacy orders, shown by their short UUID.
    number: str | None = None
    planned_qty: Decimal
    actual_qty: Decimal | None = None
    overproduced: bool = False
    scrap_qty: Decimal | None = None
    output_location_id: UUID
    status: str
    total_cost: Decimal | None
    #: The cost the formula predicted when the run closed.
    estimated_total_cost: Decimal | None = None
    production_date: date | None
    notes: str | None
    output_lot_name: str | None = None
    #: The batch the output went into (completed runs), its state (``held`` or
    #: ``quarantined`` while on hold) and its best-before.
    output_lot_id: UUID | None = None
    output_lot_status: str | None = None
    best_before: date | None = None
    #: Every batch the output was filed under, the run's own first; a run
    #: filled in portions may have several. On the single-order read only.
    output_batches: list[RunBatchRead] = Field(default_factory=list)
    #: The product's batches on hold: names are reused, so a closing may name
    #: one of them. On the single-order read of a run not yet closed.
    held_batches: list[RunBatchRead] = Field(default_factory=list)
    #: The output product's shelf life in days, which a best-before is counted
    #: from. On the single-order read only.
    shelf_life_days: int | None = None
    created_by: UUID | None
    completed_by: UUID | None
    created_at: datetime
    completed_at: datetime | None
    # The output product's name.
    output_template_name: str | None = None
    output_uom_symbol: str | None = None
    """Unit of ``planned_qty`` / ``actual_qty`` — the output product's."""
    #: ``planned_qty`` is the estimate of a run started from its ingredients,
    #: not a target. Sent on the list too, which has no ``from_ingredients``.
    planned_is_estimate: bool = False

    cancel_reason: str | None = None
    #: What other modules keep on this record, one key per module.
    meta_data: dict[str, Any] = Field(default_factory=dict)
    produced_item_id: UUID | None = None
    produced_item_name: str | None = None
    # ``unit_cost_snapshot`` when the run closed with one, else total / actual.
    unit_cost: Decimal | None = None
    # Drafts only: how many ingredients the planned consumption cannot cover at
    # the order's own output location, counted as completion counts them
    # (unmeasurable ones included). Null past the draft and without a recipe.
    shortage_count: int | None = None
    # The rows behind the count, the same the 422 refusal carries. On every
    # single-order answer of a draft; the list carries the count alone.
    shortage_items: list[ShortageItemRead] | None = None
    # Drafts only: how far the shelf covers the run once the runs planned
    # before it (by planned day, then creation) have taken their share, and the
    # ingredients that fall short against what is left. ``shortage_count``
    # judges the shelf as it stands instead, so two runs that each fit alone
    # show no shortage there and are not both covered here. Null past the draft
    # and with nothing to measure.
    coverage: Literal['covered', 'partial', 'short'] | None = None
    coverage_items: list[ShortageItemRead] | None = None
    # The financial result at completion; null without a recipe or a reference
    # price.
    unit_cost_snapshot: Decimal | None = None
    reference_price_snapshot: Decimal | None = None
    result_per_unit: Decimal | None = None
    result_per_batch: Decimal | None = None
    lines: list[ProductionOrderLineRead] = Field(default_factory=list)
    #: How many of the ingredients the run drew carried no cost, so its total
    #: leaves them out. For the list, where ``lines`` is not sent.
    uncosted_ingredients: int = 0
    #: The names behind that count; empty also when the rows were deleted.
    uncosted_ingredient_names: list[str] = Field(default_factory=list)
    #: The day a run that is finished later was started, and what its
    #: ingredients cost: its work in progress until it closes. Null on a run
    #: completed in one step.
    started_on: date | None = None
    #: The day a closed run was planned for, when it was made on another.
    planned_for: date | None = None
    material_cost: Decimal | None = None
    #: What of the run's cost could not go on the shelf because its output left
    #: before the run closed; negative when the finish lowered the cost after
    #: output had left at more. Null unless the run was filled in portions.
    unshelved_cost: Decimal | None = None
    #: The process steps of a run that was started, with the day each was done.
    steps: list[ProductionStepRead] = Field(default_factory=list)
    #: What the closed run lost by weight; null before it closed and when
    #: something it took or made has no weight.
    processing_loss: ProcessingLossRead | None = None
    #: The ingredients a closed run took that nothing weighs, so its loss leaves
    #: them out. The read of one run fills it, a list of runs does not.
    unweighed_ingredients: list[str] = Field(default_factory=list)
    #: Marked as an especially good batch, one to make again the same way.
    good_batch: bool = False
    #: The output put on the shelf so far, portion by portion.
    portions: list[ProductionPortionRead] = Field(default_factory=list)
    #: What went into a run started from its ingredients, and what it yielded;
    #: null on a run planned by its output. On the single-order read only.
    from_ingredients: IngredientRunRead | None = None
    #: The recipe's rule for closing with another quantity of an ingredient
    #: than the run takes; null without a recipe.
    consumption_rule: ConsumptionRule | None = None
    #: On a run in progress: the loss its recipe expects, in percent (null when
    #: none), and what one unit of the output weighs in grams (null when
    #: nothing weighs it).
    expected_loss_pct: Decimal | None = None
    output_grams_per_unit: Decimal | None = None


class ProductionStockMoveRead(BaseModel):
    """One stock move of a production run, with its identifiers named."""

    id: UUID
    product_template_id: UUID
    product_template_name: str | None = None
    uom_symbol: str | None = None
    from_location_id: UUID | None = None
    to_location_id: UUID | None = None
    # Null when the location row is gone, or when the side has no shelf:
    # consumption goes from a shelf into the run, output arrives out of it.
    from_location_name: str | None = None
    to_location_name: str | None = None
    # The path an end had when the run touched it, set only where it is not the
    # path today because the shelf, or a place above it, physically moved since.
    # Null means today's path is the one it had.
    from_location_path: str | None = None
    to_location_path: str | None = None
    quantity: Decimal
    lot_id: UUID | None = None
    lot_code: str | None = None
    created_at: datetime | None = None


class ProductionOrderCancel(BaseModel):
    """Optional request body for POST /orders/{id}/cancel.

    ``reason`` is stored on the order and mirrored to the audit log.
    """

    reason: str | None = Field(None, max_length=500)


class ProductionOrderComplete(UsedAtClosing):
    """Optional request body for POST /orders/{id}/complete.

    ``actual_qty`` is the real output, ``planned_qty`` when omitted. Zero is
    refused, and more than planned is accepted only with the organization's
    ``allow_overproduction``. ``used`` is what ingredients really used where it
    differs from what the run takes; the chosen batches add up to it.
    ``allow_shortfall`` records a run that was already made: it takes what the
    records hold and the rest is the line's ``shortfall_qty``.
    """

    allow_shortfall: bool = False
    actual_qty: Decimal | None = Field(None, ge=0, max_digits=12, decimal_places=3)
    #: The day the goods were made; the organization's today when omitted,
    #: never the planned day.
    made_on: date | None = None
    #: The output batch's best-before; left out, the run's day plus the
    #: product's shelf life.
    best_before: date | None = None
    #: The batch the output goes into; left out, the one the run was planned
    #: with, else one named after the run's day.
    output_lot_name: str | None = Field(None, max_length=100)
    #: The batches the person chose for ingredients; an ingredient left out
    #: is taken in the product's removal order.
    ingredient_lots: list[IngredientLotChoice] = Field(
        default_factory=list, max_length=500
    )

    @field_validator('output_lot_name')
    @classmethod
    def _blank_is_no_batch(cls, value: str | None) -> str | None:
        """A batch name of spaces names no batch."""
        if value is None:
            return None
        return value.strip() or None


class ProductionStartedCreate(ProductionOrderCreate, UsedAtClosing):
    """Input for POST /production/orders/started: a run begun as it is opened.

    ``production_date`` is the day the ingredients were taken, the
    organization's today when omitted; it is not kept as a planned day.
    ``ingredient_lots`` follows the removal order and ``used`` is what the run
    takes, where left out.
    """

    ingredient_lots: list[IngredientLotChoice] = Field(
        default_factory=list, max_length=500
    )


class ProductionOrderStart(UsedAtClosing):
    """Optional request body for POST /orders/{id}/start.

    ``started_on`` is the day the ingredients were taken; the organization's
    today when omitted. ``allow_shortfall`` starts the run with less of an
    ingredient than it takes: what the records hold is consumed and the rest is
    the line's ``shortfall_qty``.
    """

    started_on: date | None = None
    allow_shortfall: bool = False
    #: The batches the person chose for ingredients; an ingredient left out
    #: is taken in the product's removal order.
    ingredient_lots: list[IngredientLotChoice] = Field(
        default_factory=list, max_length=500
    )


class ProductionOrderFinish(UsedAtClosing):
    """Optional request body for POST /orders/{id}/finish.

    ``actual_qty`` is what the whole run made, portions already on the shelf
    included; the rest goes on the shelf now. Left out, it is what the portions
    add up to, or the plan for a run with none. ``finished_on`` is the day it
    closed and ``output_lot_name`` the batch of the closing quantity. ``used``
    is what ingredients really used where it differs from what the start took:
    the extra is taken now, the rest goes back.
    """

    actual_qty: Decimal | None = Field(None, ge=0, max_digits=12, decimal_places=3)
    finished_on: date | None = None
    output_lot_name: str | None = Field(None, max_length=100)
    #: The best-before of the closing quantity; left out, the finish day
    #: plus the product's shelf life.
    best_before: date | None = None

    @field_validator('output_lot_name')
    @classmethod
    def _blank_is_no_batch(cls, value: str | None) -> str | None:
        """A batch name of spaces names no batch."""
        if value is None:
            return None
        return value.strip() or None


class ProductionPortionCreate(BaseModel):
    """Request body for POST /orders/{id}/portions: output before the run closes."""

    qty: Decimal = Field(gt=0, max_digits=12, decimal_places=3)
    made_on: date | None = None
    output_lot_name: str | None = Field(None, max_length=100)
    #: The best-before of this portion's batch; left out, the day it is made
    #: plus the product's shelf life.
    best_before: date | None = None

    @field_validator('output_lot_name')
    @classmethod
    def _blank_is_no_batch(cls, value: str | None) -> str | None:
        """A batch name of spaces names no batch."""
        if value is None:
            return None
        return value.strip() or None


class ProductionStepTick(BaseModel):
    """Request body for PUT /orders/{id}/steps/{index}: a step done on a day.

    ``done_on`` null clears the tick, and with it the time and the weight.
    ``done_time`` is the time of that day on the organization's clock and
    ``weight_g`` what the run weighed then, in grams. Either one left out keeps
    what the step holds; sent as null, it is cleared.
    """

    done_on: date | None = None
    done_time: str | None = Field(None, pattern=r'^([01][0-9]|2[0-3]):[0-5][0-9]$')
    weight_g: Decimal | None = Field(None, gt=0, max_digits=12, decimal_places=3)


class ProductionOrderUpdate(BaseModel):
    """Request body for PATCH /orders/{id}, all fields optional.

    ``planned_qty``, ``from_ingredients`` and ``production_date`` change on a
    DRAFT only, ``notes`` at any stage. ``from_ingredients`` sizes the run again
    from what is now put in, and takes the place of ``planned_qty``. The status,
    the product and the output location cannot change.
    """

    planned_qty: Decimal | None = Field(None, gt=0, max_digits=12, decimal_places=3)
    from_ingredients: IngredientRunInput | None = None
    production_date: date | None = None
    notes: str | None = Field(None, max_length=500)
    #: Mark a closed run as an especially good batch, or take the mark back.
    good_batch: bool | None = None

    @model_validator(mode='after')
    def _not_two_sizes(self) -> ProductionOrderUpdate:
        if self.planned_qty is not None and self.from_ingredients is not None:
            raise ServiceRejectionError('production_run_one_size')
        return self


class ProductionOrderListResponse(PaginatedResponse[ProductionOrderRead]):
    """Paginated envelope for GET /production/orders."""


class MonthlyResultItem(BaseModel):
    """One month of the aggregated financial result (dashboard widget)."""

    month: str
    result: Decimal
    orders: int
    #: How many of those runs closed with more than they planned.
    overproduced_orders: int = 0
    #: Runs priced for sale that ``result`` leaves out, because an ingredient
    #: they took had no cost.
    unpriced_orders: int = 0
    #: The names of the ingredients that lacked a cost in those runs.
    unpriced_ingredients: list[str] = Field(default_factory=list)


class ProductionPreviewResponse(CostBreakdownResponse):
    """Output for POST /production/orders/preview: what a run would take and cost.

    The cost breakdown, plus each ingredient's need against what the records
    hold where the run would draw (``ingredients``, judged as completion
    judges), and the result against the recipe's reference price.
    """

    ingredients: list[IngredientAvailabilityItem] = Field(default_factory=list)
    has_shortage: bool = False
    batch_yield_qty: Decimal | None = None
    reference_price: Decimal | None = None
    result_per_unit: Decimal | None = None
    #: The output product's shelf life in days.
    shelf_life_days: int | None = None
    #: The batch plan of a run from ingredients, which has no draft to ask
    #: ``/ingredient-batches`` about; null otherwise.
    ingredient_batches: list[IngredientBatchPlan] | None = None
    #: The recipe's rule for recording another quantity of an ingredient than
    #: the run takes.
    consumption_rule: ConsumptionRule | None = None


class ShortageShoppingListResponse(BaseModel):
    """Output for POST /production/orders/shortages/shopping-list."""

    shopping_list_id: UUID | None = None
    """None when nothing was short — no list is touched then."""

    list_name: str | None = None
    added_count: int = 0
    """Lines written new."""

    raised_count: int = 0
    """Lines already on the list that the run needs more of, topped up."""
