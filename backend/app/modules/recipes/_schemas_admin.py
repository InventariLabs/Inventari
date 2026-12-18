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
    """A tag's colour, or ``null`` for no colour at all.

    ``null`` is a value here, not a missing field: the tag manager has offered
    a "clear colour" button since it was written, and with ``color: str`` the
    only reply that button could ever get was a 422. The column has always
    been nullable — it was the API that refused.
    """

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


#: On the write schema only: a response answers a stored row as it is.
_Nutrient = Annotated[Decimal, Field(ge=0)]


class IngredientDefaultCreate(IngredientDefaultBase):
    """A row the form or the import writes.

    The same schema validates both doors. The name is what the row is keyed
    by, and the column holds 255 characters: a blank name normalizes to ''
    and matches every other nameless row, while a longer one fails the
    INSERT, as does a language code over 5 characters. A nutrition value is
    never negative. Refusing all of this here keeps the write away from the
    database. The response schema stays permissive, because rows written
    before these rules still have to be listed.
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
        """A name that folds to no key is a blank name.

        ``strip`` removes whitespace but leaves a zero-width space or a BOM,
        and the ASCII fold turns both into '': the row would be filed under
        the empty key every nameless row shares. A visible name the fold has
        no spelling for folds to '' too, and is refused for what it lacks.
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
    # Inferred EU 1169/2011 allergens for the ingredient name
    allergens: list[str] = []


class ImportDefaultsResult(BaseModel):
    """What an import did, row by row: a new ingredient, an override founded
    over a system row, an existing override changed, or nothing."""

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


# On the write schemas only: a response answers a stored row as it is. The
# widths are those of the ``unit_conversions`` columns.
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
    #: The display name is the key a person can type; a caller holding a
    #: canonical one (the AI import, an override of a system row) may still
    #: send it, and the service derives it from the name when this is absent.
    ingredient_key: _IngredientKey | None = None
    ingredient_name: _IngredientName
    source_unit: _SourceUnit
    metric_quantity: _MetricQuantity
    metric_unit: _MetricUnit
    category: _Category = 'other'
    lang: str = Field('en', max_length=5)


class UnitConversionUpdate(BaseModel):
    """An edit holds the create's rules for every value it sends."""

    ingredient_key: _IngredientKey | None = None
    ingredient_name: _IngredientName | None = None
    source_unit: _SourceUnit | None = None
    metric_quantity: _MetricQuantity | None = None
    metric_unit: _MetricUnit | None = None
    category: _Category | None = None


class UnitConversionSchema(UnitConversionBase):
    model_config = ConfigDict(from_attributes=True)

    #: The canonical key the row is stored under; the display name is what a
    #: person types and the service derives this from it when nobody sends one.
    ingredient_key: str
    id: UUID
    organization_id: UUID | None = None
    is_system: bool

    @computed_field  # type: ignore[prop-decorator]
    @property
    def source_unit_symbol(self) -> str:
        """The catalogue symbol this row's unit is, whatever spelling it holds.

        Rows seeded before the source unit was folded onto the catalogue
        symbol still say "tablespoon"; a recipe line's picker stores "tbsp".
        The client matches the two on this field, so the seeded table and an
        organization's own row offer the same unit without a migration of
        every row ever typed.
        """
        return canonical_unit_symbol(self.source_unit)
