from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Any, Literal, Self
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    ValidationInfo,
    field_validator,
    model_validator,
)

from app.core.contracts import UomInfoDTO
from app.core.exceptions import ServiceRejectionError
from app.core.module_sdk import (
    PRICE_MAX,
    PRICE_SCALE,
    QUANTITY_MAX,
    PaginatedResponse,
    stated_quantity,
)

from ._schemas_import import (  # noqa: F401
    DocumentImportAnalyzeResponse,
    DocumentImportErrorResponse,
    DocumentImportLineResponse,
    DocumentImportLinesResponse,
    ImportPreviewRow,
    ImportPreviewValue,
    OpeningStockImportResponse,
    PartnerContext,
    ProductSearchResult,
    QuickCreateStub,
    ScannedGoods,
    TypedProductCode,
)
from ._schemas_profile import (  # noqa: F401
    DocumentProfileSchema,
    DocumentProfileUpdate,
    PickOrderStrategySchema,
)
from ._schemas_register import (  # noqa: F401
    DocumentTypeConfigCreate,
    DocumentTypeConfigOut,
    DocumentTypeConfigUpdate,
    InventoryPeriodCreate,
    InventoryPeriodSchema,
    OpenDocumentInPeriod,
    OpenDocumentsInPeriod,
    RegisterCurrencyTotal,
    RegisterDirectionTotal,
    RegisterDocumentRow,
    RegisterGroup,
    RegisterResponse,
    RegisterSummary,
)

# Re-export extracted schemas for backward compatibility.
from ._schemas_work_items import WorkItemsSection
from .models import (
    FREE_TEXT_REASON_CODE,
    CorrectionReasonCode,
    DocumentDiscrepancyCode,
    DocumentLineStatus,
    DocumentStatus,
    DocumentType,
    ExtraCostAllocation,
    ExtraCostKind,
    ReturnReasonCode,
    ScrapReasonCode,
)
from .shipment_schemas import DocumentShipmentSchema, ShipmentCreate


class PartnerSnapshot(BaseModel):
    name: str | None = None
    code: str | None = None
    tax_id: str | None = None
    address: str | dict[str, str | None] | None = None
    email: str | None = None
    phone: str | None = None


class ApprovalDecisionSnapshot(BaseModel):
    """One approval stage's verdict, for the timeline.

    The document's ``confirmed_at``/``confirmed_by`` belong to its confirmation;
    the approval does not overwrite them.
    """

    status: str
    decided_at: datetime | None = None
    decided_by: UUID | None = None
    decided_by_name: str | None = None


class DocumentStatusChangeSchema(BaseModel):
    """One step on a document's status timeline."""

    id: UUID
    status: str
    old_status: str | None = None
    changed_at: datetime
    changed_by: UUID | None = None
    changed_by_name: str | None = None

    model_config = ConfigDict(from_attributes=True)


class ApprovalSnapshot(BaseModel):
    request_id: UUID | None = None
    status: str | None = None
    current_stage: int | None = None
    total_stages: int | None = None
    # The request and each stage's decision: the status ladder is drawn from this
    # trace, since the current status alone forgets the approval.
    created_at: datetime | None = None
    created_by: UUID | None = None
    created_by_name: str | None = None
    decisions: list[ApprovalDecisionSnapshot] = []


#: Other modules' fields on a document or line: one object per module, under its
#: manifest name. A flat top-level value is refused: it would belong to no one,
#: and the next writer would overwrite it.
ModuleMetaData = dict[
    Annotated[str, StringConstraints(pattern=r'^[a-z][a-z0-9_]*$', max_length=64)],
    dict[str, Any],
]


