from datetime import datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from ._schemas_picking import MAX_SCALE, MAX_SERVINGS

# === Nutrition ===


class NutritionSummary(BaseModel):
    calories_kcal: float | None = None
    protein_g: float | None = None
    fat_g: float | None = None
    carbs_g: float | None = None
    fiber_g: float | None = None
    sugar_g: float | None = None
    salt_g: float | None = None


class IngredientNutrition(BaseModel):
    ingredient_name: str
    quantity: float
    uom: str | None
    has_data: bool
    nutrition: NutritionSummary | None


class RecipeNutrition(BaseModel):
    recipe_id: UUID
    servings: int
    #: The ratio these figures were multiplied by; ``servings`` is rounded.
    scale: float
    per_serving: NutritionSummary
    total: NutritionSummary
    ingredients: list[IngredientNutrition]
    coverage: float
    missing_nutrition: list[str]
    warnings: list[str] = []
    #: True when some ingredient's figures come from the generic ingredient
    #: dictionary, not from a product's own values.
    generic_values: bool = False


# === Shopping List Integration ===


class AddToShoppingListRequest(BaseModel):
    shopping_list_id: UUID | None = None
    servings: int = Field(default=1, ge=1)
    scale: Decimal | None = Field(default=None, gt=0, le=MAX_SCALE)
    """How much of the recipe to buy for, stated as a multiplier. Wins over
    ``servings`` when both arrive."""
    ingredient_id: UUID | None = None
    """Add only this ingredient's goods, also when their measure cannot be compared
    with the shelf's. Every ingredient the recipe lacks when null."""
    substitute_template_id: UUID | None = None
    """Buy this named substitute for ``ingredient_id`` instead of its own goods."""


class LinkIngredientTemplateRequest(BaseModel):
    template_id: UUID


class AddFromRecipesRequest(BaseModel):
    """Add the ingredients of several recipes to one shopping list."""

    recipe_ids: list[UUID] = Field(min_length=1)
    shopping_list_id: UUID | None = None
    servings: int | None = Field(default=None, ge=1)
    """Servings to scale every selected recipe to; each recipe's own when null."""
    scale: Decimal | None = Field(default=None, gt=0, le=MAX_SCALE)
    """How much of every selected recipe to buy for, stated as a multiplier.
    Wins over ``servings`` when both arrive."""


class ListedElsewhere(BaseModel):
    """A line just written that another open shopping list already carries."""

    name: str
    list_id: UUID
    list_name: str


class AddToShoppingListResponse(BaseModel):
    shopping_list_id: UUID
    added_count: int
    #: Existing open lines whose quantity changed — raised or lowered.
    changed_count: int = 0
    #: Existing lines topped up because the recipes need more; ``added_count`` counts
    #: only new lines.
    raised_count: int = 0
    #: Open recipe lines dropped because nothing is short for them any more.
    removed_count: int = 0
    # Name of the list items were added to (for toasts); optional for older frontends.
    list_name: str | None = None
    #: Missing goods left off because the list already carries them, so a second press
    #: can say "already on the list".
    already_listed_count: int = 0
    #: Lines written to this list that another open list still asks for too.
    on_other_lists: list[ListedElsewhere] = []


# === Cooking History ===


class CookingHistoryItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    session_id: UUID
    cooked_at: datetime | None
    servings: int
    duration_minutes: int | None
    notes: str | None
    rating: int | None
    items_picked: int
    items_skipped: int
    items_total: int
    #: How many of the cooked portions went back into stock as leftovers.
    leftover_portions: Decimal | None = None


class PatchCookingHistoryRequest(BaseModel):
    notes: str | None = None
    rating: int | None = None


class RecordCookingRequest(BaseModel):
    """Record a step-by-step cook, which takes nothing from stock.

    It gets its own history entry. Pass ``session_id`` to continue the picking session
    of the same meal instead of writing a second entry.
    """

    servings: int | None = Field(default=None, ge=1, le=MAX_SERVINGS)
    """Bounded like the picking start it stands beside: a serving count is a
    pot on a stove, and an unbounded one reached the database as an overflow
    (3000000000 answered 500, 100000 answered 201)."""

    session_id: UUID | None = None


# === Image Upload ===


class RecipeImageResponse(BaseModel):
    image_url: str


# === Cost — kept here for import convenience ===


class IngredientCost(BaseModel):
    ingredient_name: str
    quantity: float
    uom: str | None
    estimated_cost: float | None
    currency: str | None
    has_price_data: bool
    price_source: str | None = None


class RecipeCost(BaseModel):
    recipe_id: UUID
    # False when the organization switched cost calculation off: the figures below are
    # then empty by design, and a screen leaves the cost out instead of offering to
    # fill in prices.
    enabled: bool = True
    servings: int
    estimated_cost: float | None
    currency: str | None
    cost_coverage: float
    mixed_currencies: bool
    missing_cost_ingredients: list[str]
    ingredients: list[IngredientCost]


# === Import / Export ===


class RecipeExportIngredient(BaseModel):
    name: str
    quantity: float
    uom: str | None
    is_optional: bool
    sort_order: int


class RecipeImportIngredient(BaseModel):
    name: str
    quantity: float = 1.0
    uom: str | None = None
    is_optional: bool = False
    sort_order: int = 0


class RecipeImportRequest(BaseModel):
    """Request body for POST /recipes/import."""

    format: str  # 'json' | 'url'
    data: dict[str, Any] | None = None  # for format='json'
    url: str | None = None  # for format='url'


class PreviewIngredient(BaseModel):
    """Parsed ingredient returned inside a recipe import preview."""

    name: str
    quantity: float
    uom_symbol: str | None = None
    uom_id: str | None = None
    original_text: str | None = None
    group_name: str | None = None
    #: The group heading the line stands under.
    section_name: str | None = None
    template_id: str | None = None
    template_name: str | None = None
    is_optional: bool = False
    is_spice: bool = False
    allergens: list[str] = Field(default_factory=list)
    original_quantity: float | None = None
    original_unit_text: str | None = None
    unit_display: str | None = None


class RecipePreview(BaseModel):
    """Parsed recipe returned by POST /recipes/import/preview."""

    name: str
    description: str | None = None
    instructions: str | None = None
    servings: int
    prep_time_minutes: int | None = None
    #: Where the source page keeps its picture. Nothing is downloaded for a preview;
    #: the server fetches it when the recipe is saved.
    image_source_url: str | None = None
    source_url: str | None = None
    tags: list[str] = []
    ingredients: list[PreviewIngredient] = []
    # 'llm_fallback' when the basic parser stepped in for a failed LLM parse; the UI
    # warns that names may be untranslated and units missing.
    parse_warning: str | None = None
