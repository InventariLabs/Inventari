from datetime import datetime
from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, ValidationInfo, field_validator

from app.core.exceptions import ServiceRejectionError
from app.i18n.service import stated_quantity

from ._allergens import ALLERGEN_KEYS, ALLERGEN_SET

#: numeric(10, 3): ``recipe_ingredients.quantity`` and ``original_quantity``, and a
#: picking session's ``required_quantity``.
INGREDIENT_QUANTITY_MAX = Decimal('9999999.999')

#: The largest servings count an integer column holds.
INTEGER_COLUMN_MAX = 2**31 - 1

#: The largest size each column holds: ``price`` is numeric(12, 4), the calories
#: numeric(8, 2).
_COLUMN_CEILINGS = {
    'quantity': INGREDIENT_QUANTITY_MAX,
    'original_quantity': INGREDIENT_QUANTITY_MAX,
    'price': Decimal('99999999.9999'),
    'calories_kcal_per_100g': Decimal('999999.99'),
}
_CEILING_REFUSALS = {
    'quantity': 'recipe_ingredient_quantity_above_ceiling',
    'original_quantity': 'recipe_ingredient_quantity_above_ceiling',
    'price': 'recipe_ingredient_price_above_ceiling',
    'calories_kcal_per_100g': 'recipe_ingredient_calories_above_ceiling',
}