class DocumentLineCreate(BaseModel):
    item_id: UUID | None = None
    product_template_id: UUID | None = None
    name: str | None = Field(default=None, max_length=255)
    brand: str | None = Field(default=None, max_length=255)
    barcode: TypedProductCode | None = Field(default=None, max_length=50)
    sku: str | None = Field(default=None, max_length=50)
    expected_quantity: Decimal = Field(gt=0)
    uom_id: UUID | None = None
    batch_number: str | None = Field(default=None, max_length=100)
    serial_number: str | None = Field(default=None, max_length=100)
    expiry_date: date | None = None
    notes: str | None = None
    unit_price: Decimal | None = Field(
        default=None, ge=0, le=PRICE_MAX, decimal_places=PRICE_SCALE
    )
    tax_rate: Decimal | None = Field(default=None, max_digits=5, decimal_places=2)
    source_po_line_id: UUID | None = None
    # The shelf the worker named; here so a DRAFT edit replacing all lines keeps it.
    target_location_id: UUID | None = None
    # The same holds for other modules' fields on the line.
    meta_data: ModuleMetaData | None = None
    #: ``expected_quantity`` is a count typed to get a row (the receive sheet), so
    #: receiving more is not a surplus. Kept on receipt lines only.
    expected_is_count: bool | None = None
    # On a receipt: the part of ``expected_quantity`` (the count that arrived) held
    # back, and why. A draft keeps them and posting applies them under the rules
    # of a completion; only a receipt may hold.
    held_quantity: Decimal | None = Field(default=None, ge=0)
    discrepancy_code: DocumentDiscrepancyCode | None = None
    discrepancy_reason: str | None = Field(default=None, max_length=500)
    #: The answer to ``LOT_EXPIRY_CONFLICT``: ``expiry_date`` is the date chosen
    #: for the lot, this the one turned down. Read only by ``POST /documents/post``.
    rejected_expiry_date: date | None = None

    @classmethod
    def carrying(cls, unit_price: Decimal | None, **fields: object) -> Self:
        """A line copied from something stored, its price included.

        The bounds are for requested prices: a stored price below zero is carried
        as is, so the copy does not fail on it.
        """
        if unit_price is not None and unit_price < 0:
            return cls(**fields).model_copy(update={'unit_price': unit_price})
        return cls(unit_price=unit_price, **fields)

    @field_validator('name', 'brand', 'batch_number', 'serial_number')
    @classmethod
    def reject_null_bytes(cls, v: str | None) -> str | None:
        if v is not None and '\x00' in v:
            raise ServiceRejectionError('text_has_a_null_character')
        return v

    @field_validator('expected_quantity', 'held_quantity')
    @classmethod
    def refuse_past_the_column(
        cls, v: Decimal | None, info: ValidationInfo
    ) -> Decimal | None:
        """Refuses a quantity the column cannot hold, naming the line's product."""
        if v is None or v <= QUANTITY_MAX:
            return v
        product = (
            info.data.get('name') or info.data.get('barcode') or info.data.get('sku')
        )
        if product:
            raise ServiceRejectionError(
                'document_line_quantity_above_ceiling',
                product=product,
                ceiling=stated_quantity(QUANTITY_MAX),
            )
        raise ServiceRejectionError(
            'item_quantity_above_ceiling',
            quantity=stated_quantity(v),
            ceiling=stated_quantity(QUANTITY_MAX),
        )

    @model_validator(mode='after')
    def validate_item_or_template(self) -> Self:
        if not self.item_id and not self.product_template_id and not self.name:
            raise ValueError('Provide item_id, product_template_id, or at least a name')
        return self


class DocumentCreate(BaseModel):
    type: str = Field(max_length=20)
    partner_id: UUID | None = None
    source_location_id: UUID | None = None
    target_location_id: UUID | None = None
    scheduled_date: date | None = None
    lines: list[DocumentLineCreate] = Field(min_length=1)
    notes: str | None = Field(default=None, max_length=2000)
    external_reference: str | None = Field(default=None, max_length=100)
    meta_data: ModuleMetaData | None = None
    #: A scrap's write-off reason; the service refuses it on any other type.
    reason_code: ScrapReasonCode | None = None

    @field_validator('notes')
    @classmethod
    def reject_null_bytes_notes(cls, v: str | None) -> str | None:
        if v is not None and '\x00' in v:
            raise ServiceRejectionError('text_has_a_null_character')
        return v

    @field_validator('type')
    @classmethod
    def validate_type(cls, v: str) -> str:
        from . import document_types as dt

        normalized = dt.normalize(v)
        if normalized not in dt.ALL_TYPES:
            raise ValueError(
                f'Invalid type. Allowed: {", ".join(sorted(dt.ALL_TYPES))}'
            )
        return normalized

    @model_validator(mode='after')
    def validate_business_rules(self) -> Self:
        from . import document_types as dt

        # The IN/OUT partner requirement and the source/target ones are not here:
        # they depend on organization settings (partners module, default location
        # per type), so the service checks them (``create_document``,
        # ``validate_locations_async``). CORRECTION only goes through
        # POST /warehouse/corrections.
        if dt.is_correction(self.type):
            raise ValueError(
                'Use POST /warehouse/corrections to create correction documents'
            )
        return self


class DocumentLineTargetUpdate(BaseModel):
    """One receipt line's own destination. ``None`` clears it, so the line follows
    the rule and the document again."""

    target_location_id: UUID | None = None


