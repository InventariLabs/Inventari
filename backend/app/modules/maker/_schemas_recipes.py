"""Pydantic schemas for Recipe CRUD, catalog and module settings endpoints."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

from app.core.module_sdk import (
    PRICE_MAX_DIGITS,
    PRICE_SCALE,
    ServiceRejectionError,
)
from app.schemas.pagination import PaginatedResponse

from ._schemas_bom import BoMLineRead

ReferenceDirection = Literal['SAVINGS', 'MARGIN']
AvailabilityCheckScope = Literal['GLOBAL', 'PER_LOCATION']
CreateOnShortageStrategy = Literal['ALLOW', 'WARN', 'BLOCK']
#: What closing a run with another quantity of an ingredient than the formula's
#: does: ``ALLOW`` takes it, ``WARN`` takes it when confirmed, ``BLOCK``
#: refuses it.
ConsumptionRule = Literal['ALLOW', 'WARN', 'BLOCK']
#: The fixed costs of a batch. Closed, so the recipe screen can name each kind.
CostLineKind = Literal['LABOR', 'PACKAGING', 'OVERHEAD', 'OTHER']


class ProcessStep(BaseModel):
    """One step of a formula's process, with optional durations in minutes.

    ``minutes`` is the work it takes, ``wait_minutes`` the waiting after it
    (curing, proofing). Labour is costed from ``minutes`` alone; an untimed
    step costs none.
    """

    text: str = Field(min_length=1, max_length=2000)
    minutes: Decimal | None = Field(None, ge=0, max_digits=8, decimal_places=2)
    wait_minutes: Decimal | None = Field(None, ge=0, max_digits=9, decimal_places=2)

    @field_validator('text', mode='before')
    @classmethod
    def _strip_text(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


# ---------------------------------------------------------------------------
# Recipe CRUD
# ---------------------------------------------------------------------------


class RecipeCreate(BaseModel):
    """Input for POST /recipes — create a new recipe."""

    output_template_id: UUID
    name: str = Field(min_length=1, max_length=200)
    #: What one batch makes. Left out, a recipe that can be weighed makes what
    #: goes in, less the loss it states, and follows its ingredients; one that
    #: cannot be weighed makes 1 unit.
    batch_yield_qty: Decimal | None = Field(None, gt=0, max_digits=12, decimal_places=4)
    batch_yield_uom_id: UUID | None = None
    #: A step may be a bare sentence, stored as a step with no durations.
    process_steps: list[ProcessStep | str] | None = None
    #: The sale price of one output unit. Four places, like the unit cost: a
    #: product sold by the gram may cost 0.001.
    reference_price: Decimal | None = Field(None, ge=0, max_digits=12, decimal_places=4)
    is_default: bool = False
    source_recipe_id: UUID | None = None
    consumption_rule: ConsumptionRule = 'WARN'
    #: The expected processing loss, in percent of what goes in; the yield
    #: follows from it when the ingredients are written.
    expected_loss_pct: Decimal | None = Field(
        None, ge=0, lt=100, max_digits=5, decimal_places=2
    )
    #: The ingredients, written in one transaction with the recipe: a refused
    #: line leaves no recipe behind.
    lines: list[BoMLineCreateForRecipe] = Field(default_factory=list, max_length=200)

    @field_validator('lines')
    @classmethod
    def _one_line_per_ingredient(
        cls, lines: list[BoMLineCreateForRecipe]
    ) -> list[BoMLineCreateForRecipe]:
        ingredients = [line.child_template_id for line in lines]
        if len(set(ingredients)) != len(ingredients):
            raise ServiceRejectionError('production_estimate_ingredient_twice')
        return lines


class RecipeUpdate(BaseModel):
    """Input for PATCH /recipes/{id} — all fields optional."""

    name: str | None = Field(None, min_length=1, max_length=200)
    batch_yield_qty: Decimal | None = Field(None, gt=0, max_digits=12, decimal_places=4)
    batch_yield_uom_id: UUID | None = None
    #: A step may be a bare sentence, stored as a step with no durations.
    process_steps: list[ProcessStep | str] | None = None
    reference_price: Decimal | None = Field(None, ge=0, max_digits=12, decimal_places=4)
    is_default: bool | None = None
    consumption_rule: ConsumptionRule | None = None
    #: The expected processing loss, in percent of what goes in; the yield
    #: follows from it. ``null`` takes it back: a yield somebody gave stays,
    #: one nobody gave becomes what goes in. Left out, nothing changes.
    expected_loss_pct: Decimal | None = Field(
        None, ge=0, lt=100, max_digits=5, decimal_places=2
    )


class BridgeNewProduct(BaseModel):
    """A product the bridge creates together with its recipe."""

    name: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)
    ]
    uom_id: UUID


class BridgeRun(BaseModel):
    """The draft run to plan in the same transaction as the snapshot."""

    planned_qty: Decimal = Field(gt=0, max_digits=12, decimal_places=3)
    output_location_id: UUID
    confirm_shortage: bool = False


class RecipeFromCulinaryCreate(BaseModel):
    """Input for POST /recipes/from-recipe: maker snapshot of a culinary recipe.

    The new recipe's BOM lines come from the culinary recipe's template-linked
    ingredients. Later edits of the culinary recipe never reach it.
    ``source_recipe_id`` has no foreign key: the recipes module may be disabled.
    """

    source_recipe_id: UUID
    #: The product the recipe makes: one of these two.
    output_template_id: UUID | None = None
    new_output: BridgeNewProduct | None = None
    #: With missing ingredients, planned only under ``confirm_missing``.
    run: BridgeRun | None = None
    #: Applied to the recipe's missing ingredients before the run is planned.
    missing_answers: list[MissingIngredientAnswer] = Field(
        default_factory=list, max_length=200
    )
    #: The missing ingredients were read, and the run may go without those left.
    confirm_missing: bool = False
    # Both default to the culinary recipe's name and ``servings``.
    name: str | None = Field(None, min_length=1, max_length=200)
    batch_yield_qty: Decimal | None = Field(None, gt=0, max_digits=12, decimal_places=4)
    batch_yield_uom_id: UUID | None = None

    @model_validator(mode='after')
    def _the_output_is_named_once(self) -> RecipeFromCulinaryCreate:
        if (self.output_template_id is None) == (self.new_output is None):
            raise ServiceRejectionError('invalid_input')
        return self


class RecipeCostLineCreate(BaseModel):
    """Input for POST /recipes/{id}/cost-lines."""

    kind: CostLineKind
    label: str = Field(min_length=1, max_length=120)
    #: Never negative: a cost that subtracts would lower the cost of every run.
    amount: Decimal = Field(ge=0, max_digits=12, decimal_places=2)
    sort_order: int = 0


class RecipeCostLineUpdate(BaseModel):
    """Input for PATCH /recipes/{id}/cost-lines/{line_id}."""

    kind: CostLineKind | None = None
    label: str | None = Field(None, min_length=1, max_length=120)
    amount: Decimal | None = Field(None, ge=0, max_digits=12, decimal_places=2)
    sort_order: int | None = None


class RecipeCostLineRead(BaseModel):
    """Output schema for a fixed cost line."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    recipe_id: UUID
    kind: str
    label: str
    amount: Decimal
    sort_order: int


