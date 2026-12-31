from datetime import date
from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from app.core.exceptions import ServiceRejectionError

from ._schemas_recipe import INGREDIENT_QUANTITY_MAX

#: Without a ceiling ``scale=1e9`` would have availability computed across the whole
#: warehouse.
MAX_SCALE = 100


class BestItemSchema(BaseModel):
    item_id: UUID
    available_quantity: float
    uom_symbol: str | None
    expiry_date: str | None
    location: str | None
    fefo_days_left: int | None
    #: Past its date on the organization's day. Never the pick while a fresh one is
    #: there, and counts towards nothing the recipe needs; shown so the row can say
    #: why the stock is not enough.
    expired: bool = False


class SubstituteSchema(BaseModel):
    """A product somebody named as standing in for a line's goods."""

    template_id: UUID
    name: str
    #: True when stock of it, fit to cook with, is on a shelf; the readings below
    #: are null otherwise.
    at_home: bool = False
    available_quantity: float | None = None
    uom_symbol: str | None = None
    location: str | None = None


class ChosenSubstitute(BaseModel):
    template_id: UUID
    name: str


class IngredientAvailability(BaseModel):
    ingredient_id: UUID
    name: str
    display_text: str | None = None
    section_name: str | None = None
    required_quantity: float
    required_uom: str | None
    #: The scaled requirement before the unit's step rounded it up; null when the step
    #: changed nothing. The card shows it, or a typed ½ read as "1" looks like a save
    #: that failed.
    required_quantity_unrounded: float | None = None
    required_uom_id: UUID | None = None
    original_quantity: float | None = None
    original_unit_text: str | None = None
    #: ``original_unit_text`` as a unit symbol ("cups" is ``cup``), so a screen can
    #: word the original amount in the reader's language.
    original_unit_symbol: str | None = None
    # available | available_approx | incomparable | insufficient | missing | unknown
    # available_approx = matched by name (fuzzy), not by an exact template_id
    # incomparable = found on the shelf, but the two measures cannot meet;
    #   counted out of "have" and "missing" alike — neither verdict is knowable
    # insufficient = found on the shelf, less of it than the recipe asks for
    # unknown = the ingredient names nothing lookupable; an empty shelf is 'missing'
    status: str
    match_type: str | None = None  # 'exact' | 'fuzzy' | None
    quantities_comparable: bool = True
    """False exactly when status is 'incomparable' — the goods were found but
    the recipe's measure and the shelf's cannot be put on one scale — 400 g
    asked of stock counted in pieces, with nothing recording what a piece
    weighs. The two readings below let the caller show both numbers instead
    of inventing a verdict."""
    available_quantity: float | None = None
    available_uom: str | None = None
    #: What the shelf lacks, in the recipe's own unit: the whole requirement when
    #: 'missing', the difference when 'insufficient', else null. The UI's "missing"
    #: sentence names this number and the shopping list buys it, so they agree.
    short_quantity: float | None = None
    # Whether the ingredient points at a product template, whatever its stock or its
    # match by name. Offer to link the ingredient on this field alone.
    is_linked: bool = False
    #: The linked product's name, even when the line itself was renamed: the shelf
    #: reading below is that product's.
    template_name: str | None = None
    #: The product whose stock is read below, linked or found by the line's name;
    #: null when nothing is on the shelf.
    stock_product_name: str | None = None
    #: The substitute this line is to be cooked with: the status and the readings
    #: above are then that product's.
    substitute: ChosenSubstitute | None = None
    #: Named substitutes not chosen, those at home first. Listed for a line that
    #: lacks something or already has one chosen.
    substitutes: list[SubstituteSchema] = Field(default_factory=list)
    #: The cook marked it as a spice in the import review, whatever the amount says.
    #: The card folds its seasonings section from this and the amount.
    is_spice: bool = False
    #: The organization marked this ingredient "Always at home", by name or by
    #: product. The availability still reports the shelf; "Add missing" needs this to
    #: open only when the list would add a line.
    excluded: bool = False
    best_item: BestItemSchema | None
    alternative_items: list[BestItemSchema]


class RecipeAvailability(BaseModel):
    recipe_id: UUID
    recipe_name: str
    servings_requested: int
    #: The ratio the quantities were multiplied by; ``servings_requested`` is rounded
    #: and cannot carry it.
    scale: float
    match_percentage: float
    ingredients: list[IngredientAvailability]


#: The most servings one run of a recipe may claim; an unbounded count would overflow
#: the database's integer.
MAX_SERVINGS = 200


class PickingStartRequest(BaseModel):
    servings: int = 1
    scale: Decimal | None = Field(default=None, gt=0, le=MAX_SCALE)
    """How much of the recipe to cook, stated as a multiplier. Wins over
    ``servings`` when both arrive."""
    meal_plan_entry_id: UUID | None = None
    """The meal-plan card Cook Now was pressed on, when the cook starts from
    one: the cook then completes that card and not a same-day sibling."""

    @field_validator('servings')
    @classmethod
    def servings_in_range(cls, v: int) -> int:
        if not 1 <= v <= MAX_SERVINGS:
            raise ServiceRejectionError(
                'picking_servings_out_of_range', maximum=MAX_SERVINGS
            )
        return v