class RecipeIngredientBase(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    template_id: UUID | None = None
    ingredient_group_name: str | None = None
    section_name: str | None = None
    """The group heading the line stands under, such as "Dough"."""
    quantity: Decimal = Field(ge=0)
    uom_id: UUID | None = None
    is_optional: bool = False
    is_spice: bool = False
    """The cook's own mark from the import review: the amount alone may say
    "not a spice" and the mark overrules it. The card reads it beside the
    amount when it folds the seasonings section."""
    picking_skip: bool | None = None
    """The cook's explicit override of the picking auto-skip: ``True`` always
    skips, ``False`` never does, and ``None`` leaves it to the heuristic
    (optional or small spice amounts) — and it is the default, so an
    ingredient saved without an answer keeps the heuristic. The column is
    nullable and the demo rows carry that null — a named null is a real
    answer, not a validation
    error, so the form's round-trip of a seeded ingredient saves."""
    sort_order: int = 0
    calories_kcal_per_100g: Decimal | None = None
    display_text: str | None = None
    original_quantity: Decimal | None = None
    original_unit_text: str | None = None
    price: Decimal | None = None
    price_uom_id: UUID | None = None
    price_currency: str | None = None
    # EU 1169/2011 allergen keys
    allergens: list[str] = Field(default_factory=list)

    @field_validator('allergens')
    @classmethod
    def validate_allergens(cls, v: list[str]) -> list[str]:
        unknown = [a for a in v if a not in ALLERGEN_SET]
        if unknown:
            raise ValueError(f'Unknown allergen keys: {", ".join(sorted(unknown))}')
        return [key for key in ALLERGEN_KEYS if key in v]


class RecipeIngredientCreate(RecipeIngredientBase):
    id: UUID | None = None
    """Identity of an existing row when the client edits a recipe.

    An update carrying ids updates those rows in place instead of replacing
    the whole ingredient list — which is what keeps picking sessions attached
    to what they actually consumed. Omit it and the ingredient is created."""

    # New writes reject negatives. The response schema loads a stored negative figure
    # as it is, and the nutrition and cost services leave it out of their totals.
    calories_kcal_per_100g: Decimal | None = Field(default=None, ge=0)
    price: Decimal | None = Field(default=None, ge=0)
    section_name: str | None = Field(default=None, max_length=100)

    @field_validator('section_name')
    @classmethod
    def _trim_section_name(cls, value: str | None) -> str | None:
        return (value or '').strip() or None

    # On the write schema only: a stored row is returned as it is.
    @field_validator(*_COLUMN_CEILINGS)
    @classmethod
    def _fits_the_column(
        cls, value: Decimal | None, info: ValidationInfo
    ) -> Decimal | None:
        field = str(info.field_name)
        ceiling = _COLUMN_CEILINGS[field]
        if value is not None and abs(value) > ceiling:
            raise ServiceRejectionError(
                _CEILING_REFUSALS[field],
                ingredient=info.data.get('name', ''),
                ceiling=stated_quantity(ceiling),
            )
        return value


class RecipeIngredient(RecipeIngredientBase):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    recipe_id: UUID

    # Enriched at read time
    uom_symbol: str | None = None
    #: The linked product's name, even when the line itself was renamed: its stock and
    #: cost answer for this ingredient.
    template_name: str | None = None


class RecipeBase(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    description: str | None = None
    instructions: str | None = None
    servings: int = Field(default=1, ge=1, le=INTEGER_COLUMN_MAX)
    prep_time_minutes: int | None = Field(default=None, ge=0)
    image_url: str | None = None
    source_url: str | None = None
    tags: list[str] | None = None
    is_favorite: bool = False

    @field_validator('name')
    @classmethod
    def validate_name(cls, v: str) -> str:
        if '\x00' in v:
            raise ServiceRejectionError('text_has_a_null_character')
        return v

    @field_validator('image_url')
    @classmethod
    def validate_image_url(cls, v: str | None) -> str | None:
        if v is not None and not v.startswith(('http://', 'https://', '/')):
            raise ValueError('image_url must be a valid URL or relative path')
        return v


class RecipeCreate(RecipeBase):
    ingredients: list[RecipeIngredientCreate] = Field(
        default_factory=list, max_length=100
    )
    #: Address of a picture on another server, supplied by an import. The server
    #: downloads it and sets ``image_url`` to its own copy; the app never shows this
    #: address, so opening a recipe does not announce the reader to that host.
    image_source_url: str | None = None

    @field_validator('image_source_url')
    @classmethod
    def validate_image_source_url(cls, v: str | None) -> str | None:
        if v is not None and not v.startswith(('http://', 'https://')):
            raise ServiceRejectionError('recipe_picture_address_invalid')
        return v

    @field_validator('source_url')
    @classmethod
    def validate_source_url(cls, v: str | None) -> str | None:
        """Only real web links: the frontend renders this straight into href.

        Not on ``RecipeBase``, because stored rows that break the rule must keep
        loading.
        """
        if v is not None and not v.startswith(('http://', 'https://')):
            raise ServiceRejectionError('invalid_url_scheme')
        return v


class RecipeBulkDeleteRequest(BaseModel):
    recipe_ids: list[UUID] = Field(min_length=1, max_length=200)


class RecipeBulkDeleteResponse(BaseModel):
    deleted: int


class RecipeBulkTagRequest(BaseModel):
    recipe_ids: list[UUID] = Field(min_length=1, max_length=200)
    tags: list[str] = Field(min_length=1, max_length=20)


class RecipeBulkTagResponse(BaseModel):
    updated: int


class RecipeCollectionCreate(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    icon: str | None = Field(default=None, max_length=64)
    parent_id: UUID | None = None


class RecipeCollectionUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=255)
    icon: str | None = None
    parent_id: UUID | None = None


class RecipeCollectionSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    icon: str | None = None
    parent_id: UUID | None = None
    recipe_count: int = 0
    children: list['RecipeCollectionSchema'] = []


class RecipeCollectionMemberRequest(BaseModel):
    recipe_id: UUID


class RecipeCollectionMemberResponse(BaseModel):
    collection_id: UUID
    recipe_id: UUID


class RecipeUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=255)
    description: str | None = None
    instructions: str | None = None
    servings: int | None = Field(default=None, ge=1, le=INTEGER_COLUMN_MAX)
    prep_time_minutes: int | None = Field(default=None, ge=0)
    image_url: str | None = None
    tags: list[str] | None = None
    is_favorite: bool | None = None
    ingredients: list[RecipeIngredientCreate] | None = None

    @field_validator('name')
    @classmethod
    def validate_name(cls, v: str | None) -> str | None:
        if v is not None and '\x00' in v:
            raise ServiceRejectionError('text_has_a_null_character')
        return v


class Recipe(RecipeBase):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    organization_id: UUID
    created_by: UUID
    created_at: datetime
    updated_at: datetime
    source_url: str | None = None
    #: The product this dish's leftovers are put into stock as, once named.
    dish_template_id: UUID | None = None
    ingredients: list[RecipeIngredient] = []
    # The union of the ingredients' allergens, computed on read.
    allergens: list[str] = []


class RecipeDetail(Recipe):
    """One recipe as its own page reads it."""

    #: A picking session is still open for it, so stock may already be partly taken.
    picking_open: bool = False


class RecipeList(BaseModel):
    """A recipe in list view, with its availability."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    description: str | None = None
    servings: int
    prep_time_minutes: int | None = None
    image_url: str | None = None
    tags: list[str] | None = None
    is_favorite: bool
    created_at: datetime
    source_url: str | None = None

    # Filled by the availability service.
    ingredients_total: int = 0
    ingredients_linked: int = 0
    ingredients_available: int = 0
    # Required lines whose measure cannot be compared with the shelf's. Counted in
    # neither "have" nor "missing", so that "0 of 1" does not read as an empty shelf.
    ingredients_incomparable: int = 0
    #: The names of those lines.
    incomparable_names: list[str] = []
    missing_names: list[str] = []
    match_percentage: float | None = None