class DocumentUpdate(BaseModel):
    partner_id: UUID | None = None
    source_location_id: UUID | None = None
    target_location_id: UUID | None = None
    scheduled_date: date | None = None
    notes: str | None = Field(default=None, max_length=2000)
    external_reference: str | None = Field(default=None, max_length=100)
    #: Replaces every module's fields on the header, as ``lines`` replaces the
    #: lines; one module's own write goes through ``PUT …/meta-data/{module}``.
    meta_data: ModuleMetaData | None = None
    lines: list[DocumentLineCreate] | None = None
    #: A scrap draft's reason; refused on any other type.
    reason_code: ScrapReasonCode | None = None


class DocumentLineExecution(BaseModel):
    line_id: UUID
    # May be negative: a correction carries a signed delta.
    # ``_apply_execution_quantities`` rejects a negative on other types and a sign
    # that contradicts the line.
    done_quantity: Decimal
    #: The part of ``done_quantity`` received but held back: receipts only, only
    #: with a discrepancy code, never above ``done_quantity``
    #: (``_apply_execution_quantities``). Omitted means zero.
    held_quantity: Decimal | None = None
    discrepancy_code: DocumentDiscrepancyCode | None = None
    discrepancy_reason: str | None = Field(default=None, max_length=500)
    #: Lot and expiry read off the pack, for a product taken by earliest expiry.
    #: The lot may be empty; the date may not, or the record sorts behind every
    #: dated one. Written to the document line only if it has no date yet.
    batch_number: str | None = Field(default=None, max_length=100)
    expiry_date: date | None = None
    #: With the answer to ``LOT_EXPIRY_CONFLICT``: ``expiry_date`` is chosen for
    #: lot ``batch_number`` and replaces the line's; this one is turned down.
    rejected_expiry_date: date | None = None


class DocumentCancel(BaseModel):
    """Why a document is being withdrawn; recorded in the audit trail."""

    reason: str | None = Field(default=None, max_length=500)


class DocumentComplete(BaseModel):
    # Empty when only the confirmation or shipment travels (a correction has no
    # per-line quantities): lines are then read as with no body.
    lines: list[DocumentLineExecution] = Field(default_factory=list)
    # Confirms that a record whose unit differs from the card its door adopts is
    # restated into the card's unit. Speaks for every line.
    unit_confirmed_over_template: bool = False
    # Guards against a silent full delivery: unanswered lines are refused, not
    # booked in full, unless the caller says so.
    complete_as_planned: bool = Field(
        default=False,
        description=(
            'Complete without per-line answers: every line the body leaves '
            'unanswered is booked as delivered in full. Without this flag, a '
            'completion that leaves any line of a document other than a '
            'correction with no quantity and no discrepancy reason is refused, '
            'and the answer names those lines. A correction never needs it.'
        ),
    )

    # A dispatch's hand-over to a carrier, in the same transaction as its stock.
    # Refused on other types.
    shipment: ShipmentCreate | None = None


class DocumentLineTracking(BaseModel):
    """The lot and expiry read off a pack for one receipt line.

    A one-step posting books every line as planned, so it carries only this
    tracking, landing on the line as a receiving scan's does.
    """

    line_id: UUID
    batch_number: str | None = Field(default=None, max_length=100)
    expiry_date: date | None = None
    #: The answer to ``LOT_EXPIRY_CONFLICT``, as on a completion.
    rejected_expiry_date: date | None = None


class DocumentTracking(BaseModel):
    #: The lines whose pack carried a lot or an expiry. A line left out keeps
    #: whatever the document already says.
    lines: list[DocumentLineTracking] = Field(default_factory=list)


class LineRestatementSchema(BaseModel):
    """A document that already restates part of a line and holds its ceiling."""

    id: UUID
    number: str
    type: str
    status: str


class DocumentReference(BaseModel):
    """A later document that changed what this one did, named for a link."""

    id: UUID
    number: str
    type: str
    status: str
    created_at: datetime | None = None
    reason_code: str | None = None


