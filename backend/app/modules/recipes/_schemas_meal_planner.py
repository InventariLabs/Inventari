from __future__ import annotations

import datetime
from decimal import Decimal
from enum import StrEnum
from typing import Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.core.module_sdk import ServiceRejectionError
from app.modules.recipes.models import MealSlot

from ._name_matching import match_key, shows_a_character
from ._schemas_io import ListedElsewhere
from ._schemas_recipe import INGREDIENT_QUANTITY_MAX, INTEGER_COLUMN_MAX

# === MealPlanner ===


class MealPlanCreate(BaseModel):
    name: str | None = None
    start_date: datetime.date
    end_date: datetime.date
    # Keep equal to the create form's default (DEFAULT_SLOTS).
    enabled_slots: list[MealSlot] = [
        MealSlot.BREAKFAST,
        MealSlot.LUNCH,
        MealSlot.DINNER,
    ]
    default_servings: int | None = Field(default=None, le=INTEGER_COLUMN_MAX)
    notes: str | None = None


class MealPlanUpdate(BaseModel):
    name: str | None = None
    start_date: datetime.date | None = None
    end_date: datetime.date | None = None
    enabled_slots: list[MealSlot] | None = None
    # An update that disables slots still holding entries answers 409 with per-slot
    # conflicts; this flag deletes those entries in the same transaction instead.
    remove_conflicting_entries: bool = False
    default_servings: int | None = Field(default=None, le=INTEGER_COLUMN_MAX)
    notes: str | None = None


class MealPlanEntryKind(StrEnum):
    RECIPE = 'recipe'
    PRODUCT = 'product'
    NOTE = 'note'


class MealPlanEntryCreate(BaseModel):
    """A recipe, a product with its quantity, or neither: a free note."""

    date: datetime.date
    slot: MealSlot
    recipe_id: UUID | None = None
    template_id: UUID | None = None
    #: How much of the product, in ``uom_id``; without a unit, in the product's own.
    quantity: Decimal | None = Field(
        default=None, gt=0, le=INGREDIENT_QUANTITY_MAX, decimal_places=3
    )
    uom_id: UUID | None = None
    servings: int | None = Field(default=None, le=INTEGER_COLUMN_MAX)
    #: The words of a note, or a remark beside a recipe or a product.
    notes: str | None = None
    # Omitted means the end of that meal. A default of 0 would collide with the dish
    # already there and the unique constraint.
    order: int | None = None

    @model_validator(mode='after')
    def one_thing(self) -> Self:
        self.notes = (self.notes or '').strip() or None
        if self.template_id is None:
            if self.quantity is not None or self.uom_id is not None:
                raise ServiceRejectionError('meal_plan_entry_one_thing')
            if self.recipe_id is None and self.notes is None:
                raise ServiceRejectionError('meal_plan_entry_one_thing')
        elif self.recipe_id is not None:
            raise ServiceRejectionError('meal_plan_entry_one_thing')
        elif self.quantity is None:
            raise ServiceRejectionError('meal_plan_product_without_quantity')
        return self


class MealPlanEntryUpdate(BaseModel):
    recipe_id: UUID | None = None
    servings: int | None = Field(default=None, le=INTEGER_COLUMN_MAX)
    notes: str | None = None
    order: int | None = None
    # Move support (drag and drop): an omitted date or slot keeps its value.
    date: datetime.date | None = None
    slot: MealSlot | None = None


class MealPlanEntrySchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    date: datetime.date
    slot: MealSlot
    kind: MealPlanEntryKind
    recipe_id: UUID | None = None
    recipe_name: str = ''
    recipe_image_url: str | None = None
    #: Of a recipe; a product and a note have none.
    servings: int | None = None
    template_id: UUID | None = None
    product_name: str = ''
    quantity: Decimal | None = None
    uom_id: UUID | None = None
    uom_symbol: str | None = None
    notes: str | None = None
    order: int
    #: A cooked recipe, or an eaten product.
    is_completed: bool = False
    picking_session_id: UUID | None = None
    #: A picking session is still open for this meal, so stock may already be partly
    #: taken.
    picking_open: bool = False


class RecipePlannedMeal(BaseModel):
    """One planned meal that uses the recipe and would go with it if deleted."""

    plan_id: UUID
    plan_name: str | None = None
    date: datetime.date
    slot: MealSlot


