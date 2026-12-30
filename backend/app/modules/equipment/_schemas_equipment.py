from datetime import date, datetime
from decimal import Decimal
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.core.exceptions import ServiceRejectionError
from app.core.module_sdk import RefusedRowsFile, UnitPrice
from app.schemas.item import Item
from app.schemas.pagination import PaginatedResponse

from ._schemas_dashboard import AttentionFilter
from ._serial import serial_of

# Alias for annotations inside a class that also has a field named ``date``:
# within that class body the name resolves to the field, not this type.
IsoDate = date


GoneHow = Literal['ISSUED', 'SCRAPPED', 'CONSUMED', 'DISPOSED', 'MISSING', 'NO_STOCK']


class EquipmentDeparture(BaseModel):
    """What took an asset that has no stock left."""

    how: GoneHow
    #: The warehouse document that took it, when one did.
    document_number: str | None = None
    at: datetime | None = None


class EquipmentAssetItem(Item):
    """Core Item payload extended with the equipment list columns.

    They stay out of the core Item schema, which serves every vertical.
    ``holder_kind`` says whether the holder is a person or a place.
    """

    location_name: str | None = None
    holder_name: str | None = None
    holder_kind: Literal['person', 'location'] | None = None
    #: Set on an asset with no stock left.
    gone: EquipmentDeparture | None = None

    @model_validator(mode='before')
    @classmethod
    def attach_list_columns(cls, data: Any) -> Any:
        """Add the values the core validator does not see.

        It copies only the ORM ``__dict__``, which holds neither properties nor
        the ``location_id`` synonym. The router sets the holder fields later.
        """
        if isinstance(data, BaseModel) or isinstance(data, dict):
            return data
        if hasattr(data, '__dict__'):
            d = data.__dict__.copy()
            d['location_id'] = getattr(data, 'location_id', None)
            d['location_name'] = getattr(data, 'location_name', None)
            d['image_url'] = getattr(data, 'image_url', None)
            # Older rows keep the number outside the core column.
            d['serial_number'] = serial_of(data)
            return d
        return data


class EquipmentAssetListResponse(PaginatedResponse[EquipmentAssetItem]):
    """Paginated response for GET /equipment/assets."""

    limit: int = 50
    offset: int = 0
    has_more: bool = False


class BulkEquipmentEntry(BaseModel):
    serial_number: str = Field(min_length=1, max_length=255)
    asset_tag: str | None = Field(None, max_length=255)


class BulkEquipmentCreate(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    category_id: UUID | None = None
    location_id: UUID
    brand: str | None = Field(None, max_length=255)
    description: str | None = None
    purchase_price: UnitPrice | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)
    entries: list[BulkEquipmentEntry] = Field(min_length=1, max_length=200)


class BulkEquipmentError(BaseModel):
    index: int
    serial_number: str
    error: str
    # The refusal's catalogue code, so a client can branch without the sentence.
    code: str | None = None


class BulkEquipmentResponse(BaseModel):
    created: int
    failed: int
    items: list[str]
    errors: list[BulkEquipmentError] = []


class ImportAnalyzeResult(BaseModel):
    headers: list[str]
    #: For a date field: a date-shaped column shows the day the import will store.
    preview_rows: list[dict[str, object]]
    #: For a text field, such as a serial or an asset tag: every cell as the file
    #: writes it.
    preview_rows_as_written: list[dict[str, object]]
    total_rows: int
    # Canonical field name → matched header; empty when nothing matched.
    suggested_mapping: dict[str, str] = Field(default_factory=dict)


class ImportExecuteResult(BaseModel):
    imported: int
    failed: int
    errors: list[dict[str, object]] = []
    # Every refused row, to correct and upload alone.
    refused_file: RefusedRowsFile | None = None
    # Duplicates: skipped (create_only) or updated (update mode).
    skipped: int = 0
    updated: int = 0
    # The first twenty serials skipped as duplicates, so the reader can find the
    # rows.
    skipped_serials: list[str] = []
    # What the import created on the way: places as paths, categories by name.
    created_locations: list[str] = []
    created_categories: list[str] = []


class AttachmentSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    item_id: UUID
    original_name: str
    file_type: str
    content_type: str
    size_bytes: int
    url: str
    uploaded_by: UUID
    created_at: datetime


class BulkEditRequest(BaseModel):
    item_ids: list[UUID] = Field(min_length=1, max_length=500)
    action: str = Field(pattern='^(change_status|change_location|assign_to)$')
    data: dict[str, Any] = Field(default_factory=dict)


class AssetFilter(BaseModel):
    """The asset list's filters, as the scope of a bulk action.

    The same filters ``GET /equipment/assets`` takes.
    """

    search: str | None = None
    category_id: UUID | None = None
    location_id: UUID | None = None
    status: str | None = None
    checked_out: bool = False
    hide_retired: bool = False
    attention: AttentionFilter | None = None


class BulkEditResult(BaseModel):
    updated: int
    errors: list[dict[str, str]] = []


class EquipmentModelSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    brand: str | None
    image_url: str | None
    description: str | None
    category_id: UUID | None
    category_name: str | None
    equipment_meta: dict[str, Any] = Field(default_factory=dict)


class EquipmentModelCreate(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    brand: str | None = Field(None, max_length=255)
    description: str | None = Field(None, max_length=500)
    image_url: str | None = Field(None, max_length=500)
    category_id: UUID | None = None
    equipment_meta: dict[str, Any] = Field(default_factory=dict)

    @field_validator('name')
    @classmethod
    def validate_name(cls, v: str) -> str:
        if '\x00' in v:
            raise ServiceRejectionError('text_has_a_null_character')
        return v


class EquipmentModelUpdate(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=255)
    brand: str | None = Field(None, max_length=255)
    description: str | None = Field(None, max_length=500)
    image_url: str | None = Field(None, max_length=500)
    category_id: UUID | None = None
    equipment_meta: dict[str, Any] | None = None


class MyAssetItem(BaseModel):
    assignment_id: UUID
    item_id: UUID
    item_name: str
    item_barcode: str | None
    category_name: str | None
    # Stable code, so the interface can translate the label; the name is the
    # English text stored at install time.
    category_code: str | None = None
    checked_out_at: datetime
    expected_return_at: datetime | None
    checkout_notes: str | None
    equipment_status: str | None
    warranty_until: date | None
    serial_number: str | None
    image_url: str | None
    # The model's picture, shown and labelled as such when the unit has none.
    model_image_url: str | None = None
    # The person the unit is with, or the place it stands in.
    holder_name: str | None = None
    holder_kind: Literal['person', 'location'] | None = None


class MyAssetHistoryItem(BaseModel):
    assignment_id: UUID
    item_id: UUID
    item_name: str
    checked_out_at: datetime
    checked_in_at: datetime | None
    checkin_condition: str | None


class EquipmentApprovalStatus(BaseModel):
    has_workflow: bool
    request_id: UUID | None
    status: str | None
    #: Whether an APPROVED request has already authorised a checkout; a spent one
    #: needs a new request.
    consumed: bool = False


class AssetValuation(BaseModel):
    item_id: str
    item_name: str
    serial_number: str | None
    purchase_price: Decimal | None
    book_value: Decimal
    depreciation_pct: Decimal
    useful_life_years: int
    is_depreciable: bool


class FleetValuationByCategory(BaseModel):
    # None for the assets filed under no category.
    category_name: str | None
    # Stable code, so the interface can translate the label; the name is the
    # English text stored at install time.
    category_code: str | None = None
    purchase_value: Decimal
    book_value: Decimal
    depreciation: Decimal
    asset_count: int
    # Of the counted assets, those with both a purchase date and a useful life:
    # the book and depreciation figures cover only these, and at zero the
    # interface shows none.
    depreciable_count: int = 0


class ApprovalActionResponse(BaseModel):
    request_id: str
    status: str


class CheckoutApprovalAsk(BaseModel):
    """The checkout an approval request asks for.

    The approval covers a checkout to this holder only; another holder needs a
    request of its own.
    """

    assigned_to_name: str = Field('', max_length=255)
    assignee_partner_id: UUID | None = None
    checkout_location_id: UUID | None = None
    expected_return_at: datetime | None = None


class EquipmentCheckoutTargetSummaryDTO(BaseModel):
    """What an approver needs to see about an equipment checkout.

    ``number`` carries the asset's name, because equipment has no document
    number. Who the asset goes to is in the request's own ``meta_data``.
    """

    id: UUID
    number: str
    serial_number: str | None = None

    model_config = ConfigDict(from_attributes=True)


class BulkRetireResult(BaseModel):
    retired: int
    errors: list[dict[str, str]] = []


class BulkArchiveResult(BaseModel):
    archived: int
    errors: list[dict[str, str]] = []


class BulkCheckinRequest(BaseModel):
    item_ids: list[UUID]
    checkin_condition: str | None = Field(None, pattern='^(GOOD|DAMAGED|NEEDS_REPAIR)$')
    checkin_notes: str | None = None
    # One place for the whole batch; empty sends each asset back to its own.
    return_location_id: UUID | None = None


class BulkCheckinResult(BaseModel):
    checked_in: int
    errors: list[dict[str, str]] = []


class BulkPurgeError(BaseModel):
    """One row a bulk purge refused, with the reason the caller can act on.

    ``code`` and ``blocks`` match the single-item purge's 409 envelope. Both are
    optional: a rejection that is not an interceptor veto may carry the message
    alone.
    """

    item_id: str
    error: str
    code: str | None = None
    blocks: list[dict[str, Any]] | None = None


class BulkPurgeResult(BaseModel):
    purged: int
    errors: list[BulkPurgeError] = []


class ValuationAssetWithoutStatus(BaseModel):
    id: UUID
    name: str


class FleetValuation(BaseModel):
    total_purchase_value: Decimal
    total_book_value: Decimal
    total_depreciation: Decimal
    by_category: list[FleetValuationByCategory]
    asset_count: int
    # Of the counted assets, those with both a purchase date and a useful life:
    # the book value and depreciation totals cover only these, and at zero the
    # interface shows purchase value alone.
    depreciable_count: int = 0
    # Assets left out of the totals, each counted once under the first reason that
    # applies: retired, no stock left, no purchase price, a currency other than
    # the organization's.
    excluded_count: int = 0
    excluded_retired_count: int = 0
    excluded_gone_count: int = 0
    excluded_unpriced_count: int = 0
    excluded_currency_count: int = 0
    # Counted assets whose status has not been recorded.
    no_status_count: int = 0
    no_status_assets: list[ValuationAssetWithoutStatus] = Field(default_factory=list)


class AssetTimelineEvent(BaseModel):
    """One entry of the asset timeline.

    Which fields are set depends on ``kind``: a handover names the holder, and a
    return also who checked it in; a maintenance entry carries the service
    record; a status change names the two states.
    """

    kind: Literal[
        'created',
        'checkout',
        'checkin',
        'maintenance',
        'status_changed',
        'record_changed',
        'attestation_disputed',
    ]
    # The event's identity: an assignment is both a checkout and a check-in, so
    # the kind prefixes the row's id.
    id: str | None = None
    # A maintenance entry is a plain day, ordered as the end of that day; midnight
    # would bury it under the day's other events.
    date: datetime | IsoDate
    actor: str | None = None
    holder_name: str | None = None
    # ``location`` for a deployment, which the card words differently.
    holder_kind: Literal['person', 'location'] | None = None
    holder_email: str | None = None
    operator_name: str | None = None
    issued_by_name: str | None = None
    expected_return_at: datetime | None = None
    condition: str | None = None
    notes: str | None = None
    maintenance_type: str | None = None
    title: str | None = None
    cost: Decimal | None = None
    currency: str | None = None
    description: str | None = None
    next_maintenance_at: IsoDate | None = None
    old_status: str | None = None
    new_status: str | None = None
    # ``record_changed`` only: the history row's action and what it wrote; the
    # interface words them.
    action: str | None = None
    changes: dict[str, Any] | None = None


class AssetTimelineResponse(BaseModel):
    events: list[AssetTimelineEvent]