class DocumentLineSchema(BaseModel):
    id: UUID
    document_id: UUID
    item_id: UUID | None
    product_template_id: UUID | None
    name: str | None
    brand: str | None
    barcode: str | None
    sku: str | None = None
    #: What to scan for this line: the product card's own barcode or SKU, or
    #: the line's barcode when it names no product.
    product_code: str | None = None
    quantity: Decimal
    expected_quantity: Decimal
    done_quantity: Decimal
    #: The booked but held part of ``done_quantity`` (``DocumentLine.held_quantity``).
    held_quantity: Decimal
    #: The part of ``done_quantity`` a picker confirmed without scanning it.
    unscanned_quantity: Decimal = Decimal('0')
    #: What a return can still take back: ``done_quantity`` less what corrections
    #: and returns (drafts included) took, and on a receipt at most what the
    #: line's record holds less their unapplied claims. Set only when one
    #: completed document is read.
    returnable_quantity: Decimal | None = None
    #: What the line's record holds, in the line's unit, when that (less unapplied
    #: claims) is what caps ``returnable_quantity`` below ``done_quantity``.
    returnable_on_shelf: Decimal | None = None
    #: The document that already restates part of this line (a draft holds it
    #: until applied or deleted), so the screen can say why less is offered.
    returnable_held_by: LineRestatementSchema | None = None
    #: What completed corrections added or took off, in the line's unit;
    #: ``done_quantity`` stays as first booked. None outside a completed detail read.
    correction_delta: Decimal | None = None
    #: ``done_quantity`` restated by completed corrections — what the line
    #: stands at now. None outside a completed detail read.
    corrected_quantity: Decimal | None = None
    uom_id: UUID | None
    uom: UomInfoDTO | None
    batch_number: str | None
    serial_number: str | None
    expiry_date: date | None
    notes: str | None
    line_status: DocumentLineStatus
    discrepancy_code: DocumentDiscrepancyCode | None
    discrepancy_reason: str | None
    line_number: int
    source_po_line_id: UUID | None = None
    #: ``expected_quantity`` was typed on the receive sheet, not taken from an
    #: order or delivery note, so screens do not call it planned.
    expected_is_count: bool = False
    # Where the goods actually landed; a putaway rule may differ from the target.
    executed_location_id: UUID | None = None
    executed_location_name: str | None = None
    # Where the goods WILL land, computed at read time by the executor's planner,
    # only while the line waits for execution. ``planned_source`` is serial / rule
    # / document / record.
    planned_location_id: UUID | None = None
    planned_location_name: str | None = None
    planned_source: str | None = None
    planned_rule_id: UUID | None = None
    planned_rule_match_key: str | None = None
    planned_rule_match_name: str | None = None
    # The destination the worker named; the planner reads it before the rule.
    target_location_id: UUID | None = None
    # The shelf taken from when the document's source is a zone, pinned at
    # confirmation.
    source_location_id: UUID | None = None
    source_location_name: str | None = None
    # Why a matching rule stepped aside (its target is archived or virtual).
    planned_rule_warning: str | None = None
    # The rule's shelves are all too full: the plan names the first anyway, with
    # the numbers showing by how much.
    planned_over_capacity: bool | None = None
    planned_capacity_used: Decimal | None = None
    planned_capacity_max: Decimal | None = None
    # Whole-shelf fill in percent (every limited product's share), set only when
    # other products share the shelf.
    planned_shelf_fill: int | None = None
    # A sentence naming both units when the line's does not convert to the stock
    # unit; the rest of the document stays readable.
    unit_conversion_error: str | None = None
    unit_price: Decimal | None
    tax_rate: Decimal | None
    line_value: Decimal | None
    line_tax: Decimal | None
    line_gross: Decimal | None
    currency: str | None
    #: Other modules' fields on the line, under each module's name.
    meta_data: dict[str, dict[str, Any]] | None = None

    model_config = ConfigDict(from_attributes=True)

    @model_validator(mode='before')
    @classmethod
    def _current_figures(cls, data: object) -> object:
        """Read the line with the current figures the document read attached."""
        if isinstance(data, dict):
            return data
        overrides = getattr(data, '_current_values', None)
        if not overrides:
            return data
        values = {
            name: getattr(data, name)
            for name in cls.model_fields
            if hasattr(data, name)
        }
        values.update(overrides)
        return values


class SourceOrderRef(BaseModel):
    """A purchase order a document's lines were received against."""

    id: UUID
    number: str


class ReturnRef(BaseModel):
    """A return raised against a document."""

    id: UUID
    number: str
    type: DocumentType


