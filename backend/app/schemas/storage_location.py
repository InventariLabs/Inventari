from __future__ import annotations

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.category import CategoryFieldDefinition
from app.schemas.storage_type import StorageType

# The LocationUsage values (app.models.storage_location.LocationUsage). Read-side only:
# a location a person creates is always ``internal``, and the system seeds the virtual
# ones. ``StorageLocationUpdate.usage`` takes one only to refuse a change.
StorageUsageLiteral = Literal[
    'internal',
    'customer',
    'inventory',
    'production',
]


class StorageLocationBase(BaseModel):
    name: str
    parent_id: UUID | None = None
    description: str | None = None
    location_details: str | None = None
    settings: dict[str, Any] | None = None
    # The ordering number walks follow (``StorageLocation.sequence``).
    sequence: int | None = Field(None, ge=0, le=999_999)


class StorageLocationCreate(StorageLocationBase):
    name: str = Field(max_length=100)
    location_type_id: UUID | None = None
    short_code_prefix: str | None = 'LOC'
    short_code: str | None = Field(None, max_length=100)
    context_tag: str | None = None
    behavior_mode: str | None = None
    context_schema: list[str] | None = None
    # Typed, so a definition with an unknown type or an empty key is refused on write.
    field_definitions: list[CategoryFieldDefinition] | None = None
    #: The partner the place stands at (``StorageLocation.partner_id``).
    partner_id: UUID | None = None


class StorageLocationUpdate(BaseModel):
    name: str | None = Field(None, max_length=100)
    parent_id: UUID | None = None
    description: str | None = None
    location_details: str | None = None
    settings: dict[str, Any] | None = None
    context_schema: list[str] | None = None
    field_definitions: list[CategoryFieldDefinition] | None = None
    short_code: str | None = Field(None, max_length=100)
    location_type_id: UUID | None = None
    sequence: int | None = Field(None, ge=0, le=999_999)
    #: The partner the place stands at; a named null takes the place back
    #: among the organization's own.
    partner_id: UUID | None = None
    # Accepted so the service can refuse, in a sentence, any value that differs from the
    # stored one. Undeclared, it would be dropped and the client answered "done".
    usage: StorageUsageLiteral | None = None
    # What a change of ``parent_id`` means, as on a reorg move
    # (``StorageReorgOperation.relocation``); ignored when the parent stays.
    relocation: Literal['physical', 'correction'] | None = None


class StorageLocation(StorageLocationBase):
    id: UUID
    organization_id: UUID
    location_type_id: UUID | None = None
    short_code: str | None = None
    created_at: datetime
    location_type: StorageType | None = None
    context_schema: list[str] = []
    behavior_mode: str = 'STOCK'
    field_definitions: list[CategoryFieldDefinition] = []
    context_tag: str | None = None
    usage: str = 'internal'  # LocationUsage value
    #: The partner the place names, and that partner's name.
    partner_id: UUID | None = None
    partner_name: str | None = None

    model_config = ConfigDict(from_attributes=True)


class ArchivedStorageLocation(StorageLocation):
    """One archived location, with the identity a restore needs.

    Two locations may share a name, so ``full_path`` tells them apart ("Server Room ›
    Shelf 1"). ``archived_at`` is read from the organization journal (``SOFT_DELETE`` /
    ``storage``), since archiving stores no date of its own; null for a row archived
    outside the API.
    """

    full_path: str | None = None
    archived_at: datetime | None = None


class InheritedTrackedField(BaseModel):
    """A tracked field a location takes from a location above it."""

    key: str
    from_id: UUID
    from_name: str


class InheritedFieldDefinition(CategoryFieldDefinition):
    """A custom field a location takes from a location above it."""

    from_id: UUID
    from_name: str