class IngredientPriceUpdate(BaseModel):
    """Input for PUT /recipes/ingredient-prices/{template_id}.

    The price is per stock unit in the organization's money. ``null`` clears it.
    """

    unit_price: Decimal | None = Field(
        None, ge=0, max_digits=PRICE_MAX_DIGITS, decimal_places=PRICE_SCALE
    )


class IngredientPriceRead(BaseModel):
    """Output for PUT /recipes/ingredient-prices/{template_id}."""

    product_template_id: UUID
    unit_price: Decimal | None


class _NewLine(BaseModel):
    """What a new ingredient line says besides its product."""

    qty_per_batch: Decimal = Field(gt=0, max_digits=12, decimal_places=4)
    unit: str = Field(min_length=1, max_length=8)
    uom_id: UUID | None = None
    yield_loss_pct: Decimal = Field(
        Decimal('0'), ge=0, le=100, max_digits=5, decimal_places=2
    )
    #: An ingredient with a recipe of its own is made fresh on every run and
    #: never taken from its stock. The default takes stock first.
    make_fresh: bool = False
    #: The class the line stands for ("Meat class I"), which a run started
    #: from its ingredients may fill with any product; blank for none.
    group_name: str | None = Field(None, max_length=60)
    notes: str | None = Field(None, max_length=500)


class BoMLineCreateForRecipe(_NewLine):
    """Input for POST /recipes/{id}/bom-lines: add an ingredient.

    The parent comes from the recipe in the path, so there is no
    ``parent_template_id``: a product with several formulas cannot land a line
    in the wrong one.
    """

    child_template_id: UUID


class BridgeLine(_NewLine):
    """The line a missing ingredient becomes, of a product or of a new one."""

    child_template_id: UUID | None = None
    new_product: BridgeNewProduct | None = None

    @model_validator(mode='after')
    def _the_product_is_named_once(self) -> BridgeLine:
        if (self.child_template_id is None) == (self.new_product is None):
            raise ServiceRejectionError('invalid_input')
        return self