class DocumentSchema(BaseModel):
    id: UUID
    organization_id: UUID
    type: DocumentType
    number: str
    status: DocumentStatus
    partner_id: UUID | None
    partner_snapshot: PartnerSnapshot | None
    #: The country's default asks for the partner's tax id and it has none: the
    #: document still confirms, and the screen warns. Transient: set on read and by
    #: the transitions answering with the document.
    partner_tax_id_warning: bool = False
    corrects_document_id: UUID | None
    # The corrected document's type: a correction's lines are signed deltas, and
    # only the original's type says which way a delta moves stock (a negative
    # correction of a scrap puts goods back). Transient: set on read.
    corrects_document_type: str | None = None
    reason_code: str | None = None
    backorder_id: UUID | None = None
    # Number of the document this backorder continues. Transient: set by the To do
    # queue.
    backorder_of_number: str | None = None
    # The backorder this document spawned on completion. Transient.
    generated_backorder_id: UUID | None = None
    generated_backorder_number: str | None = None
    # The document a return reverses, so readers name it in their own language.
    # Transient: set by the query service and on creating the return.
    return_of_id: UUID | None = None
    return_of_number: str | None = None
    # The non-cancelled returns raised against this document, oldest first.
    # Transient: set on read.
    returns: list[ReturnRef] = Field(default_factory=list)
    # The completed correction that undid this document in one press. Transient:
    # set on read.
    reversed_by_id: UUID | None = None
    reversed_by_number: str | None = None
    # Purchase orders the lines were received against. Transient: set on read;
    # empty when no line names one or the orders module is off.
    source_orders: list[SourceOrderRef] = Field(default_factory=list)
    source_location_id: UUID | None
    target_location_id: UUID | None
    source_location_name: str | None = None
    target_location_name: str | None = None
    scheduled_date: date | None
    notes: str | None
    external_reference: str | None
    #: Other modules' fields on the document, under each module's name.
    meta_data: dict[str, dict[str, Any]] | None = None
    is_opening: bool = False
    #: Records a movement another step already made (a recipe's picking session):
    #: posting moves no stock, and Undo or a correction cannot move the shelf
    #: through it. The screen names the action accordingly.
    stock_already_applied: bool = False
    #: Later movements took stock this document posted, so one-press undo would
    #: be refused and the screen offers a correction. Transient: set on read.
    stock_used_since: bool = False
    #: Completed corrections that restated this document, and write-offs of goods
    #: it held in quarantine. The current figures are what they left behind.
    corrections: list[DocumentReference] = Field(default_factory=list)
    write_offs: list[DocumentReference] = Field(default_factory=list)
    lines: list[DocumentLineSchema]
    created_by: UUID
    #: The module that created the document through its API; empty for a
    #: person's. A module's draft can be deleted only by a manager.
    created_by_module: str | None = None
    confirmed_by: UUID | None
    confirmed_by_name: str | None = None
    completed_by: UUID | None = None
    completed_by_name: str | None = None
    cancelled_by: UUID | None = None
    cancelled_by_name: str | None = None
    created_by_name: str | None = None
    #: Who asked for the goods, on a request made from the request screen.
    requested_by: UUID | None = None
    requested_by_name: str | None = None
    #: Prepared by an assistant account: a person checks it before receiving.
    created_by_assistant: bool = False
    created_at: datetime
    updated_at: datetime
    #: Number of the last write, carried by the ETag: an edit sending it as
    #: ``If-Match`` is refused when it moved.
    version: int
    confirmed_at: datetime | None
    completed_at: datetime | None
    cancelled_at: datetime | None = None
    total_net: Decimal | None
    total_tax: Decimal | None
    total_gross: Decimal | None
    currency: str | None
    approval: ApprovalSnapshot | None = None
    #: Every status entered, in order, with its moment and who changed it.
    status_history: list[DocumentStatusChangeSchema] = Field(default_factory=list)
    #: Waiting in PENDING_APPROVAL for a module since switched off: the hold has
    #: stood down and the document is worked as confirmed. Transient: set by the
    #: document read, else False.
    hold_stood_down: bool = False
    # Hand-over with tracking link. Transient: set on read and by completion.
    shipment: DocumentShipmentSchema | None = None
    # Stage derived from sessions, picked quantities and packages, never a stored
    # status. Transient: set only on To do queue rows.
    work_stage: (
        Literal['to_start', 'in_progress', 'picked', 'packed', 'ready'] | None
    ) = None
    #: The one action that moves the work on from that stage.
    next_action: (
        Literal['receive', 'pick', 'resume', 'pack', 'complete', 'request_approval']
        | None
    ) = None
    #: Who holds the open session, while the stage is ``in_progress``.
    stage_holder_name: str | None = None

    model_config = ConfigDict(from_attributes=True)

    @model_validator(mode='before')
    @classmethod
    def _current_figures(cls, data: object) -> object:
        """Read the document with the current figures its read attached."""
        if isinstance(data, dict):
            return data
        overrides = getattr(data, '_current_values', None)
        if not overrides:
            return data
        values = {
            name: getattr(data, name)
            for name in cls.model_fields
            if hasattr(data, name)
        }
        values.update(overrides)
        return values