class StorageLocationSummary(BaseModel):
    id: UUID
    name: str
    description: str | None = None
    parent_id: UUID | None = None
    short_code: str | None = None
    sequence: int | None = None
    settings: dict[str, Any] | None = None
    location_type: StorageType | None = None
    context_schema: list[str] = []
    behavior_mode: str = 'STOCK'
    field_definitions: list[CategoryFieldDefinition] = []
    # The product fields the locations above this one set, whatever this location sets
    # itself. Nearest level first, each key once: the nearest level that sets it wins.
    inherited_context_schema: list[InheritedTrackedField] = []
    inherited_field_definitions: list[InheritedFieldDefinition] = []
    context_tag: str | None = None
    usage: str = 'internal'  # LocationUsage value
    #: The partner this place itself names — what its form edits.
    partner_id: UUID | None = None
    #: The partner the place stands at: its own, else the nearest place
    #: above that names one. What a list or a picker prints beside the name.
    at_partner_name: str | None = None
    items_count: int
    subtree_items_count: int = 0  # items here + in all descendants
    # Records of every module standing directly here, at home or put here by a module:
    # the number the deletion guard answers to, since the server refuses while any
    # stands here. Filled only when the other counts were narrowed (``module_scope``,
    # ``exclude_module_contexts``); zero otherwise, where items_count is the whole
    # truth.
    total_items_count: int = 0
    # Records of every module standing here or in any descendant: what a delete
    # confirmation names, since children are reparented and the whole subtree changes
    # its place. Filled on every listing, narrowed or not, from the full organization
    # tree; the single-location summary leaves it at the default.
    total_subtree_items_count: int = 0
    # The direct children, the only locations that move up one level when this one is
    # deleted: grandchildren stay under the parent that moved. Filled on every listing
    # from the full organization tree, so children the listing hides count too.
    direct_children_count: int = 0
    # How many of those direct children this listing shows. The rest are archived or
    # dropped by its module filter; the delete lifts them too, so the confirmation names
    # the difference.
    listed_children_count: int = 0
    expiring_soon_count: int  # items expiring within 7 days
    full_path: str | None = (
        None  # precomputed full hierarchy path, e.g. "Warehouse › Zone A › Shelf 1"
    )
    is_leaf: bool = (
        True  # True if no other storage has this as parent (i.e. can hold items)
    )

    model_config = ConfigDict(from_attributes=True)


class StorageLocationBreadcrumb(BaseModel):
    id: UUID
    name: str

    model_config = ConfigDict(from_attributes=True)


class StorageLocationNode(BaseModel):
    """Tree node — used by GET /locations/tree endpoint."""

    id: UUID
    name: str
    parent_id: UUID | None = None
    usage: str
    location_type_id: UUID | None = None
    short_code: str | None = None
    sequence: int | None = None
    context_tag: str | None = None
    #: The partner this place names; the places below it stand there too.
    partner_name: str | None = None
    items_count: int = 0
    subtree_items_count: int = 0  # items here + in all descendants
    #: The products behind those items, each once however many records or places
    #: hold it; None unless asked for.
    subtree_products_count: int | None = None
    # How many locations stand directly below. With ``depth`` the ``children`` may be
    # left out, and this says whether there is anything to open.
    children_count: int = 0
    children: list[StorageLocationNode] = []

    model_config = ConfigDict(from_attributes=True)


StorageLocationNode.model_rebuild()


class StorageCodeReprint(BaseModel):
    """A location whose sticker still carries the code it had before numbering."""

    id: UUID
    name: str
    path: str
    short_code: str | None = None
    #: The code on the sticker now on the shelf. It keeps scanning: it stays
    #: as a pool label aimed at this location.
    old_code: str


class StorageCodes(BaseModel):
    """How a warehouse makes its location codes, and what waits to be relabelled."""

    warehouse_id: UUID
    #: The template in force: the warehouse's own, else its profile's.
    template: str
    #: True when the template follows the tree (``A-02-01``), False for a
    #: random prefix (``LOC-7KQ2``).
    is_tree: bool
    #: Whether the warehouse names a template of its own.
    stored: bool
    #: The profile's template, the one a warehouse naming none follows.
    default_template: str
    reprint: list[StorageCodeReprint] = []


class StorageCodeTemplateUpdate(BaseModel):
    """A warehouse's code template; empty or null to follow the profile again."""

    template: str | None = Field(default=None, max_length=100)


class StorageNumberRequest(BaseModel):
    #: False numbers what has no shelf code yet and keeps the rest; True
    #: numbers every family afresh in walk order.
    renumber: bool = False


class StorageCodeChange(BaseModel):
    id: UUID
    name: str
    old_code: str | None = None
    new_code: str


