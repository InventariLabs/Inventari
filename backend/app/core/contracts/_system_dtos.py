from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime
from enum import StrEnum
from typing import Any
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    ValidationInfo,
    field_validator,
)


class AnnouncementDTO(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    title: str
    content: str
    type: str = 'info'
    active_from: datetime
    active_until: datetime | None = None
    is_active: bool = True
    created_at: datetime
    created_by: UUID | None = None


_ALLOWED_ANNOUNCEMENT_TYPES = frozenset({'info', 'warning', 'critical', 'downtime'})


class AnnouncementCreateDTO(BaseModel):
    """Input DTO for CoreAnnouncementsAPI.create — mirrors AnnouncementCreate fields.

    ``type`` is a ``str`` because contracts may not import the internal enum; it is
    validated against the allowed set.
    """

    title: str
    content: str
    type: str = 'info'
    active_until: datetime | None = None

    @field_validator('type')
    @classmethod
    def validate_type(cls, v: str) -> str:
        from app.core.exceptions import ServiceRejectionError

        if v not in _ALLOWED_ANNOUNCEMENT_TYPES:
            raise ServiceRejectionError(
                'announcement_type_invalid',
                allowed=', '.join(sorted(_ALLOWED_ANNOUNCEMENT_TYPES)),
            )
        return v


class NotificationDTO(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    user_id: UUID
    title: str
    content: str
    type: str = 'info'
    is_read: bool = False
    created_at: datetime
    link: str | None = None
    meta_data: dict[str, Any] | None = None


class NotificationDedupKey(BaseModel):
    """Natural key for deduplicating periodic alert notifications.

    Identifies one logical alert — which reference (item, assignment…) of which
    notification type — so a periodic worker can look for an unread copy before
    inserting another.
    """

    model_config = ConfigDict(frozen=True)

    meta_type: str
    ref_key: str
    ref_id: str


class StorageTypeDTO(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    organization_id: UUID | None = None
    name: str
    type_code: str
    behavior_mode: str = 'STOCK'
    context_schema: list[str] = Field(default_factory=list)
    field_definitions: list[dict[str, Any]] = Field(default_factory=list)
    icon: str | None = None
    is_system: bool = False
    created_by: UUID | None = None
    default_settings: dict[str, Any] | None = None


class LabelPoolDTO(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    short_code: str
    is_assigned: bool = False
    assigned_at: datetime | None = None
    item_id: UUID | None = None
    organization_id: UUID
    label_type: str = 'GENERIC'
    description: str | None = None
    target_location_id: UUID | None = None
    created_at: datetime
    printed_at: datetime | None = None
    scan_count: int = 0
    context_tag: str | None = None
    is_item_deleted: bool | None = None
    assigned_item_name: str | None = None
    assigned_item_quantity: float | None = None
    assigned_item_unit: str | None = None
    assigned_item_context_tag: str | None = None
    #: The assigned product's expiry, for the caption printed when nothing was typed for
    #: the label.
    assigned_item_expiry: date | None = None


class LabelPoolCreateDTO(BaseModel):
    """Input DTO for CoreLabelsAPI.generate_pool — mirrors LabelPoolCreate fields."""

    count: int = Field(50, ge=1, le=500, description='Number of labels to generate')
    prefix: str = Field(
        'STM',
        min_length=1,
        max_length=5,
        pattern=r'^[A-Za-z0-9]+$',
        description='Alphanumeric prefix for the short code (1-5 chars, e.g. STM, A, B12)',
    )
    label_type: str = 'GENERIC'
    description: str | None = None
    target_location_id: UUID | None = None
    context_tag: str | None = None


class LabelCodeItemDTO(BaseModel):
    """Input DTO for CoreLabelsAPI.create_from_codes — mirrors LabelCodeItem."""

    short_code: str = Field(min_length=1, max_length=20)
    description: str | None = None


class UserDTO(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    email: str
    full_name: str | None = None
    role: str = 'user'
    organization_id: UUID | None = None
    is_active: bool = True
    is_blocked: bool = False
    is_superuser: bool = False
    preferred_language: str | None = None
    created_at: datetime | None = None
    #: An AI agent's or an automation's account: no mailbox, no sign-in.
    is_assistant: bool = False


class ItemAttachmentDTO(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    item_id: UUID
    file_path: str
    file_name: str
    file_type: str
    file_size: int = 0
    created_at: datetime


class AuditLogDTO(BaseModel):
    """Immutable audit-trail entry (SOX / GDPR compliance)."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    organization_id: UUID
    user_id: UUID | None = None
    #: Who acted, as a label: a person's e-mail, an assistant's marked name.
    user_email: str | None = None
    action: str
    target_type: str
    target_id: UUID
    snapshot: dict[str, Any] | None = None
    reason: str | None = None
    meta_data: dict[str, Any] | None = None
    created_at: datetime


class AuditAction(StrEnum):
    """Canonical audit-action verbs.

    Declared here because ``app/core/public_api/`` may not import ``app.models``;
    ``app.models.audit_log`` re-exports it.
    """

    CREATE = 'CREATE'
    UPDATE = 'UPDATE'
    QUANTITY_CHANGE = 'QUANTITY_CHANGE'
    MOVE = 'MOVE'
    USE = 'USE'
    DISPOSE = 'DISPOSE'
    RESTORE = 'RESTORE'
    SOFT_DELETE = 'SOFT_DELETE'
    PURGE = 'PURGE'
    HARD_DELETE = 'HARD_DELETE'
    #: A file was imported; the records it wrote have entries of their own.
    IMPORT = 'IMPORT'
    #: A prepared file holding the organization's data was fetched.
    DOWNLOAD = 'DOWNLOAD'


class AuditTargetType(StrEnum):
    """What an audit entry is about, and what earns one.

    A ``StrEnum``, interchangeable with the plain strings some call sites pass. The
    screen's filter is built from the types the log actually holds, not from this list.

    **What belongs in the organization log:**

    - *Stock* — what there is and how much: quantities, moves, consumption,
      the closing of a count.
    - *Catalogue* — the definitions everything else is written against:
      products, categories, locations, templates, product profiles.
    - *Access* — who may do any of it: members, invitations, API keys,
      modules, organization settings.
    - *Custody* — who holds a thing, where it is, whether it is fit to use.
    - **Every irreversible deletion**, whatever the kind: the record that
      would have explained it is gone.

    **What does not belong:** somebody's own working note (a recipe, a meal plan, a
    shopping list), which would bury the rest in noise. Only its deletion is logged.

    **The line against item history.** This log answers "what happened in this
    organization": one row per act, legible without opening the record. Item history
    answers "what happened to this thing": the full sequence for one record, small
    movements included. A quantity change earns a row in both.
    """

    # Records
    ITEM = 'item'
    #: One file import, named by its file.
    IMPORT = 'import'
    DOCUMENT = 'document'
    PURCHASE_ORDER = 'purchase_order'
    STORAGE = 'storage'
    CATEGORY = 'category'
    STOCK_TAKE = 'stock_take'
    INVENTORY_PERIOD = 'inventory_period'
    APPROVAL_REQUEST = 'approval_request'
    MAKER_PRODUCTION_ORDER = 'maker_production_order'
    #: A *production* recipe — the formula that decides what a run takes off the shelf
    #: and at what cost. The run reads it live at completion, so an edit changes what an
    #: open order will consume: catalogue, not the working note ``RECIPE`` below is.
    MAKER_RECIPE = 'maker_recipe'
    # An equipment model is the same row as a product template and is logged under this
    # word too, whichever screen was open.
    PRODUCT_TEMPLATE = 'product_template'
    #: Historical: nothing writes it any more, but immutable journals hold it, so the
    #: word has to stay readable.
    EQUIPMENT_MODEL = 'equipment_model'
    DOCUMENT_TEMPLATE = 'document_template'
    # The rule a recurring count follows, not a count: a schedule's id answers no lookup
    # on the stock takes.
    CYCLE_COUNT_SCHEDULE = 'cycle_count_schedule'
    #: A To do task's overlay: who a derived task was given to, or a task typed in by
    #: hand. The task list itself is read from other records.
    WORK_ITEM = 'work_item'
    #: A supplier or customer.
    PARTNER = 'partner'
    #: A printed code and what it is stuck on: binding, freeing and deleting one change
    #: what a scan answers. Printing a blank sheet writes nothing here.
    LABEL = 'label'

    #: A customer's private link to the order page, filed under the customer.
    ORDER_LINK = 'order_link'

    # Working notes: only the deletion is logged. No other table holds a copy
    # afterwards, so the name travels in the snapshot.
    RECIPE = 'recipe'
    MEAL_PLAN = 'meal_plan'
    RECIPE_COLLECTION = 'recipe_collection'
    SHOPPING_LIST = 'shopping_list'

    # Custody
    #: Whether a batch is fit to use: held or released.
    STOCK_LOT = 'stock_lot'
    EQUIPMENT_ASSIGNMENT = 'equipment_assignment'
    EQUIPMENT_ASSET = 'equipment_asset'
    EQUIPMENT_MAINTENANCE = 'equipment_maintenance'
    EQUIPMENT_ATTESTATION = 'equipment_attestation'
    # The rule a recurring inspection follows, which decides when an asset is due.
    EQUIPMENT_INSPECTION_PLAN = 'equipment_inspection_plan'

    # Lending
    #: A promise of equipment for a window, the block that keeps a unit off the
    #: calendar, and the hours a model or category needs around a booking.
    RENTAL_BOOKING = 'rental_booking'
    RENTAL_KIT = 'rental_kit'
    RENTAL_BLOCK = 'rental_block'
    RENTAL_BUFFER_RULE = 'rental_buffer_rule'
    RENTAL_PRICE_RULE = 'rental_price_rule'
    RENTAL_TERMS = 'rental_terms'
    #: What the customer page shows, and what a stranger asked through it.
    RENTAL_CATALOGUE = 'rental_catalogue'
    RENTAL_REQUEST = 'rental_request'

    # Selling
    #: A customer's order or offer, the prices and price lists a customer is charged by,
    #: a customer's terms, and where goods are dispatched from.
    SALES_ORDER = 'sales_order'
    SALES_PRICE = 'sales_price'
    SALES_PRICE_LIST = 'sales_price_list'
    SALES_TERMS = 'sales_terms'
    SALES_SETTINGS = 'sales_settings'

    # Administration
    #: The copy of all the organization's data: asked for and downloaded.
    DATA_EXPORT = 'data_export'
    API_KEY = 'api_key'
    #: A channel organization data leaves by. The endpoint's delivery history is deleted
    #: with it, so the journal is the only lasting trace of who opened one and where it
    #: pointed.
    WEBHOOK_ENDPOINT = 'webhook_endpoint'
    ORG_MEMBER = 'org_member'
    #: A named bundle of permissions. The holder of `system:config:write` can write one
    #: and then hand it to themselves (docs/subsystems/ROLES.md); the journal is what
    #: tells that act from ordinary delegation.
    ROLE = 'role'
    INVITATION = 'invitation'
    MODULE = 'module'
    ORGANIZATION = 'organization'
    #: Where organization data is sent and with whose key. Which purpose uses which
    #: connection is an ``ORGANIZATION`` update.
    AI_CONNECTION = 'ai_connection'
    #: Who vouches for the people signing in, and whether passwords still work.
    SIGN_IN_PROVIDER = 'sign_in_provider'
    PRODUCT_PROFILE = 'product_profile'


class ItemAction(StrEnum):
    """Canonical item-history action verbs.

    Declared here because the public CoreAPI may not import ``app.models``;
    ``app.models.item_history`` re-exports it.
    """

    CREATED = 'CREATED'
    UPDATED = 'UPDATED'
    MOVED = 'MOVED'
    USED = 'USED'
    DISPOSED = 'DISPOSED'
    QUANTITY_CHANGED = 'QUANTITY_CHANGED'
    RESTORED = 'RESTORED'
    DELETED = 'DELETED'
    STATUS_CHANGED = 'STATUS_CHANGED'  # General lifecycle status change
    #: A record that arrived by scanning, and a delivery added by scanning an existing
    #: product's barcode.
    CREATED_VIA_SCAN = 'CREATED_VIA_SCAN'
    QUANTITY_INCREASED_VIA_SCAN = 'QUANTITY_INCREASED_VIA_SCAN'
    #: A package was opened: the record is the opened unit, split off from the sealed
    #: ones when it held several.
    OPENED = 'OPENED'


class RoleDTO(BaseModel):
    """Named bundle of permissions assignable to a user."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    organization_id: UUID | None = None
    name: str
    permissions: list[str] = Field(default_factory=list)
    is_system: bool = False
    created_at: datetime | None = None
    #: How many people hold this role; one that is held cannot be deleted.
    member_count: int = 0


class RoleHolderDTO(BaseModel):
    """Somebody who holds a role — enough to name them, and nothing more."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    email: str
    full_name: str | None = None
    #: An assistant's ``email`` is a placeholder; do not show it.
    is_assistant: bool = False


class SystemPermission(StrEnum):
    """Granular permissions for modules and core functionality."""

    # Inventory
    ITEMS_READ = 'items:read'
    ITEMS_WRITE = 'items:write'
    ITEMS_DELETE = 'items:delete'
    ITEMS_PURGE = 'items:purge'

    # Categories
    CATEGORIES_READ = 'categories:read'
    CATEGORIES_WRITE = 'categories:write'

    # The members keep the table's word, the keys are the contract.
    STORAGES_READ = 'locations:read'
    STORAGES_WRITE = 'locations:write'

    # Partners are a Core register, so the keys live here, not in a manifest.
    PARTNERS_READ = 'partners:read'
    PARTNERS_WRITE = 'partners:write'

    # Organization
    ORG_READ = 'org:read'
    ORG_SETTINGS_WRITE = 'org:settings:write'
    ORG_MEMBERS_WRITE = 'org:members:write'

    # Admin
    ADMIN_ACCESS = 'admin:access'
    SYSTEM_CONFIG_WRITE = 'system:config:write'


# --- What an API key carries -------------------------------------------------
#
# Every key carries its own permission list, chosen when it is issued from what its
# creator holds.

#: What a migration gave the keys that existed before keys had lists of their own.
API_KEY_PERMISSIONS: frozenset[SystemPermission] = frozenset(
    {
        SystemPermission.ITEMS_READ,
        SystemPermission.ITEMS_WRITE,
        SystemPermission.CATEGORIES_READ,
        SystemPermission.STORAGES_READ,
        SystemPermission.ORG_READ,
    }
)

#: The list a new key gets when its creator names none, and the ticks the issuing dialog
#: opens with: read only. `org:read` is left out because it returns every member's name,
#: e-mail and role.
API_KEY_DEFAULT_PERMISSIONS: frozenset[SystemPermission] = frozenset(
    {
        SystemPermission.ITEMS_READ,
        SystemPermission.CATEGORIES_READ,
        SystemPermission.STORAGES_READ,
    }
)

# Never on a key, whoever issues it: an automation does not administer the organization.
# `org:settings:write` opens the AI connections and the API key register itself, where a
# key could mint its own successors. The admin areas are also closed to a key by its
# role.
API_KEY_WITHHELD_PERMISSIONS: frozenset[SystemPermission] = frozenset(
    {
        SystemPermission.ORG_SETTINGS_WRITE,
        SystemPermission.ORG_MEMBERS_WRITE,
        SystemPermission.ADMIN_ACCESS,
        SystemPermission.SYSTEM_CONFIG_WRITE,
    }
)

# --- What an assistant may hold ----------------------------------------------
#
# An assistant is an account an AI agent or an automation acts through. This is a list
# of what is allowed, not of what is forbidden: a permission nobody has judged, an
# outside module's included, is refused until it is added. Left out on purpose: deciding
# approvals and the other sign-offs, running a module's settings, purging, and
# administration.
ASSISTANT_ALLOWED_PERMISSIONS: frozenset[str] = frozenset(
    {
        'items:read',
        'items:write',
        'items:delete',
        'categories:read',
        'categories:write',
        'locations:read',
        'locations:write',
        'partners:read',
        'partners:write',
        'org:read',
        'approvals:read',
        'approvals:write',
        'equipment:read',
        'equipment:write',
        'example_widgets:read',
        'example_widgets:write',
        'maker:read',
        'maker:write',
        'mcp_server:use',
        'printing:agent',
        'purchase_orders:read',
        'purchase_orders:write',
        'recipes:read',
        'recipes:write',
        'recipes:consume',
        'rentals:read',
        'rentals:write',
        'sales:read',
        'sales:write',
        'sales:margin',
        'sales:invoicing',
        'shopping_lists:read',
        'shopping_lists:write',
        'stats:read',
        'stock_takes:read',
        'stock_takes:write',
        'vision:extract',
        'warehouse:read',
        'warehouse:write',
    }
)

#: The built-in levels an assistant may be given. The others approve.
ASSISTANT_LEVELS: tuple[str, ...] = ('viewer', 'user')

#: A key's own header. It is accepted as `Authorization: Bearer <key>` too.
API_KEY_HEADER = 'X-API-Key'

#: How every key begins: the generator writes it, and the rate limiter and sign-in
#: tell a key in the Bearer form from a session token by it.
API_KEY_PREFIX = 'inv_live_'


@dataclass(frozen=True)
class UserProfileDTO:
    """User profile DTO for module consumers.

    ``app.core.public_api.users`` re-exports it.
    """

    id: UUID
    email: str
    full_name: str | None
    role: str
    organization_id: UUID | None
    preferred_language: str
    #: When the password was last replaced, so an older credential can be refused.
    credentials_changed_at: datetime | None = None


# ── AI Connections ────────────────────────────────────────────────────
#
# These mirror app.schemas.ai_connection, with plain ``str`` for provider and
# capabilities so modules need no enum import.


class AiConnectionDTO(BaseModel):
    """Read shape for AI connections — mirrors AiConnectionSchema."""

    id: UUID
    name: str
    provider: str
    api_key: str
    api_base_url: str
    model_name: str
    temperature: float | None = None
    max_tokens: int | None = None
    top_p: float | None = None
    capabilities: list[str] = Field(default_factory=list)
    #: What the connection test found, per capability: ``{"vision": {"ok": false, "at":
    #: "…", "purpose": "vision.extract"}}``. ``capabilities`` above is only the claim.
    #: Absent means never tested.
    capability_checks: dict[str, dict[str, Any]] = Field(default_factory=dict)
    created_at: datetime
    updated_at: datetime


class AiPurposeDTO(BaseModel):
    """Read shape for AI purposes — mirrors AiPurposeSchema.

    ``bound_connection_id`` is the organization's choice, ``usable`` whether the purpose
    will actually run. ``server_default`` says whether the server's own default model
    would serve the purpose with nothing chosen.
    """

    key: str
    capability: str
    label_key: str
    description_key: str
    owner_module: str
    bound_connection_id: UUID | None = None
    usable: bool = False
    server_default: bool = False


class AiConnectionCreateDTO(BaseModel):
    """Input DTO for CoreAIConnectionsAPI.create — mirrors AiConnectionCreate.

    ``provider`` is a ``str``, validated against the known provider values.
    """

    name: str = Field(min_length=1, max_length=255)
    provider: str
    api_key: str | None = None
    api_base_url: str = ''
    model_name: str = ''
    temperature: float | None = Field(default=None, ge=0.0, le=2.0)
    max_tokens: int | None = Field(default=None, ge=1)
    top_p: float | None = Field(default=None, ge=0.0, le=1.0)
    capabilities: list[str] = Field(default_factory=list)

    @field_validator('api_base_url')
    @classmethod
    def _base_url_required_where_the_client_builds_the_url(
        cls, value: str, info: ValidationInfo
    ) -> str:
        """Refuse an empty base URL for an OpenAI-compatible provider.

        Its client builds the request URL from this field, so the first call would fail
        with a transport error that never names the cause. Providers reached through an
        SDK (anthropic, google) may leave it blank.

        A field validator, so the error's ``loc`` names ``api_base_url``; ``provider``
        sits earlier in the model, so ``info.data`` has it. The imports stay lazy:
        contracts stay import-light.
        """
        from app.core.exceptions import ServiceRejectionError
        from app.core.llm.enums import LlmProtocol, protocol_for

        provider = info.data.get('provider')
        if provider is None:
            return value
        if (
            protocol_for(provider) is LlmProtocol.OPENAI_COMPATIBLE
            and not value.strip()
        ):
            raise ServiceRejectionError('llm_base_url_required_for_http_provider')
        return value

    @field_validator('api_base_url', 'model_name', mode='before')
    @classmethod
    def _empty_means_unset(cls, value: object) -> object:
        """Read a form's null as "left empty", not as a type error."""
        return '' if value is None else value

    @field_validator('provider')
    @classmethod
    def validate_provider(cls, v: str) -> str:
        from app.core.exceptions import ServiceRejectionError
        from app.core.llm.enums import LlmProvider

        valid = {p.value for p in LlmProvider}
        if v not in valid:
            raise ServiceRejectionError(
                'ai_provider_invalid', allowed=', '.join(sorted(valid))
            )
        return v


class AiConnectionUpdateDTO(BaseModel):
    """Input DTO for CoreAIConnectionsAPI.update — mirrors AiConnectionUpdate.

    All fields optional (PATCH semantics). ``api_key`` accepts
    ``MASKED_VALUE`` to mean "do not change".
    """

    name: str | None = Field(default=None, min_length=1, max_length=255)
    api_key: str | None = None
    api_base_url: str | None = None
    model_name: str | None = None
    temperature: float | None = Field(default=None, ge=0.0, le=2.0)
    max_tokens: int | None = Field(default=None, ge=1)
    top_p: float | None = Field(default=None, ge=0.0, le=1.0)
    capabilities: list[str] | None = None