class DocumentListResponse(PaginatedResponse[DocumentSchema]):
    """Paginated document list."""


class DocumentListUnitSchema(BaseModel):
    """The unit a list line's quantity is printed in: its symbol and step."""

    symbol: str
    rounding: Decimal

    model_config = ConfigDict(from_attributes=True)


class DocumentListLineSchema(BaseModel):
    """One of a list row's first lines: enough to say what moved."""

    name: str | None
    quantity: Decimal
    done_quantity: Decimal
    uom: DocumentListUnitSchema | None

    model_config = ConfigDict(from_attributes=True)


class DocumentUnitProgressSchema(BaseModel):
    """What a document's lines in one unit planned and did, summed.

    Kept per unit: 20 pcs and 12.5 kg do not add up. When ``product_count`` is
    above one the sum mixes products, and finished positions should be shown
    instead.
    """

    unit: str | None
    planned: Decimal
    done: Decimal
    #: Distinct products among the lines measured in this unit.
    product_count: int = 1
    #: The product, when there is just one: a figure printed beside units
    #: that mix several has to say whose it is.
    product_name: str | None = None


class DocumentModuleLineSchema(BaseModel):
    """A line that carries a module's fields, as a module's list column reads it."""

    id: UUID
    batch_number: str | None
    meta_data: dict[str, dict[str, Any]] | None = None

    model_config = ConfigDict(from_attributes=True)


class DocumentListRowSchema(BaseModel):
    """A document as the documents list shows it, without its lines.

    ``line_count``, ``unit_progress`` and the first two lines (``first_lines``)
    summarise them; ``module_lines`` holds only the lines carrying a module's
    fields.
    """

    id: UUID
    type: str
    number: str
    status: str
    partner_id: UUID | None
    partner_snapshot: PartnerSnapshot | None
    source_location_id: UUID | None
    target_location_id: UUID | None
    source_location_name: str | None = None
    target_location_name: str | None = None
    #: The document's own date, else the organization's day it was written.
    document_date: date | None = None
    #: The document this draft continues, when a short completion raised it.
    backorder_id: UUID | None = None
    #: A correction's original type, which says which way a delta moved stock.
    corrects_document_type: str | None = None
    scheduled_date: date | None
    notes: str | None
    external_reference: str | None
    meta_data: dict[str, dict[str, Any]] | None = None
    is_opening: bool = False
    created_by_name: str | None = None
    confirmed_by_name: str | None = None
    completed_by_name: str | None = None
    created_at: datetime
    completed_at: datetime | None
    total_net: Decimal | None
    total_gross: Decimal | None
    currency: str | None
    work_stage: (
        Literal['to_start', 'in_progress', 'picked', 'packed', 'ready'] | None
    ) = None
    next_action: (
        Literal['receive', 'pick', 'resume', 'pack', 'complete', 'request_approval']
        | None
    ) = None
    stage_holder_name: str | None = None
    #: The dispatch's hand-over and its tracking link, where one was recorded.
    shipment: DocumentShipmentSchema | None = None
    line_count: int
    #: The lines a quantity was done on. A completed document's first lines
    #: are these first.
    moved_line_count: int
    #: Lines whose done quantity reaches the planned one with no discrepancy code;
    #: shown instead of a quantity sum when several products share a unit.
    done_line_count: int
    #: The lines handled: finished in full or closed with a discrepancy code.
    #: Pending and partly executed lines still await work.
    handled_line_count: int
    unit_progress: list[DocumentUnitProgressSchema]
    first_lines: list[DocumentListLineSchema]
    module_lines: list[DocumentModuleLineSchema]


class DocumentRowListResponse(PaginatedResponse[DocumentListRowSchema]):
    """A page of the documents list, one summed row per document."""


class DocumentsTodoSection(BaseModel):
    """One side of the floor's queue: its rows and the server's own count.

    ``total`` counts every matching document, not only the rows returned. It is a
    capped slice of a dashboard with no pagination
    (``docs/subsystems/PAGINATION.md``); the document list reads past the cap.
    """

    items: list[DocumentSchema]
    total: int


class QuarantineHoldSchema(BaseModel):
    """Goods waiting for somebody to release them or write them off.

    A batch names itself; goods held without one are named by the receipt that
    quarantined them and the product. ``quantity`` is what is still held.
    """

    lot_id: UUID | None = None
    document_id: UUID | None = None
    document_number: str | None = None
    product_template_id: UUID | None = None
    #: The stock record the held goods stand in, so the release form opens
    #: with the goods already named.
    item_id: UUID | None = None
    name: str
    product_name: str | None = None
    quantity: Decimal
    uom_symbol: str | None = None
    reason: str | None = None
    location_id: UUID | None = None
    location_name: str | None = None