class StorageNumberResponse(BaseModel):
    changes: list[StorageCodeChange]
    codes: StorageCodes


class StorageReprintedRequest(BaseModel):
    """Locations whose new sticker is on the shelf now."""

    location_ids: list[UUID] = Field(min_length=1, max_length=1000)


class StorageTypeInlineCreate(BaseModel):
    """Storage type passed inline — created atomically within StorageHierarchyCreate."""

    name: str = Field(max_length=100)
    type_code: str = ''
    icon: str = 'Package'
    behavior_mode: str = 'STOCK'
    context_schema: list[str] = []
    field_definitions: list[CategoryFieldDefinition] = []


class StorageHierarchyStep(BaseModel):
    """One node of a location chain: an existing one, or one to create.

    ``id`` names a node that already exists. ``name`` resolves to the child
    of the previous step that carries it, and creates it when there is none.
    """

    id: UUID | None = None
    name: str | None = Field(None, max_length=100)


class StorageHierarchyCreate(BaseModel):
    """Atomically create a chain of locations of any length (ADR-018).

    ``steps`` walks downwards from ``parent_id``; every field below it describes the
    last step. To finish higher up, send a shorter chain, not a null name.
    """

    # The node the chain hangs under. Omitted: the first named step becomes a root.
    parent_id: UUID | None = None
    steps: list[StorageHierarchyStep] = Field(min_length=1)

    # Everything below applies to the node the last step lands on.
    description: str | None = None
    short_code: str | None = Field(None, max_length=100)

    # Tracking fields the user chose; the wizard sends these instead of a location type.
    context_schema: list[str] = []
    field_definitions: list[CategoryFieldDefinition] = []

    # Legacy: still accepted for API compat (e.g. StoragesPage type editor)
    location_type_id: UUID | None = None
    location_type: StorageTypeInlineCreate | None = None

    # Module scoping — e.g. 'equipment', 'food'; NULL = universal
    context_tag: str | None = None


class StorageArchiveRequest(BaseModel):
    """Body of the request to move a location's content and close it.

    ``move_items_to`` is required when the location itself holds items; they are
    relocated in the same operation. The locations inside stay active and keep their own
    stock.
    """

    move_items_to: UUID | None = None


class StorageReorgOperation(BaseModel):
    """Single operation in a storage reorganization batch.

    ``parent_id`` accepts an existing location UUID, a ``temporary_id``
    defined by an earlier ``create`` in the same batch, or ``None`` (root).
    """

    op: Literal['delete', 'create', 'move']
    id: UUID | None = None  # delete/move target
    temporary_id: str | None = None  # create key, referenced by later ops
    name: str | None = Field(None, max_length=100)  # create
    parent_id: str | None = None  # move/create target (UUID | temp key | None)
    # What a move of a location holding stock means. ``physical``: it was carried there
    # with everything in it, recorded as a relocation with a movement per product.
    # ``correction`` or None: the tree was wrong, the stock was always there, and only
    # the journal hears of it.
    relocation: Literal['physical', 'correction'] | None = None


class StorageReorgRequest(BaseModel):
    operations: list[StorageReorgOperation] = []
    # Validate the batch and say what each move would carry, writing nothing:
    # what the confirmation shows before the person moving chooses.
    dry_run: bool = False


class StorageMoveScope(BaseModel):
    """What one move of a batch carries with it, read on the batch's final tree."""

    index: int
    id: UUID
    name: str
    #: Locations below the moved one, at any depth.
    locations_inside: int
    #: Distinct products holding stock in the moved location and below it.
    products: int
    #: The parent's full path, "Main Warehouse / Zone A"; None for the top level.
    from_path: str | None = None
    to_path: str | None = None
    #: The top-level location above it is another one after the move.
    warehouse_changes: bool


class StorageReorgRejection(BaseModel):
    """One rejected operation with its position in the batch and the reason."""

    index: int
    op: str
    temporary_id: str | None = None
    reason: str


class StorageReorgResponse(BaseModel):
    applied: bool
    created: dict[str, UUID] = {}
    rejections: list[StorageReorgRejection] = []
    #: Filled by a dry run: one entry per move operation.
    moves: list[StorageMoveScope] = []
