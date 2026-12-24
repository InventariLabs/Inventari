from datetime import datetime
from decimal import Decimal
from typing import Annotated
from uuid import UUID

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    ValidationInfo,
    computed_field,
    field_validator,
)

from app.core.exceptions import ServiceRejectionError
from app.core.uom_resolver import canonical_unit_symbol
from app.i18n.service import stated_quantity

from ._name_matching import normalize_name, shows_a_character

# === Tag Management ===


class RecipeTagItem(BaseModel):
    """A single tag with usage count and optional color."""

    name: str
    count: int
    color: str | None = None


class TagColorRequest(BaseModel):
    """A tag's colour, or ``null`` to clear it."""

    color: str | None = None

    @field_validator('color')
    @classmethod
    def validate_hex_color(cls, v: str | None) -> str | None:
        import re

        if v is None:
            return None
        if not re.match(r'^#[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$', v):
            raise ValueError(f'Invalid hex color {v!r}. Use #RGB or #RRGGBB format.')
        return v


class TagColorResponse(BaseModel):
    name: str
    color: str | None


class TagMergeRequest(BaseModel):
    old_tag: str
    new_tag: str


class TagMergeResponse(BaseModel):
    old_tag: str
    new_tag: str
    updated_recipes: int


class TagDeleteResponse(BaseModel):
    name: str
    updated_recipes: int


# === Ingredient Nutrition Defaults ===

#: The largest size a nutrition value of the dictionary holds: numeric(8, 2).
_NUTRIENT_MAX = Decimal('999999.99')


class IngredientDefaultBase(BaseModel):
    name: str
    lang: str = 'en'
    calories_kcal: Decimal
    protein_g: Decimal | None = None
    fat_g: Decimal | None = None
    carbs_g: Decimal | None = None
    fiber_g: Decimal | None = None
    sugar_g: Decimal | None = None
    salt_g: Decimal | None = None


#: On the write schema only: a stored row is returned as it is.
_Nutrient = Annotated[Decimal, Field(ge=0)]


class IngredientDefaultCreate(IngredientDefaultBase):
    """An ingredient's nutrition values, entered in the form or imported.

    The name is the key: it cannot be blank and holds up to 255 characters. Nutrition
    values are never negative.
    """

    name: Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=1, max_length=255),
    ]
    lang: str = Field('en', max_length=5)
    calories_kcal: _Nutrient
    protein_g: _Nutrient | None = None
    fat_g: _Nutrient | None = None
    carbs_g: _Nutrient | None = None
    fiber_g: _Nutrient | None = None
    sugar_g: _Nutrient | None = None
    salt_g: _Nutrient | None = None

    @field_validator('name')
    @classmethod
    def name_needs_a_key(cls, v: str) -> str:
        """Refuse a name that folds to no key.

        ``strip`` leaves a zero-width space or a BOM, which the ASCII fold turns into
        '', the key all nameless rows would share. A visible name the fold has no
        spelling for is refused with its own message.
        """
        if not normalize_name(v):
            if shows_a_character(v):
                raise ServiceRejectionError('name_has_no_latin_form')
            raise ServiceRejectionError('ingredient_default_name_has_no_key')
        return v

    @field_validator(
        'calories_kcal',
        'protein_g',
        'fat_g',
        'carbs_g',
        'fiber_g',
        'sugar_g',
        'salt_g',
    )
    @classmethod
    def _fits_the_column(
        cls, value: Decimal | None, info: ValidationInfo
    ) -> Decimal | None:
        if value is not None and value > _NUTRIENT_MAX:
            raise ServiceRejectionError(
                'ingredient_default_value_above_ceiling',
                ingredient=info.data.get('name', ''),
                ceiling=stated_quantity(_NUTRIENT_MAX),
            )
        return value


# No write-side checks here: stored rows that break those rules still have to be listed.
class IngredientDefaultSchema(IngredientDefaultBase):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    organization_id: UUID | None
    name_normalized: str
    source: str
    is_system: bool
    created_at: datetime
    updated_at: datetime


class IngredientDefaultLookupResponse(BaseModel):
    found: bool
    name: str
    lang: str
    calories_kcal: Decimal | None = None
    protein_g: Decimal | None = None
    fat_g: Decimal | None = None
    carbs_g: Decimal | None = None
    fiber_g: Decimal | None = None
    sugar_g: Decimal | None = None
    salt_g: Decimal | None = None
    source: str | None = None
    # Allergens (EU 1169/2011) inferred from the ingredient name
    allergens: list[str] = []


class ImportDefaultsResult(BaseModel):
    """What an import did, counted by row.

    ``created`` is a new ingredient, ``overridden`` a new value over a system one,
    ``updated`` a changed value of the organization's own.
    """

    created: int
    overridden: int
    updated: int
    unchanged: int
    errors: int


# === Unit Conversions ===

#: The largest size ``unit_conversions.metric_quantity`` holds: numeric(10, 3).
_METRIC_QUANTITY_MAX = Decimal('9999999.999')


def _metric_quantity_fits(value: Decimal) -> Decimal:
    if value > _METRIC_QUANTITY_MAX:
        raise ServiceRejectionError(
            'unit_conversion_quantity_above_ceiling',
            ceiling=stated_quantity(_METRIC_QUANTITY_MAX),
        )
    return value


def _required_text(width: int) -> StringConstraints:
    return StringConstraints(strip_whitespace=True, min_length=1, max_length=width)


# On the write schemas only: a stored row is returned as it is. The widths are those
# of the ``unit_conversions`` columns.
_MetricQuantity = Annotated[Decimal, Field(gt=0), AfterValidator(_metric_quantity_fits)]
_IngredientKey = Annotated[str, _required_text(100)]
_IngredientName = Annotated[str, _required_text(200)]
_SourceUnit = Annotated[str, _required_text(50)]
_MetricUnit = Annotated[str, _required_text(10)]
_Category = Annotated[str, StringConstraints(strip_whitespace=True, max_length=50)]


class UnitConversionBase(BaseModel):
    ingredient_name: str = Field(min_length=1)
    source_unit: str = Field(min_length=1)
    metric_quantity: Decimal = Field(gt=0)
    metric_unit: str = Field(min_length=1)
    category: str = 'other'
    lang: str = 'en'


class UnitConversionCreate(UnitConversionBase):
    #: The canonical key, for a caller that has one (the AI import, an override of a
    #: system row); derived from the name when absent.
    ingredient_key: _IngredientKey | None = None
    ingredient_name: _IngredientName
    source_unit: _SourceUnit
    metric_quantity: _MetricQuantity
    metric_unit: _MetricUnit
    category: _Category = 'other'
    lang: str = Field('en', max_length=5)


class UnitConversionUpdate(BaseModel):
    """Every value sent follows the same rules as on create."""

    ingredient_key: _IngredientKey | None = None
    ingredient_name: _IngredientName | None = None
    source_unit: _SourceUnit | None = None
    metric_quantity: _MetricQuantity | None = None
    metric_unit: _MetricUnit | None = None
    category: _Category | None = None


class UnitConversionSchema(UnitConversionBase):
    model_config = ConfigDict(from_attributes=True)

    #: The canonical key the row is stored under.
    ingredient_key: str
    id: UUID
    organization_id: UUID | None = None
    is_system: bool

    @computed_field  # type: ignore[prop-decorator]
    @property
    def source_unit_symbol(self) -> str:
        """The catalogue symbol of the row's unit, whatever spelling it is stored in
        ("tablespoon" gives "tbsp"). Match a recipe line's unit on this field.
        """
        return canonical_unit_symbol(self.source_unit)