class QuarantineTodoSection(BaseModel):
    """The quarantine holds in To do, with the server's own count.

    A capped dashboard section, not a pageable list; see ``DocumentsTodoSection``.
    """

    items: list[QuarantineHoldSchema]
    total: int


class DocumentsTodoDecisions(BaseModel):
    """What waits on a person's answer rather than on the floor's work.

    A backorder draft is confirmed or cancelled on its document, a pending
    approval is decided there, and quarantined goods are released or written off
    (a batch on its own screen, a receipt's held quantity by transfer or scrap
    off the quarantine shelf). Reading this decides nothing.
    """

    backorders: DocumentsTodoSection
    approvals: DocumentsTodoSection
    quarantine: QuarantineTodoSection


class DocumentsTodoResponse(BaseModel):
    """To do's tasks, the two document lists they are partly built from, and the
    decisions waiting on a person."""

    inbound: DocumentsTodoSection
    outbound: DocumentsTodoSection
    decisions: DocumentsTodoDecisions
    work_items: WorkItemsSection


class PriceHintResponse(BaseModel):
    """Suggested unit price for a product on a document.

    ``source`` is ``pricelist`` (partner offer), ``last_purchase`` (latest priced
    receipt) or ``None`` when no price is known.
    """

    unit_price: Decimal | None = None
    tax_rate: Decimal | None = None
    currency: str | None = None
    source: Literal['pricelist', 'last_purchase'] | None = None


# ─── Correction schemas ────────────────────────────────────────────────────────


class CorrectionLineCreate(BaseModel):
    """Delta for a single line in a correction document."""

    original_line_number: int = Field(
        ge=1, description='line_number of the original doc line'
    )
    quantity_delta: Decimal = Field(
        ge=-QUANTITY_MAX,
        le=QUANTITY_MAX,
        description='Signed delta: positive = add more stock, negative = reverse/remove',
    )
    notes: str | None = Field(
        default=None, max_length=500, description='Reason for this line correction'
    )

    model_config = ConfigDict(from_attributes=True)


class CorrectionCreate(BaseModel):
    """Request body for POST /warehouse/corrections."""

    corrects_document_id: UUID
    lines: list[CorrectionLineCreate] = Field(min_length=1)
    reason_code: CorrectionReasonCode
    notes: str | None = Field(
        default=None,
        max_length=2000,
        description='What the code does not say (required when the code is OTHER)',
    )

    @model_validator(mode='after')
    def other_needs_a_note(self) -> 'CorrectionCreate':
        """The reason codes say why history is rewritten; OTHER says nothing, so
        its note cannot be blank.
        """
        if self.reason_code == FREE_TEXT_REASON_CODE and not (self.notes or '').strip():
            raise ValueError('Correction reason is required')
        return self


class ReturnLineCreate(BaseModel):
    """A single line in a return request."""

    original_line_number: int = Field(ge=1)
    return_quantity: Decimal = Field(gt=0)
    reason: str | None = Field(default=None, max_length=500)


class ReturnCreate(BaseModel):
    """Request body for POST /warehouse/documents/{id}/return."""

    lines: list[ReturnLineCreate] = Field(min_length=1)
    reason_code: ReturnReasonCode
    notes: str | None = Field(
        default=None,
        max_length=2000,
        description='What the code does not say (required when the code is OTHER)',
    )

    @model_validator(mode='after')
    def other_needs_a_note(self) -> 'ReturnCreate':
        if self.reason_code == FREE_TEXT_REASON_CODE and not (self.notes or '').strip():
            raise ValueError('Return reason is required')
        return self


class CorrectionLineSummary(BaseModel):
    """One line of a correction, as the corrected document's list names it."""

    #: The original line's own number, not the correction line's position.
    line_number: int
    name: str | None = None
    #: The correction line's signed quantity, as filed.
    quantity: Decimal
    #: The same signed change applied to the original line.
    quantity_delta: Decimal
    #: The original line's quantity after this correction; None while the
    #: correction has not been applied.
    resulting_quantity: Decimal | None = None
    uom_symbol: str | None = None
    #: The unit the change is stated in, with its rounding step.
    uom: UomInfoDTO | None = None

    model_config = ConfigDict(from_attributes=True)