class DailyNutritionSummary(BaseModel):
    date: datetime.date
    calories_kcal: float | None = None
    protein_g: float | None = None
    fat_g: float | None = None
    carbs_g: float | None = None
    # Share of the day's non-negligible ingredients that had nutrition values.
    coverage: float = 1.0
    # True when any recipe of the day used generic ingredient values.
    generic_values: bool = False


class MealPlanSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str | None = None
    start_date: datetime.date
    end_date: datetime.date
    enabled_slots: list[MealSlot]
    # None means no plan-wide default: each entry follows its own recipe's servings.
    default_servings: int | None = None
    shopping_list_id: UUID | None = None
    #: The plan asks for more of a dish than its shopping list was made for.
    meals_added_since_list: bool = False
    notes: str | None = None
    entries: list[MealPlanEntrySchema] = []
    daily_nutrition_summary: list[DailyNutritionSummary] = []
    created_by: UUID
    created_at: datetime.datetime
    updated_at: datetime.datetime


class MealPlanListItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str | None = None
    start_date: datetime.date
    end_date: datetime.date
    enabled_slots: list[MealSlot]
    # None means no plan-wide default: each entry follows its own recipe's servings.
    default_servings: int | None = None
    shopping_list_id: UUID | None = None
    entry_count: int = 0
    created_at: datetime.datetime
    updated_at: datetime.datetime


class BulkEntriesSave(BaseModel):
    entries: list[MealPlanEntryCreate]


class CopyPlanRequest(BaseModel):
    start_date: datetime.date
    end_date: datetime.date


class CopyPlanResponse(BaseModel):
    plan: MealPlanSchema
    copied: int
    skipped: int


class SuggestedRecipe(BaseModel):
    recipe_id: UUID
    name: str
    image_url: str | None = None
    prep_time_minutes: int | None = None
    availability_pct: float
    ingredients_available: int = 0
    """Required ingredients on the shelf, of ``ingredients_total``.

    The pair the recipe card writes, carried here too: a percentage of five
    ingredients is a rounding of these two numbers, and the reader who wants
    to know what is missing cannot get back to them from 80%.
    """
    ingredients_total: int = 0
    expiry_urgency_score: float
    score: float


class _GeneratedItem(BaseModel):
    key: str
    """What tells this line from the others in the same result: the product
    it was aggregated on and its measure. Names repeat (grams and pieces of
    one product are two lines), so a client keys its rows by this."""
    name: str
    #: Decimal, because a line carries its unit's own step (0.75 kg).
    quantity: Decimal
    uom_id: UUID | None = None
    uom_symbol: str | None = None
    """The unit's symbol as the interface spells it — the summary chips carry
    the number and its measure together ("200 ml"), like the list itself."""
    needed_by: str | None = None
    quantities_comparable: bool = True
    """False when stock exists but its measure and the recipe's cannot be
    put on one scale, so the quantity here is the full requirement rather
    than a deficit — the note says as much."""
    matched_approximately: bool = False
    """True when the line was deducted against a product resolved by name
    rather than by an explicit link."""


class ShoppingListGenerationResult(BaseModel):
    """The shopping list generated from a meal plan, and the counts behind it.

    ``items`` holds only the lines this run wrote; read the whole list from the
    shopping-list endpoints.
    """

    shopping_list_id: UUID
    total_ingredients: int
    available_count: int
    to_buy_count: int
    #: Open lines from an earlier run that this one does not ask for. An update never
    #: removes or lowers a line.
    kept_count: int = 0
    items: list[_GeneratedItem] = []
    #: Lines written to this list that another open list still asks for too.
    on_other_lists: list[ListedElsewhere] = []


# === Shopping Exclusions ===


class ShoppingExclusionCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    template_id: UUID | None = None

    @field_validator('name')
    @classmethod
    def name_needs_a_key(cls, value: str) -> str:
        """Refuse a name the matching folds to nothing.

        Whitespace, a zero-width space or a BOM pass the minimum length but fold to
        '', the one key all nameless exclusions would share. Returns the stripped
        name.
        """
        name = value.strip()
        if not match_key(name):
            if shows_a_character(name):
                raise ServiceRejectionError('name_has_no_latin_form')
            raise ServiceRejectionError('shopping_exclusion_name_has_no_key')
        return name


class ShoppingExclusionSchema(BaseModel):
    id: UUID
    name: str
    name_normalized: str
    template_id: UUID | None = None
    template_name: str | None = None
    template_barcode: str | None = None
    template_image_url: str | None = None
    created_at: datetime.datetime

    model_config = ConfigDict(from_attributes=True)
