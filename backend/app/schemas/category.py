from typing import Any, ClassVar, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.core.exceptions import ServiceRejectionError
from app.schemas.validators import RemovalStrategy

# Closed set, mirrored in the frontend's ``FieldDefinition`` type: keep in sync.
# ``file`` is a file reference, ``money`` is ``{amount, currency}``, ``multi-select`` is
# a list of strings.
FieldType = Literal[
    'text',
    'number',
    'date',
    'select',
    'boolean',
    'textarea',
    'file',
    'money',
    'multi-select',
]


# Types that require a non-empty ``options`` list.
_OPTIONS_REQUIRED_TYPES: frozenset[str] = frozenset({'select', 'multi-select'})


class CategoryFieldDefinition(BaseModel):
    """A custom field definition on a category, as read.

    Lenient on purpose: stored rows may predate the write rules, such as a ``select``
    with empty ``options`` or a definition without ``type`` (hence its default).
    :class:`FieldDefinitionCreate` enforces them on write.
    """

    # The closed set, for callers that iterate it. Not named ``FieldType``: that would
    # shadow the alias Pydantic reads for the annotation below.
    FIELD_TYPES: ClassVar[tuple[str, ...]] = (
        'text',
        'number',
        'date',
        'select',
        'boolean',
        'textarea',
        'file',
        'money',
        'multi-select',
    )

    key: str = Field(min_length=1)
    type: FieldType = 'text'
    label: str | None = None
    options: list[str] | None = None
    # A fully-qualified i18n key per option, for ``select``/``multi-select``, so a
    # module points at its own words (``equipment:status.*``). An option missing here is
    # the user's own word, rendered verbatim.
    options_i18n: dict[str, str] | None = None
    required: bool = False
    default: str | int | float | bool | None = None
    is_system: bool = False
    visible: bool = True
    # Only for ``money``; the organization's currency is the fallback. A plain string,
    # so a new ISO 4217 code needs no schema change: ``validate_field_value`` checks the
    # 3-letter shape.
    default_currency: str | None = None
    model_config = ConfigDict(extra='allow')


class FieldDefinitionCreate(CategoryFieldDefinition):
    """The write shape, which enforces the per-type rules.

    Stored rows that predate them still read through the lenient
    :class:`CategoryFieldDefinition`.
    """

    @model_validator(mode='after')
    def _validate_type_specific_requirements(self) -> 'FieldDefinitionCreate':
        if self.type in _OPTIONS_REQUIRED_TYPES:
            opts = self.options or []
            if not opts:
                raise ServiceRejectionError(
                    'field_options_required', type=str(self.type)
                )
        return self


class CategoryBase(BaseModel):
    name: str
    code: str | None = None
    context_tag: str | None = (
        None  # Neutral context label (e.g. 'cold_storage', 'equipment', 'media')
    )
    # The organization's own label for filter grouping, not a code: stored verbatim.
    # ``max_length`` mirrors the String(50) column, so a longer one is a 422, not a DB
    # error.
    group_label: str | None = Field(default=None, max_length=50)
    icon: str | None = None
    # Both optional: NULL leaves the frontend to resolve them by cascade.
    emoji: str | None = None
    color: str | None = None
    sort_order: int | None = 0
    #: The removal strategy a product minted under this category starts with.
    default_removal_strategy: RemovalStrategy | None = None
    meta_data: dict[str, Any] | None = None
    # Strict on write; ``Category`` narrows this to the lenient read shape.
    field_definitions: list[FieldDefinitionCreate] | None = []
    organization_id: UUID | None = None
    is_active: bool = True


class CategoryCreate(CategoryBase):
    pass


class CategoryUpdate(BaseModel):
    name: str | None = None
    context_tag: str | None = None
    group_label: str | None = Field(default=None, max_length=50)
    icon: str | None = None
    emoji: str | None = None
    color: str | None = None
    sort_order: int | None = None
    default_removal_strategy: RemovalStrategy | None = None
    meta_data: dict[str, Any] | None = None
    is_active: bool | None = None
    field_definitions: list[FieldDefinitionCreate] | None = None


class CategoryGroupRename(BaseModel):
    """Rename the group every category in it carries, or take it away.

    A null or blank ``new_name`` leaves those categories ungrouped.
    """

    current_name: str = Field(min_length=1, max_length=50)
    new_name: str | None = Field(default=None, max_length=50)
    category_ids: list[UUID] | None = Field(
        default=None,
        max_length=1000,
        description='Act on exactly these categories instead of every one '
        'carrying `current_name` — how a removed group is put back.',
    )


class CategoryGroupRenameResult(BaseModel):
    updated: int
    category_ids: list[UUID]


class Category(CategoryBase):
    id: UUID

    # The lenient read shape, so stored rows with empty ``options`` still serialize.
    # mypy reports the covariance; the difference from the write schemas is intended.
    field_definitions: list[CategoryFieldDefinition] | None = []  # type: ignore[assignment]
    model_config = ConfigDict(from_attributes=True)