class DocumentSummary(BaseModel):
    """Minimal document summary used in correction references."""

    id: UUID
    number: str
    type: str
    status: str
    created_at: datetime
    #: Why the correction was raised.
    reason_code: str | None = None
    #: What each correction line changed, and the original line's quantity once a
    #: completed correction applied it.
    lines: list[CorrectionLineSummary] = Field(default_factory=list)

    model_config = ConfigDict(from_attributes=True)


class DocumentTargetSummaryDTO(BaseModel):
    """Lightweight document summary for other modules (e.g. approvals).

    What an approver needs to identify the document and bound its value, without
    its lines. The location names stand in for the partner on documents without
    one (typically internal transfers).
    """

    id: UUID
    number: str
    type: str
    partner_name: str | None = None
    total_value: Decimal | None = None
    currency: str | None = None
    lines_count: int = 0
    #: What the first lines carry, in document order, so a card can say what
    #: it is about.
    line_names: list[str] = Field(default_factory=list)
    source_location_name: str | None = None
    target_location_name: str | None = None
    #: Submitted through the one-step action: approving it posts the stock instead
    #: of leaving it confirmed for later execution.
    posts_on_approval: bool = False
    #: When it is planned to be carried out.
    scheduled_date: date | None = None

    model_config = ConfigDict(from_attributes=True)


# ---------------------------------------------------------------------------
# Delivery costs (freight, duty, insurance) on a receipt.
# ---------------------------------------------------------------------------
class ExtraCostCreate(BaseModel):
    kind: ExtraCostKind = ExtraCostKind.FREIGHT
    amount: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    currency: str | None = Field(default=None, max_length=3)
    allocation_method: ExtraCostAllocation = ExtraCostAllocation.VALUE
    note: str | None = Field(default=None, max_length=255)


class ExtraCostOut(BaseModel):
    id: UUID
    document_id: UUID
    kind: str
    amount: Decimal
    currency: str | None = None
    allocation_method: str
    note: str | None = None


class ExtraCostLinePreview(BaseModel):
    """What one line will cost once the delivery's own costs are on it."""

    line_id: UUID
    product_name: str | None = None
    quantity: Decimal
    #: The unit both unit figures below are per.
    uom_id: UUID | None = None
    uom_symbol: str | None = None
    unit_price: Decimal | None = None
    surcharge: Decimal = Decimal('0')
    unit_cost_after: Decimal | None = None


class CostVarianceCreate(BaseModel):
    kind: ExtraCostKind = ExtraCostKind.FREIGHT
    amount: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    currency: str | None = Field(default=None, max_length=3)
    reason: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)
    ]
    #: Defaults to today.
    occurred_on: date | None = None


class CostVarianceOut(BaseModel):
    id: UUID
    document_id: UUID
    kind: str
    amount: Decimal
    currency: str | None = None
    reason: str
    occurred_on: date


class CostVarianceRow(CostVarianceOut):
    """One variance in the organization-wide list, with its document's number."""

    document_number: str | None = None


class CostVariancesList(PaginatedResponse[CostVarianceRow]):
    """A page of costs that reached no product.

    ``totals`` covers the whole period, not the page, one sum per currency:
    variances are never converted.
    """

    totals: dict[str, Decimal] = {}


class ExtraCostsView(BaseModel):
    costs: list[ExtraCostOut] = []
    total: Decimal = Decimal('0')
    currency: str | None = None
    #: True while the costs can still be added or removed.
    editable: bool = True
    #: Methods that could not be used and fell back to quantity — value
    #: allocation needs values, and weight allocation needs weights.
    fell_back: list[str] = []
    lines: list[ExtraCostLinePreview] = []
    #: Costs recorded as variances: part of no stock value.
    variances: list[CostVarianceOut] = []
    variance_total: Decimal = Decimal('0')


class LineAmountsDTO(BaseModel):
    """A line's value, tax and gross as a document computes them."""

    net: Decimal | None = None
    tax: Decimal | None = None
    gross: Decimal | None = None


class DocumentLineStateDTO(BaseModel):
    """One document line as the module that created the document reads it.

    ``expected_quantity`` is what the line holds or planned, ``done_quantity``
    what completion shipped; ``document_status`` is the document's.
    """

    document_id: UUID
    document_status: str
    #: When the document completed; ``None`` until it has.
    document_completed_at: datetime | None = None
    id: UUID
    line_number: int
    #: The stock record the line names, when it names one.
    item_id: UUID | None = None
    product_template_id: UUID | None = None
    expected_quantity: Decimal
    done_quantity: Decimal
    #: On a return that brings goods back in: the line they left on.
    returns_line_id: UUID | None = None
    meta_data: dict[str, dict[str, Any]] = Field(default_factory=dict)
