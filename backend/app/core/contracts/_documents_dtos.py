from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.validators import PRICE_MAX, PRICE_MAX_DIGITS, PRICE_SCALE


class ShoppingListDTO(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    organization_id: UUID
    name: str
    created_by: UUID
    created_at: datetime | None = None


class ShoppingListItemDTO(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    shopping_list_id: UUID
    name: str
    quantity: Decimal
    uom_id: UUID | None = None
    notes: str | None = None
    note_data: dict[str, Any] | None = None
    estimated_price: Decimal | None = None
    priority: int = 0
    template_id: UUID | None = None
    source: str = 'manual'
    item_id: UUID | None = None
    category_id: UUID | None = None
    is_purchased: bool = False


class ShoppingListItemCreateDTO(BaseModel):
    """Contract DTO for adding items to a shopping list."""

    name: str
    quantity: Decimal = Field(default=Decimal(1), gt=0)
    uom_id: UUID | None = None
    notes: str | None = None
    note_data: dict[str, Any] | None = None
    """Structured note parts (needed_by, check_stock, matched_by_name) a
    service composed; the interface re-renders them in the reader's language.
    `notes` stays the composed-at-generation fallback."""
    estimated_price: Decimal | None = None
    priority: int = Field(default=0, ge=0, le=2)
    source: str = 'manual'
    item_id: UUID | None = None
    category_id: UUID | None = None
    template_id: UUID | None = None


class ReceiptLineFromPODTO(BaseModel):
    """Contract DTO for creating a receipt (IN document) from a Purchase Order."""

    product_template_id: UUID | None = None
    name: str | None = None
    quantity: Decimal = Field(gt=0)
    #: A price already stored may lie outside what a request may name; a negative one is
    #: carried as it is.
    unit_price: Decimal | None = Field(
        default=None, max_digits=PRICE_MAX_DIGITS, decimal_places=PRICE_SCALE
    )
    uom_id: UUID | None = None
    tax_rate: Decimal | None = Field(default=None, max_digits=5, decimal_places=2)
    notes: str | None = None
    source_po_line_id: UUID | None = None


class ReorderRuleDTO(BaseModel):
    """Per-location reorder threshold (purchase_orders module)."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    organization_id: UUID
    product_template_id: UUID
    location_id: UUID
    min_quantity: Decimal
    max_quantity: Decimal
    safety_stock: Decimal
    preferred_partner_id: UUID | None = None
    notes: str | None = None


class ReplenishmentAlertDTO(BaseModel):
    """Stock-shortage alert for one (product, location) reorder rule."""

    reorder_rule_id: UUID
    product_template_id: UUID
    product_name: str
    sku: str
    location_id: UUID
    #: Free stock at the rule's location plus what transfers have already promised into
    #: it.
    available_quantity: float
    min_quantity: float
    max_quantity: float
    safety_stock: float
    shortage: float
    suggested_reorder_quantity: float
    #: What the product has free on reserve locations of the same warehouse (unreserved,
    #: active batches only). The pool is shared with the product's other alerts;
    #: ``remaining_to_buy`` counts this rule's part.
    reserve_available_quantity: float = 0
    #: What the proposal would carry off the reserve shelf: at most
    #: ``suggested_reorder_quantity``, this rule's share of the warehouse's reserve, and
    #: what that one shelf holds.
    proposed_move_quantity: float = 0
    #: The part of the shortage already on its way: what open purchase orders still
    #: expect of a bought product, what unfinished runs will make of a made one. They
    #: name no shelf, so this is the rule's share of it, after reserve.
    on_its_way_quantity: float = 0
    #: The part of ``on_its_way_quantity`` on purchase orders not confirmed yet (draft
    #: or awaiting approval): nothing arrives unless someone confirms them.
    unconfirmed_quantity: float = 0
    #: The part of ``suggested_reorder_quantity`` that neither this rule's share of
    #: reserve nor what is on its way covers: what a draft purchase order (or a run) is
    #: for.
    remaining_to_buy: float | None = None
    # The rule's preferred supplier, when set. Without one the alerts view offers no
    # draft purchase order.
    preferred_partner_id: UUID | None = None
    preferred_partner_name: str | None = None
    #: The product has a recipe it is made by: the alert says to produce it, and
    #: proposes no supplier or draft order. False while the production module is off.
    make_instead: bool = False


class ReplenishmentMoveLineDTO(BaseModel):
    """One record a reserve replenishment would carry to a pick face."""

    item_id: UUID
    product_template_id: UUID
    product_name: str
    lot_id: UUID | None = None
    lot_name: str | None = None
    expiry_date: date | None = None
    source_location_id: UUID
    source_location_name: str
    quantity: Decimal
    uom_id: UUID | None = None
    uom_symbol: str | None = None


class ReplenishmentProposalDTO(BaseModel):
    """The internal move an alert proposes: what, from where, and how much."""

    reorder_rule_id: UUID
    product_template_id: UUID
    product_name: str
    target_location_id: UUID
    target_location_name: str
    quantity: Decimal
    unit: str | None = None
    lines: list[ReplenishmentMoveLineDTO] = Field(default_factory=list)


class PartnerPricelistDTO(BaseModel):
    """Per-supplier price list entry (purchase_orders module)."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    organization_id: UUID
    partner_id: UUID
    product_template_id: UUID
    unit_price: Decimal
    currency: str
    uom_id: UUID | None = None
    min_quantity: Decimal | None = None
    valid_from: date
    valid_to: date | None = None
    notes: str | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None


class OpenOrderLineDTO(BaseModel):
    """What one open purchase order line still expects, in the product's stock unit.

    ``expected_date`` is the order's, ``None`` when it carries none.
    """

    product_template_id: UUID
    purchase_order_id: UUID
    number: str
    status: str
    expected_date: date | None = None
    outstanding_quantity: Decimal


class PurchaseOrderLineInput(BaseModel):
    """One line of a cross-module Purchase Order creation request."""

    product_template_id: UUID | None = None
    name: str | None = Field(default=None, max_length=255)
    quantity_ordered: Decimal = Field(gt=0)
    unit_price: Decimal | None = Field(
        default=None, ge=0, le=PRICE_MAX, decimal_places=PRICE_SCALE
    )
    uom_id: UUID | None = None
    tax_rate: Decimal | None = Field(default=None, max_digits=5, decimal_places=2)
    notes: str | None = None


class PurchaseOrderCreateInput(BaseModel):
    """Contract DTO for creating a Purchase Order from another module."""

    partner_id: UUID | None = None
    scheduled_date: date | None = None
    lines: list[PurchaseOrderLineInput] = Field(min_length=1)
    notes: str | None = None
    currency: str | None = Field(default=None, max_length=3)


class PurchaseOrderDTO(BaseModel):
    """Stable cross-module view of a Purchase Order."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    organization_id: UUID
    number: str
    status: str
    partner_id: UUID | None = None
    scheduled_date: date | None = None
    currency: str | None = None
    created_by: UUID


class WorkItemQueryDTO(BaseModel):
    """What To do asks a module for: the work due by ``date_to``, soonest first."""

    date_to: date
    limit: int
    user_id: UUID
    #: Set when the reader also wants work finished since then: a provider adds its
    #: sources completed at or after this moment as ``done`` tasks.
    done_since: datetime | None = None


class WorkItemDTO(BaseModel):
    """One task a module contributes to To do.

    Built-in kinds (a delivery to receive, a production run to make, a count due) fill
    the structured fields and the screen words the sentence. A module the screen has no
    wording for supplies its own ``sentence`` and, for the next step, ``action_label``
    and ``action_href`` (an in-app path). ``source_kind`` and ``source_id`` name
    the record the task comes from and key its assignee, so they must be stable for as
    long as the task stands.

    ``state`` is read from the module's own records on every request: an open session is
    ``in_progress``, a source finished since ``WorkItemQueryDTO.done_since`` is ``done``
    (returned only when asked for), a cancelled source is left out.
    """

    kind: str
    source_kind: str
    source_id: UUID
    state: Literal['todo', 'in_progress', 'done'] = 'todo'
    due_date: date | None = None
    number: str | None = None
    subject: str | None = None
    count: Decimal | None = None
    #: The unit ``count`` is in, where it is a quantity of goods.
    unit: str | None = None
    place: str | None = None
    #: The location ``place`` names. With it the screen prints the full path, which
    #: tells same-named shelves apart.
    place_id: UUID | None = None
    #: A built-in verb (``receive_delivery``, ``produce``, ``count``).
    next_action: str | None = None
    sentence: str | None = None
    action_label: str | None = None
    action_href: str | None = None
    #: When a ``done`` task was finished, where the module records it.
    done_at: datetime | None = None


class DocumentLineToPostDTO(BaseModel):
    """One line of a document a pre-post check is asked about.

    ``expected_quantity`` is what the document planned; ``done_quantity`` is
    what is being posted, filled in by the time the stage is ``post``.
    """

    id: UUID
    line_number: int
    item_id: UUID | None = None
    product_template_id: UUID | None = None
    name: str | None = None
    expected_quantity: Decimal
    done_quantity: Decimal
    uom_id: UUID | None = None
    batch_number: str | None = None
    serial_number: str | None = None
    expiry_date: date | None = None
    source_location_id: UUID | None = None
    target_location_id: UUID | None = None
    #: The order line this line receives against, when it names one: a permanent column
    #: of the warehouse (see CONTRACTS_STABILITY.md).
    source_po_line_id: UUID | None = None
    #: Modules' own fields on the line, each under its module's name.
    meta_data: dict[str, dict[str, Any]] = Field(default_factory=dict)


class DocumentStateDTO(BaseModel):
    """Where a document stands, for a module that may hold it.

    ``held_by`` names the module a document in ``PENDING_APPROVAL`` waits
    for; empty on every document nothing holds. ``confirmed_by`` is who
    submitted it, once it is confirmed. ``requested_by`` is who asked for its
    goods on the warehouse's request screen, on such a request only.
    """

    id: UUID
    number: str
    type: str
    status: str
    confirmed_by: UUID | None = None
    held_by: str | None = None
    requested_by: UUID | None = None


class ReceiptLineToPrepareDTO(BaseModel):
    """One line of a supplier's document, as somebody read it off the paper.

    ``name`` is what the paper prints. The product is named by its id, barcode
    or SKU; a name alone never picks one.
    """

    name: str = Field(min_length=1, max_length=255)
    quantity: Decimal = Field(gt=0)
    product_template_id: UUID | None = None
    barcode: str | None = Field(default=None, max_length=50)
    sku: str | None = Field(default=None, max_length=50)
    #: The unit's symbol; empty takes the product's unit.
    unit: str | None = None
    batch_number: str | None = Field(default=None, max_length=100)
    expiry_date: date | None = None


class ReceiptToPrepareDTO(BaseModel):
    """A supplier's document to write down as one receipt for a person to check.

    ``supplier`` is a partner's name, tax number or code, and
    ``document_number`` the number the supplier gave the document: together
    they say whether it was written down already.
    """

    supplier: str = Field(min_length=1, max_length=255)
    document_number: str = Field(min_length=1, max_length=100)
    lines: list[ReceiptLineToPrepareDTO] = Field(min_length=1)
    #: Where the goods go; empty takes the default place for receipts.
    location_id: UUID | None = None
    notes: str | None = Field(default=None, max_length=1500)


class ProductCandidateDTO(BaseModel):
    """A product a line may mean, offered for somebody to choose."""

    id: UUID
    name: str
    sku: str | None = None
    barcode: str | None = None


class PreparedReceiptLineDTO(BaseModel):
    """A line of a prepared receipt; without a product, a person picks one."""

    line_number: int
    name: str | None = None
    quantity: Decimal
    #: The unit's symbol, as the unit list has it.
    unit: str | None = None
    batch_number: str | None = None
    expiry_date: date | None = None
    product_template_id: UUID | None = None
    #: Products whose name is close, for a line that names none.
    candidates: list[ProductCandidateDTO] = Field(default_factory=list)


class PreparedReceiptDTO(BaseModel):
    """A receipt prepared for a person, and what they decided about it."""

    id: UUID
    #: The register's number; empty until the receipt draws one.
    number: str | None = None
    supplier_document_number: str | None = None
    status: str
    outcome: Literal['waiting', 'approved', 'rejected']
    #: Why it was rejected, in the words of the person who did it.
    rejection_reason: str | None = None
    created_at: datetime
    #: The supplier's document had been written down before; this is that receipt.
    already_prepared: bool = False
    #: Why the receipt stayed a draft instead of going to an approver.
    draft_reason: str | None = None
    lines: list[PreparedReceiptLineDTO] = Field(default_factory=list)


class DocumentToPostDTO(BaseModel):
    """The document a module's pre-post check is asked about.

    ``stage`` is ``confirm`` once a draft has drawn its number and before its stock is
    reserved (a refusal takes the number back), and ``post`` before its stock moves; the
    one-step action asks both, in the same transaction.

    ``confirmed_by`` is who submits the document: the person confirming it at
    ``confirm``, the one who confirmed it at ``post``.
    """

    stage: Literal['confirm', 'post']
    id: UUID
    #: IN, INTERNAL_IN, OUT, INTERNAL_OUT, INT, SCRAP or CORRECTION. OUT,
    #: INTERNAL_OUT, INT and SCRAP take goods off a shelf. The list, with the
    #: line fields, is in docs/subsystems/CROSS_MODULE_EXTENSION.md, Pattern 6.
    type: str
    number: str
    partner_id: UUID | None = None
    source_location_id: UUID | None = None
    target_location_id: UUID | None = None
    scheduled_date: date | None = None
    external_reference: str | None = None
    #: Modules' own fields on the document, each under its module's name.
    meta_data: dict[str, dict[str, Any]] = Field(default_factory=dict)
    confirmed_by: UUID | None = None
    #: Whether the person posting holds ``warehouse:receive_over_tolerance``: a check
    #: that weighs a received quantity against a ceiling lets the surplus past the
    #: tolerance through for them.
    may_exceed_over_receipt: bool = False
    lines: list[DocumentLineToPostDTO] = Field(default_factory=list)


class PickOrderLocationDTO(BaseModel):
    """One step of the walk to a shelf: a location on the way in.

    ``location_path`` lists these outermost first, ending in the shelf itself.
    """

    id: UUID
    sequence: int | None = Field(
        None, description='Ordering number among locations, lowest first'
    )
    short_code: str | None = None
    name: str | None = None


class PickOrderLineDTO(BaseModel):
    """One line of a picking session, for a pick-order strategy to sort.

    A strategy registered through ``warehouse_api.register_pick_order_strategy``
    receives these and returns the same lines in the order the picker walks to them.
    """

    id: UUID
    product_template_id: UUID | None = None
    product_name: str | None = None
    quantity: Decimal
    #: The batch the line plans from, named as the picker reads it.
    lot_name: str | None = None
    location_id: UUID | None = None
    location_path: list[PickOrderLocationDTO] = Field(default_factory=list)
    #: The shelf as the floor reads it: its caption and the product's code.
    bin_location: str | None = None


class DocumentFilterDTO(BaseModel):
    """What a module's filter narrows the documents list to.

    Answered by a provider registered through ``warehouse_api.register_document_filter``
    when a reader turns the filter on. A document stays on the list when one of its
    lines carries, under the module's own name in its ``meta_data``, every field of one
    of ``line_meta_data``: ``[{}]`` keeps the documents with any line the module wrote
    to, ``[{'number': 'C-1'}, {'number': 'C-2'}]`` those with either number, and ``[]``
    none. The warehouse adds the module's name itself, so a filter reads no other
    module's fields.

    ``lots_only`` counts only the lines that carry a batch (a non-empty
    ``batch_number``), for a filter about lots.
    """

    line_meta_data: list[dict[str, Any]] = Field(default_factory=list)
    lots_only: bool = False


class PutawayCandidateDTO(BaseModel):
    """One receipt line the putaway ranking is placing, and the shelves offered.

    A criterion registered through ``warehouse_api.register_putaway_criterion`` receives
    this for every line a putaway rule takes and answers which of the shelves may not
    take it. ``quantity`` is in the product's stock unit; ``location_ids`` are in the
    order the ranking walks them.
    """

    product_template_id: UUID | None = None
    category_id: UUID | None = None
    quantity: Decimal | None = None
    location_ids: list[UUID] = Field(default_factory=list)


class CountDifferenceDTO(BaseModel):
    """One difference a count found, for the document that records it.

    ``quantity_delta`` is signed — what the counter saw minus what the record held — in
    the unit ``uom_id`` names (the record's own when empty). ``location_id`` is where
    the corrected stock stands (the document's location when empty).
    """

    item_id: UUID
    location_id: UUID | None = None
    product_template_id: UUID | None = None
    name: str
    quantity_delta: Decimal
    uom_id: UUID | None = None
    batch_number: str | None = None
    expiry_date: date | None = None
    notes: str | None = None
    #: The counting module's own fields on the line, under its name.
    meta_data: dict[str, dict[str, Any]] | None = None


class LabelScanDTO(BaseModel):
    """What a scan provider answers the label-scan endpoint.

    The API publishes the same fields as ``app.schemas.label_pool.LabelScanResponse``.
    The line under the status is a catalogue key and its values, not a sentence: the
    client words it in the reader's language.
    """

    status: str  # 'unassigned' | 'assigned' | 'storage_context' | 'archived' | 'product_stock' | 'document'
    label_code: str
    message_key: str | None = None
    message_params: dict[str, str] | None = None
    action: str  # 'show_quick_add' | 'show_quick_actions' | 'set_storage_context' | 'show_archived_info' | 'show_stock_actions' | 'open_document'
    item: dict[str, Any] | None = None
    location: dict[str, Any] | None = None
    stock_summary: dict[str, Any] | None = None
    quick_actions: list[str] | None = None
    context_tag: str | None = None
    # A scanned document printout: what the frontend needs to open the document, and how
    # — continuation for a DRAFT, preview for anything finished.
    document: dict[str, Any] | None = None
    document_mode: str | None = None  # 'continue' | 'preview'
    # What a supplier's GS1 code states of the goods besides the product. The scan
    # registry fills these; a provider leaves them empty.
    expiry_date: date | None = None
    lot_name: str | None = None
    #: The code carries a lot, and does not show where its number ends.
    lot_unclear: bool = False