class MissingIngredientAnswer(BaseModel):
    """One missing ingredient, linked to a product or done without."""

    missing_id: UUID
    #: Null: the recipe does without the ingredient.
    line: BridgeLine | None = None


class BoMLineUpdate(BaseModel):
    """Input for PATCH /recipes/{id}/bom-lines/{line_id} — in-place edit."""

    qty_per_batch: Decimal | None = Field(None, gt=0, max_digits=12, decimal_places=4)
    uom_id: UUID | None = None
    yield_loss_pct: Decimal | None = Field(
        None, ge=0, le=100, max_digits=5, decimal_places=2
    )
    make_fresh: bool | None = None
    #: An empty text takes the line out of its class.
    group_name: str | None = Field(None, max_length=60)
    notes: str | None = Field(None, max_length=500)


class MissingIngredient(BaseModel):
    """An ingredient the recipe names but has no line for: it names no product."""

    id: UUID
    name: str
    quantity: Decimal
    uom_id: UUID | None = None
    #: The symbol of the unit the amount is in; null where none was given.
    unit: str | None = None


class RecipeRead(BaseModel):
    """Output for GET /recipes/{id} — full recipe detail."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    organization_id: UUID
    output_template_id: UUID
    name: str
    batch_yield_qty: Decimal
    batch_yield_uom_id: UUID | None
    process_steps: list[ProcessStep] | None
    reference_price: Decimal | None
    consumption_rule: ConsumptionRule = 'WARN'
    #: What other modules keep on this record, one key per module.
    meta_data: dict[str, Any] = Field(default_factory=dict)

    @field_validator('process_steps', mode='before')
    @classmethod
    def _step_rows_written_before_time(cls, value: object) -> object:
        """Read a row whose steps are bare sentences.

        An older process still writing steps during a deploy can store one, and
        a formula must open anyway.
        """
        if not isinstance(value, list):
            return value
        steps: list[object] = []
        for step in value:
            if isinstance(step, str):
                text = step.strip()
                if text:
                    steps.append({'text': text, 'minutes': None, 'wait_minutes': None})
            else:
                steps.append(step)
        return steps

    is_default: bool
    source_recipe_id: UUID | None
    source_snapshot_at: datetime | None
    created_at: datetime
    updated_at: datetime
    output_template_name: str | None = None
    batch_yield_uom_symbol: str | None = None
    """Unit of ``batch_yield_qty`` — the recipe's own, or the output
    product's when the recipe does not override it. Without it the yield is
    a bare number next to ingredients that all carry a measure."""

    #: The processing loss the recipe states (the yield follows from it); null
    #: when it states its yield instead.
    expected_loss_pct: Decimal | None = None
    #: What one batch weighs going in, in grams, and the loss its yield
    #: implies, in percent; null where something cannot be weighed. Detail
    #: reads only.
    batch_weight_g: Decimal | None = None
    implied_loss_pct: Decimal | None = None
    #: The ingredients nothing weighs, which ``batch_weight_g`` leaves out.
    #: Detail reads only.
    loss_leaves_out: list[str] = Field(default_factory=list)

    #: Ingredients with no line, so no stock, cost or label facts.
    missing_ingredients: list[MissingIngredient] = Field(default_factory=list)

    cost_lines: list[RecipeCostLineRead] = Field(default_factory=list)
    #: The batch's labour: the timed steps at the organization's hourly rate.
    #: Computed on every read, never stored, so it cannot go stale.
    labour_cost: Decimal | None = None
    # Ingredient lines (BOM), on detail reads only.
    lines: list[BoMLineRead] = Field(default_factory=list)
    # Estimate for one unit of output at average cost (null without a BOM).
    estimated_unit_cost: Decimal | None = None


class RecipeBridgeRead(RecipeRead):
    """A snapshot from the culinary bridge, and whether this call made it.

    Asking twice for the same output and source answers the first snapshot
    with ``created`` false: a caller that cleans up after itself must not
    delete that one.
    """

    created: bool
    #: The draft run planned by the same request, if one was.
    order_id: UUID | None = None


# ---------------------------------------------------------------------------
# Catalog
# ---------------------------------------------------------------------------


class RecipeCatalogItem(BaseModel):
    """One card in the /maker/recipes catalog."""

    id: UUID
    output_template_id: UUID
    name: str
    output_template_name: str | None = None
    # The output product's picture; a recipe has none of its own.
    output_template_image_url: str | None = None
    batch_yield_qty: Decimal
    batch_yield_uom_symbol: str | None = None
    #: The culinary recipe this formula is a snapshot of, when it is one.
    source_recipe_id: UUID | None = None
    is_default: bool
    ingredient_count: int
    unit_cost: Decimal | None = None  # last_unit_cost from last completed order
    #: How many ingredients of that run had no purchase rate. They are priced
    #: at zero, so a cost of 0 with a count above zero means "unknown", not
    #: "free".
    uncosted_ingredients: int = 0
    #: That run made more than it planned.
    last_run_overproduced: bool = False
    #: Today's estimate from layer rates, only for a recipe no run of which has
    #: closed.
    estimated_unit_cost: Decimal | None = None
    #: Ingredients the estimate found no rate for, read like
    #: ``uncosted_ingredients``.
    estimated_uncosted_ingredients: int = 0
    reference_price: Decimal | None = None
    # reference_price - last_unit_cost per unit of output (null when either is
    # null). ``reference_direction`` only changes the label.
    result: Decimal | None = None
    # Org-level setting from maker_module_settings (SAVINGS|MARGIN).
    reference_direction: ReferenceDirection | None = None
    stock_qty: Decimal | None = None
    #: The unit ``stock_qty`` is counted in: the product's own, whatever the
    #: batch yield is written in.
    stock_uom_symbol: str | None = None
    last_produced_at: datetime | None = None


class RecipeCatalogResponse(PaginatedResponse[RecipeCatalogItem]):
    """Paginated catalog response."""


# ---------------------------------------------------------------------------
# Availability
# ---------------------------------------------------------------------------


class IngredientAvailabilityItem(BaseModel):
    """Per-ingredient availability in an availability check."""

    child_template_id: UUID
    child_template_name: str | None = None
    needed: Decimal
    available: Decimal
    shortage: Decimal | None = None
    """None when the recipe's measure and the stock's cannot be compared —
    no bridge, no verdict. Not the same as "nothing is missing"."""

    uom_symbol: str | None = None
    convertible: bool = True
    available_uom_symbol: str | None = None
    """Set only when ``convertible`` is false: the unit ``available`` is
    actually counted in, so 100 litres never renders as 100 kilograms."""

    to_buy: Decimal | None = None
    """What buying the shortage puts on a shopping list: the shortfall
    rounded up to the ingredient's own stock unit's step, stated in that
    unit. None when nothing is short, or when no quantity can be stated."""

    to_buy_uom_symbol: str | None = None
    """The unit ``to_buy`` is counted in — the ingredient's stock unit."""

    recorded: Decimal | None = None
    """Everything on record, in ``uom_symbol``: ``available`` plus what is
    reserved or held. None when ``convertible`` is false."""

    held: Decimal | None = None
    """What stands in batches on hold, in the unit of ``available``."""


