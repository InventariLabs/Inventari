"""The shapes the recipe services hand to each other."""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import TYPE_CHECKING, NotRequired, Protocol, TypedDict
from uuid import UUID

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncSession

    from .models.recipe import MealSlot


class HasId(Protocol):
    """Whoever is picking: the signed-in user, in either of its shapes."""

    @property
    def id(self) -> UUID: ...


class UsageContext(TypedDict, total=False):
    """Who an AI call is counted against."""

    db: AsyncSession
    user_id: UUID | None
    organization_id: UUID | None


class MoveReference(TypedDict, total=False):
    """What a pick's stock movement is filed under; empty for no session."""

    move_reference_type: str
    move_reference_id: UUID


class CollectionNode(TypedDict):
    id: UUID
    name: str
    icon: str | None
    parent_id: UUID | None
    recipe_count: int
    children: list[CollectionNode]


class TagUsage(TypedDict):
    name: str
    count: int
    color: str | None


class TagColor(TypedDict):
    name: str
    color: str | None


class TagMerge(TypedDict):
    old_tag: str
    new_tag: str
    updated_recipes: int


class TagRemoval(TypedDict):
    name: str
    updated_recipes: int


class WantedLine(TypedDict):
    """One goods the chosen recipes need, in one unit."""

    name: str
    uom_id: UUID | None
    by_recipe: dict[str, Decimal]
    available: Decimal
    quantity: Decimal


class IngredientCost(TypedDict):
    ingredient_name: str
    quantity: float
    uom: str | None
    estimated_cost: float | None
    currency: str | None
    has_price_data: bool
    price_source: str


class CostEstimate(TypedDict):
    recipe_id: UUID
    servings: int | float
    estimated_cost: float | None
    currency: str | None
    cost_coverage: float
    mixed_currencies: bool
    missing_cost_ingredients: list[str]
    ingredients: list[IngredientCost]


class IngredientNutritionRow(TypedDict):
    ingredient_name: str
    quantity: float
    uom: str | None
    has_data: bool
    negligible: bool
    nutrition: dict[str, float | None] | None


class ExportedIngredient(TypedDict):
    name: str
    section_name: str | None
    quantity: float
    uom: str | None
    is_optional: bool
    is_spice: bool
    sort_order: int
    allergens: list[str]


class ExportedRecipe(TypedDict):
    """The portable JSON a recipe is exported as, and imported from."""

    _export_version: int
    name: str
    description: str | None
    instructions: str | None
    servings: int
    prep_time_minutes: int | None
    tags: list[str]
    is_favorite: bool
    ingredients: list[ExportedIngredient]


class NutritionEstimate(TypedDict):
    recipe_id: UUID
    servings: int | float
    scale: float
    per_serving: dict[str, float | None]
    total: dict[str, float | None]
    measured_sums: dict[str, float | None]
    ingredients: list[IngredientNutritionRow]
    coverage: float
    missing_nutrition: list[str]
    warnings: list[str]
    generic_values: bool


class MealPlanSummary(TypedDict):
    id: UUID
    name: str | None
    start_date: date
    end_date: date
    enabled_slots: list[MealSlot]
    default_servings: int | None
    shopping_list_id: UUID | None
    entry_count: int
    created_at: datetime
    updated_at: datetime


class PreviewData(TypedDict):
    """A recipe read from a source and not yet saved."""

    name: str
    description: str | None
    instructions: str | None
    servings: int | None
    prep_time_minutes: int | None
    image_source_url: str | None
    source_url: NotRequired[str]
    tags: list[str]
    ingredients: list[dict[str, object]]
    parse_warning: NotRequired[str | None]