class PickingItemSchema(BaseModel):
    ingredient_id: UUID
    name: str
    quantity_to_pick: float
    # How much of ``quantity_to_pick`` this session has collected, in the same recipe
    # unit. Not a stock quantity; below the requirement while a partial take is open.
    quantity_picked: float = 0
    uom_symbol: str | None
    recommended_item_id: UUID | None
    location: str | None
    fefo_days_left: int | None
    fefo_expiry_date: str | None = None
    status: str  # pending | picked | skipped | missing | unknown
    is_linked: bool
    """Whether the ingredient points at a product template.

    Distinct from ``recommended_item_id``, which reports the best item found
    in stock — by link or by name. A linked ingredient that has run out has
    ``is_linked=True`` and no recommendation; an unlinked one matched by name
    has ``is_linked=False`` and a recommendation. Only the first of those is
    a broken link, and only it warrants asking the user to fix one."""
    #: The linked product's name, even when the checklist line was renamed: the
    #: recommendation was read from its shelf.
    template_name: str | None = None
    #: The substitute to take in the line's place, when one is chosen.
    substitute_name: str | None = None


class PickingStartResponse(BaseModel):
    picking_session_id: UUID
    recipe_name: str
    servings: int
    # The multiplier the session was started with, so that a restart re-derives the
    # same sheet. None means one started by servings, whose multiplier follows from
    # ``servings``.
    scale: Decimal | None = None
    items_to_pick: list[PickingItemSchema]
    # True when this session was already open. Starting never cancels an unfinished
    # session: that would silently put the ingredients of a cooked meal back on the
    # shelf.
    resumed: bool = False


class PickingScanRequest(BaseModel):
    barcode: str | None = None
    item_id: UUID | None = None  # direct pick (override FEFO / disambiguation)
    #: ``item_id`` is the record the checklist recommends, not one the cook chose: an
    #: open pack beside a sealed one with an earlier date still asks the cook.
    from_checklist: bool = False
    #: How much to take now, in the ingredient's unit, when the cook uses more or less
    #: than the recipe says. The line then asks for what was taken before plus this.
    #: Left out, the pick takes what the line still needs.
    quantity: Decimal | None = Field(
        default=None, gt=0, le=INGREDIENT_QUANTITY_MAX, decimal_places=3
    )


class OpenedSuggestion(BaseModel):
    opened_item_id: UUID
    opened_quantity: float
    opened_uom: str | None
    opened_location: str | None
    opened_expiry: str | None


class DisambiguationCandidate(BaseModel):
    item_id: UUID
    quantity: float
    #: The unit the quantity is in: that of the product's card.
    uom_id: UUID | None = None
    uom_symbol: str | None = None
    #: What one piece of the product weighs or holds, when its card records it: the
    #: screen shows 0.75 pcs of a 2 kg card as 1.5 kg.
    piece_measure_value: float | None = None
    piece_measure_symbol: str | None = None
    expiry_date: str | None
    location: str | None
    recommended: bool = False
    #: An opened package, and when it was opened. Beside a sealed pack with an earlier
    #: date it is the cook's choice.
    opened: bool = False
    opened_at: str | None = None


class UnitMismatch(BaseModel):
    """Both readings, when the recipe's measure and the shelf's cannot meet.

    Nothing records how the two units relate, so nothing is picked.
    """

    required_quantity: float
    required_uom: str | None
    available_quantity: float
    available_uom: str | None


class PickingScanResponse(BaseModel):
    # picked | disambiguation_required | not_in_recipe | already_picked
    # | fefo_mismatch | unit_mismatch | not_in_stock
    status: str
    ingredient_id: UUID | None = None
    ingredient_name: str | None = None
    # Stock quantities are strings on the wire (TECHNICAL_DECISIONS §18).
    quantity_consumed: Decimal | None = None
    uom_symbol: str | None = None
    item_remaining_quantity: Decimal | None = None
    # Still needed after a partial pick; null when fully satisfied.
    ingredient_remaining_quantity: Decimal | None = None
    message: str | None = None
    session_complete: bool = False
    opened_suggestion: OpenedSuggestion | None = None
    candidates: list[DisambiguationCandidate] | None = None
    # Set when the user scanned an item that should not go first by date.
    fefo_mismatch_days_left: int | None = None
    fefo_recommended_item_id: UUID | None = None
    fefo_recommended_expiry_date: str | None = None
    fefo_scanned_item_id: UUID | None = None
    # Set only with status 'unit_mismatch'.
    unit_mismatch: UnitMismatch | None = None


class UndoPickRequest(BaseModel):
    ingredient_id: UUID


class UndoPickResponse(BaseModel):
    ingredient_id: UUID
    ingredient_name: str
    restored_quantity: Decimal
    uom_symbol: str | None = None


class LeftoversRequest(BaseModel):
    #: How many of the portions cooked are left. The leftovers cost this share of what
    #: the ingredients cost.
    portions: Decimal = Field(gt=0, le=INGREDIENT_QUANTITY_MAX, decimal_places=3)
    #: Where they go: any location, a freezer included.
    location_id: UUID
    #: The dish's product. Left out, the one the recipe remembers.
    product_template_id: UUID | None = None
    #: Names the dish's product when there is none yet: an existing product of this
    #: name is used, else one counted in pieces is created.
    new_product_name: str | None = Field(default=None, min_length=1, max_length=255)
    #: How much it is, in the product's unit. Not needed for a product counted in
    #: pieces: a portion is a piece.
    quantity: Decimal | None = Field(
        default=None, gt=0, le=INGREDIENT_QUANTITY_MAX, decimal_places=3
    )
    #: Left out, today plus the product's shelf life (the frozen one in a freezer), or
    #: no date when the product names none.
    expiry_date: date | None = None


class LeftoversResponse(BaseModel):
    item_id: UUID
    product_template_id: UUID
    product_name: str
    quantity: Decimal
    uom_symbol: str | None = None
    expiry_date: date | None = None
    #: What one unit of it cost; null when no ingredient carried a price.
    unit_cost: Decimal | None = None
    #: How many of the cooked portions are still not put away.
    portions_left: Decimal