class ShortagePurchaseOrderResponse(BaseModel):
    """Output for POST /recipes/{id}/shortages/purchase-order.

    Null when the batch is covered or an open order already expects what is
    short: no empty or duplicate order is created.
    """

    purchase_order_id: UUID | None = None
    number: str | None = None
    added_count: int = 0
    #: Short ingredients an open order already expects; not ordered again.
    already_ordered_count: int = 0


class AvailabilityResponse(BaseModel):
    """Response for GET /maker/recipes/{id}/availability."""

    max_batches: Decimal | None = None
    """Whole batches only — a batch is made or it is not. None when at least
    one ingredient cannot be compared: an unmeasurable bottleneck yields no
    batch count."""

    has_shortage: bool
    has_unknown: bool = False
    ingredients: list[IngredientAvailabilityItem]


# ---------------------------------------------------------------------------
# Module settings
# ---------------------------------------------------------------------------


class MakerSettingsRead(BaseModel):
    """Output for GET /maker/settings."""

    model_config = ConfigDict(from_attributes=True)

    organization_id: UUID
    reference_direction: ReferenceDirection
    allow_overproduction: bool = True
    availability_check_scope: AvailabilityCheckScope = 'GLOBAL'
    create_on_shortage_strategy: CreateOnShortageStrategy = 'WARN'
    #: What an hour of the organization's own work costs, applied to the steps'
    #: minutes; zero means nobody named a rate.
    labor_hourly_rate: Decimal = Decimal('0')
    created_at: datetime
    updated_at: datetime


class MakerSettingsUpdate(BaseModel):
    """Input for PATCH /maker/settings."""

    reference_direction: ReferenceDirection | None = None
    allow_overproduction: bool | None = None
    availability_check_scope: AvailabilityCheckScope | None = None
    create_on_shortage_strategy: CreateOnShortageStrategy | None = None
    labor_hourly_rate: Decimal | None = Field(
        None, ge=0, max_digits=12, decimal_places=2
    )
