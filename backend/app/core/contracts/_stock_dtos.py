from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from enum import StrEnum
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class IncomingSupplyDTO(BaseModel):
    """Goods on their way to the shelf: a planned run, or a purchase order line.

    Quantities are in the product's stock unit.
    """

    #: The run, or the purchase order line.
    source_id: UUID
    #: What the module's events name: the run, or the purchase order.
    group_id: UUID
    number: str | None = None
    product_template_id: UUID
    #: The day the goods are expected, when somebody said one.
    day: date | None = None
    #: ``open`` while goods are still to come, ``done`` once no more will,
    #: ``cancelled`` when the run or the order was called off.
    state: Literal['open', 'done', 'cancelled']
    #: The whole quantity planned or ordered.
    planned: Decimal
    #: What of it has reached the shelf so far.
    arrived: Decimal = Decimal('0')
    #: Where it goes, or went.
    location_id: UUID | None = None

    @property
    def expected(self) -> Decimal:
        """What is still to come."""
        if self.state != 'open':
            return Decimal('0')
        return max(self.planned - self.arrived, Decimal('0'))


class StockQuantDTO(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    organization_id: UUID
    product_template_id: UUID
    location_id: UUID
    lot_id: UUID | None = None
    owner_id: UUID | None = None
    quantity: Decimal = Decimal('0')
    reserved_quantity: Decimal = Decimal('0')
    removal_strategy: str = 'FIFO'
    created_at: datetime | None = None
    updated_at: datetime | None = None

    @property
    def available_quantity(self) -> Decimal:
        return self.quantity - self.reserved_quantity


class DocumentLineCostDTO(BaseModel):
    """What the goods one document line dispatched had cost, from its cost layers."""

    #: ``None`` when nobody knows the cost: never read it as zero.
    value: Decimal | None
    #: The currency of ``value``; ``None`` is the organization's own.
    currency: str | None
    #: The layers' own basis (``CostBasis``); ``unknown`` when any of them is.
    cost_basis: str


class ShelfContentsDTO(BaseModel):
    """What stands on one shelf, in what a map of a whole floor draws: how many
    products, which one when it is one, and the quantities of the products the caller
    asked about.
    """

    location_id: UUID
    #: Products with stock on the shelf (a positive quantity).
    products: int
    #: The product, when exactly one stands there, and its quantity.
    only_product_template_id: UUID | None = None
    only_quantity: Decimal | None = None
    #: Each product the caller named that the shelf holds records of, summed whatever
    #: the sign.
    quantities: dict[UUID, Decimal] = {}


class StockQuantRowDTO(BaseModel):
    """A shelf as a person reads it, not as five identifiers.

    Not a subclass of :class:`StockQuantDTO`, whose ``available_quantity`` is a Python
    property that a response model does not serialise. The names are read in the same
    statement as the row.
    """

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    product_template_id: UUID
    location_id: UUID
    lot_id: UUID | None = None
    quantity: Decimal = Decimal('0')
    reserved_quantity: Decimal = Decimal('0')
    #: Stock minus reservations, computed once here so every reader agrees.
    available_quantity: Decimal = Decimal('0')
    product_name: str | None = None
    uom_symbol: str | None = None
    location_name: str | None = None
    lot_name: str | None = None
    #: Why a picker may not touch it (a recalled batch, for one).
    lot_status: str | None = None
    #: The earliest date by which the goods of this row should be used: what
    #: its records say (an opened package's use-by included), else its batch's.
    expiry_date: date | None = None
    #: Part of the row's stock has a later date or none, so ``expiry_date``
    #: does not speak for all of it.
    expiry_date_varies: bool = False
    #: The partner whose place the row stands at. Its goods are counted in
    #: ``quantity`` and offered to nobody else, so ``available_quantity`` is 0.
    at_partner_name: str | None = None


class PickGroupDTO(BaseModel):
    """The group and the lot a picking line plans from.

    The group is organization, product and shelf — the row ``stock_anchors`` locks.
    ``anchor_id`` is ``None`` for a group nothing has stocked yet, the lot for stock
    that carries no batch.
    """

    model_config = ConfigDict(from_attributes=True)

    anchor_id: UUID | None = None
    product_template_id: UUID
    location_id: UUID
    lot_id: UUID | None = None
    owner_id: UUID | None = None
    #: The date of what a draw takes first from this group: the batch's, or
    #: the record's own for stock with no batch.
    expiry_date: date | None = None


class LotStatus(StrEnum):
    """Status values for ``StockLotDTO.status`` / ``StockLot.status``.

    Only ``ACTIVE`` stock may be consumed, reserved or picked; under any other value the
    goods exist but are held.

    Declared here because modules may not import ``app.models``;
    ``app.models.stock_lot`` re-exports it.
    """

    ACTIVE = 'active'
    QUARANTINED = 'quarantined'
    HELD = 'held'
    EXPIRED = 'expired'
    RECALLED = 'recalled'


class StockLotDTO(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    organization_id: UUID
    product_template_id: UUID
    name: str
    is_serial: bool = False
    expiry_date: date | None = None
    production_date: date | None = None
    use_by_date: date | None = None
    removal_strategy: str = 'FIFO'
    status: str = 'active'
    #: Why the batch is in that state: the newest entry of the status history, when that
    #: entry is about the state the batch is in now.
    status_reason: str | None = None
    meta_data: dict[str, Any] | None = None
    created_at: datetime | None = None


class DrawQuestionDTO(BaseModel):
    """How much of one product a draw could take, asked among many.

    The fields read as ``plan_draw_async``'s do; ``excluding_shelves`` names
    shelves whose stock does not count.
    """

    model_config = ConfigDict(frozen=True)

    product_template_id: UUID
    storage_location_id: UUID | None = None
    among_shelves: tuple[UUID, ...] | None = None
    excluding_shelves: frozenset[UUID] = frozenset()
    lot_id: UUID | None = None
    any_owner: bool = False
    undated: bool = False
    expires_from: date | None = None


class QuantConsumptionDTO(BaseModel):
    """How much a draw or a movement took off one grain of stock.

    The grain is a batch, on a shelf, of an owner.
    """

    lot_id: UUID | None = None
    consumed: Decimal
    location_id: UUID | None = None
    owner_id: UUID | None = None
    #: Set on stock that carries no batch: the date its records were received with.
    expiry_date: date | None = None
    # Set by a plan read record by record (``plan_draw_async`` with ``by_record``): the
    # stock record that gives this part. A draw that took stock with no batch names the
    # first record of each date.
    record_id: UUID | None = None


class RecordPostDTO(BaseModel):
    """One record a stock movement changes, and its quantity afterwards.

    Handed to ``core_api.stock.post_movement_async`` by a caller that read the number
    under the record's own lock. The record is written inside the movement's anchor
    locks, so record and ledger change together.
    """

    item_id: UUID
    new_quantity: Decimal
    #: The change's history row. An addition the caller bought — not one it moved or
    #: made — says ``purchase: True`` here, and the spending reports count it.
    history: dict[str, Any] | None = None
    source_document_id: UUID | None = None
    #: File a record the movement leaves with nothing under the Consumed place, like one
    #: used up by hand.
    file_when_emptied: bool = False


class ItemHistoryDTO(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    organization_id: UUID | None = None
    item_id: UUID
    user_id: UUID | None = None
    action: str
    changes: dict[str, Any] | None = None
    source_document_id: UUID | None = None
    created_at: datetime | None = None


class StockMoveState(StrEnum):
    """Lifecycle value for ``StockMoveDTO.state`` / ``StockMove.state``.

    One value exists: every writer lands a row at ``DONE``, and nothing transitions the
    column.

    Declared here because modules may not import ``app.models``;
    ``app.models.stock_move`` re-exports it.
    """

    DONE = 'done'


class StockMoveReferenceType(StrEnum):
    """Values written to ``StockMoveDTO.reference_type``.

    The column is free-form (no DB enum, no FK); these are the values Inventari itself
    writes.

      - ``document``        — document execution (receipt/delivery lines)
      - ``item``            — a record's stock changed by hand through its
        own door: opening stock, a step added, a use, a disposal, a move
        (``reference_id`` is the record)
      - ``correction``      — a quantity corrected by hand in the record's
        edit form (``reference_id`` is the record): it corrects the shelf, no
        goods arrived or left
      - ``item_deletion``   — what a record held, leaving as it is deleted
      - ``item_restore``    — the same stock coming back as it is restored
        (for both, ``reference_id`` is the record)
      - ``adjustment``      — stock-take correction
      - ``maker_production``— maker production consumption and output
      - ``recipe_picking``  — ingredients taken for cooking, and put back when
        a pick is undone or the cooking called off (``reference_id`` is the
        picking session)
      - ``meal_plan``       — a planned product marked as eaten (``reference_id`` is
        the meal plan entry)
      - ``item_history``    — one-time backfill from ItemHistory rows
      - ``opening_balance`` — the stock a shelf held before the register knew
        it: posted once by a migration, and since by every door that adopts a
        card for a record that predates one (``reference_id`` is then that record)
      - ``import``          — the stock a record brought in from a file arrived
        with (``reference_id`` is that record)
      - ``location_relocation`` — a location that physically moved with the
        stock inside it: one movement per product, the shelf on both ends,
        quantity unchanged (``reference_id`` is the ``LocationRelocation``,
        which names the path it left and the path it reached)

    These strings are a contract: stored rows carry them, so a value is renamed only
    with a data migration. The moves register translates each one; a value without a
    label in ``frontend/src/modules/inventory/i18n`` fails
    ``moveSourceVocabulary.test.ts``.

    ``app.models.stock_move`` re-exports it.
    """

    DOCUMENT = 'document'
    ITEM = 'item'
    CORRECTION = 'correction'
    ADJUSTMENT = 'adjustment'
    MAKER_PRODUCTION = 'maker_production'
    RECIPE_PICKING = 'recipe_picking'
    MEAL_PLAN = 'meal_plan'
    ITEM_HISTORY = 'item_history'
    OPENING_BALANCE = 'opening_balance'
    IMPORT = 'import'
    LOCATION_RELOCATION = 'location_relocation'
    ITEM_DELETION = 'item_deletion'
    ITEM_RESTORE = 'item_restore'


class StockMoveDTO(BaseModel):
    """Explicit WMS stock movement record (analytics + traceability)."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    organization_id: UUID
    product_template_id: UUID
    from_location_id: UUID | None = None
    to_location_id: UUID | None = None
    quantity: Decimal
    lot_id: UUID | None = None
    #: The partner whose goods moved (consignment), or NULL for the organization's own.
    #: Product, shelf, batch and owner together name a group of stock.
    owner_id: UUID | None = None
    #: The date of the goods that left, as the draw ranked them.
    expiry_date: date | None = None
    #: Why the stock left, on a removal: ``USED``, ``DISPOSED`` or ``OTHER``.
    #: NULL on arrivals and unexplained changes.
    reason: str | None = None
    state: str
    reference_type: str | None = None
    reference_id: UUID | None = None
    created_by: UUID | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None
    completed_at: datetime | None = None


class StockMoveRowDTO(StockMoveDTO):
    """A movement as a person reads it, not as five identifiers.

    The names are read in the same statement as the row (see
    ``stock_moves_service.list_rows_for_org_async``). Each is optional: a delivery from
    outside has no origin, a product without batches no batch, a background write no
    person. The source is ``reference_type`` and ``reference_id``, its number
    ``reference_label``.
    """

    product_name: str | None = None
    uom_symbol: str | None = None
    #: The category of that unit, and what one piece measures, so a part of a piece can
    #: read as "30 g", not "0.15 pcs". Both stay empty when the product's card does not
    #: say. Never named "value": this row carries no money.
    uom_category_name: str | None = None
    piece_measure: Decimal | None = None
    piece_measure_unit: str | None = None
    from_location_name: str | None = None
    to_location_name: str | None = None
    #: The path an end had when the goods moved, set only where the location, or one
    #: above it, has physically moved since. ``None``: today's path.
    from_location_path: str | None = None
    to_location_path: str | None = None
    lot_name: str | None = None
    user_name: str | None = None
    #: The API key that made the change, when one did, and what its caller wrote about
    #: why. ``user_name`` is then the key's owner.
    api_key_name: str | None = None
    note: str | None = None
    #: Set on a ``location_relocation`` movement: the moved location's name and the
    #: paths it left and reached.
    relocated_location_name: str | None = None
    relocated_from_path: str | None = None
    relocated_to_path: str | None = None
    #: The number a person knows the source by, from the ``LotTraceSource`` of its
    #: ``reference_type``. Filled by ``GET /stock-moves``; ``None`` where no module
    #: names that type or the source has no number.
    reference_label: str | None = None


class StockMovePostedGroupDTO(BaseModel):
    """One group of stock a source filled, and when it last filled it.

    The group is product, shelf, batch and owner: a later movement has to leave from the
    same one to have used the goods. One row per group, not per movement. ``posted_at``
    is when the last row landed in it, the clock a later departure is compared against.
    """

    product_template_id: UUID
    to_location_id: UUID
    lot_id: UUID | None = None
    owner_id: UUID | None = None
    posted_at: datetime


class LotLocationDTO(BaseModel):
    """How much of one batch is standing in one place."""

    model_config = ConfigDict(from_attributes=True)

    location_id: UUID
    location_name: str | None = None
    quantity: Decimal = Decimal('0')
    reserved_quantity: Decimal = Decimal('0')


class LotStatusEventDTO(BaseModel):
    """One decision about a batch, as a person reads it: an entry of
    ``meta_data['status_history']`` with the author's name resolved.
    """

    status: str
    reason: str | None = None
    at: datetime | None = None
    by_name: str | None = None


class StockLotDetailDTO(StockLotDTO):
    """A batch with the two things a recall asks for beyond its own fields.

    ``on_hand`` and ``locations`` come from the records, not from the ledger, so a
    reader can see whether the two agree.
    """

    product_name: str | None = None
    uom_symbol: str | None = None
    on_hand: Decimal = Decimal('0')
    locations: list[LotLocationDTO] = []
    #: The decisions the batch went through, newest first.
    status_history: list[LotStatusEventDTO] = []


class LotTraceReferenceDTO(BaseModel):
    """What the module that wrote a movement says its source is.

    Answered by a ``LotTraceSource`` (``app.core.lot_trace``). The partner's name and
    address are the ones the source recorded at the time (a document's snapshot); left
    empty, the trace reads the partner record.
    """

    label: str | None = None
    partner_id: UUID | None = None
    partner_name: str | None = None
    partner_address: dict[str, Any] | None = None


class LotTraceProducedLotDTO(BaseModel):
    """A batch a transforming source made, and how much of it."""

    lot_id: UUID
    lot_name: str
    product_name: str | None = None
    uom_symbol: str | None = None
    quantity: Decimal


class LotTraceEntryDTO(BaseModel):
    """One source that brought the batch in or sent it out, netted.

    Every movement of the batch under one reference is summed; a source that nets to
    nothing is not listed. Movements between two shelves of the organization are left
    out.
    """

    direction: str  # 'in' | 'out'
    reference_type: str | None = None
    reference_id: UUID | None = None
    label: str | None = None
    partner_id: UUID | None = None
    partner_name: str | None = None
    partner_address: str | None = None
    #: The last movement under the reference — when the goods crossed.
    moved_at: datetime
    quantity: Decimal
    #: The batches a transforming source made from this one.
    produced: list[LotTraceProducedLotDTO] = []


class LotTraceLotDTO(BaseModel):
    """One batch's step back and step forward."""

    lot_id: UUID
    lot_name: str
    product_name: str | None = None
    uom_symbol: str | None = None
    expiry_date: date | None = None
    #: The batch this one was made from; None for the batch asked about.
    made_from_lot_id: UUID | None = None
    received: list[LotTraceEntryDTO] = []
    sent: list[LotTraceEntryDTO] = []


class LotTraceDTO(BaseModel):
    """A batch's trace for a recall.

    ``lots`` is breadth-first: the batch asked about, then every batch a production run
    made from it, then theirs. ``truncated`` says the walk stopped at its limit and the
    trace is incomplete.
    """

    lot_id: UUID
    lots: list[LotTraceLotDTO]
    truncated: bool = False


class StockAsOfRowDTO(BaseModel):
    """One product, as it stood on a given day."""

    model_config = ConfigDict(from_attributes=True)

    product_template_id: UUID
    product_name: str | None = None
    uom_symbol: str | None = None
    quantity: Decimal = Decimal('0')
    #: None where the organization keeps no cost history — see the report.
    value: Decimal | None = None


class StockAsOfReportDTO(BaseModel):
    """What the warehouse held on a date, and what it was worth.

    ``complete_from`` is the oldest movement the ledger holds. A date before it is
    refused, not answered.
    """

    model_config = ConfigDict(from_attributes=True)

    as_of: datetime
    generated_at: datetime
    complete_from: datetime
    organization_name: str | None = None
    currency: str | None = None
    #: ``valuation_layers`` where the organization posts layers, else None. Never
    #: ``purchase_price``: a form field cannot say what a shelf was worth in the past.
    value_source: str | None = None
    #: Rows left out of the total because their currency is not the organization's.
    excluded_currency_rows: int = 0
    #: Products left out of the amounts because their priced cost history is kept only
    #: in another currency.
    excluded_currency_products: int = 0
    #: The currencies those rows and products are priced in.
    excluded_currencies: list[str] = []
    #: The value of every row, whichever page ``items`` holds, plus what production runs
    #: still under way that day held.
    total_value: Decimal | None = None
    #: The part of ``total_value`` held by those runs, which belongs to no row. None
    #: when there was none.
    work_in_progress_value: Decimal | None = None
    #: One page of the rows, in name order. The files carry every row.
    items: list[StockAsOfRowDTO] = []
    total: int = 0
    limit: int | None = None
    offset: int = 0
    has_more: bool = False
    #: Rows whose value nobody can state, counted over every row.
    unpriced: int = 0


class StockValueMovementDTO(BaseModel):
    """What the stock was worth when a period opened, what moved it, and what it was
    worth when it closed.

    Every movement is signed as it changes the value, so ``opening_value`` plus every
    movement field is ``closing_value`` to the cent. ``other_changes`` is the rest that
    receipts and issues do not account for, such as a cost added to a receipt after it
    was posted; 0.00 when there was none. All figures are None, not zero, where the
    organization keeps no cost history (``value_source`` is None).
    """

    model_config = ConfigDict(from_attributes=True)

    date_from: date
    date_to: date
    generated_at: datetime
    complete_from: datetime
    organization_name: str | None = None
    currency: str | None = None
    value_source: str | None = None
    #: Receipts in the period left out because their currency is not the organization's.
    excluded_currency_receipts: int = 0
    #: Issues in the period left out for the same reason, those posted before a currency
    #: change among them.
    excluded_currency_issues: int = 0
    #: Products on the last day whose priced history is kept only in another currency,
    #: left out for that reason even when nothing moved.
    excluded_currency_products: int = 0
    #: The currencies those movements and products are priced in.
    excluded_currencies: list[str] = []
    #: The stock-on-a-date figure for the evening before ``date_from``.
    opening_value: Decimal | None = None
    #: Goods that came in from outside.
    receipts: Decimal | None = None
    #: Goods the organization's own books put back on the shelf: what a run made,
    #: ingredients returned, a return taken in, a quantity raised by hand or by a count.
    internal_receipts: Decimal | None = None
    used: Decimal | None = None
    disposed: Decimal | None = None
    #: Goods that left against a document line — a dispatch or a delivery.
    dispatched: Decimal | None = None
    #: Every other way stock left: counted shortages, corrections. The layers keep no
    #: reason, so the two cannot be told apart.
    other_issues: Decimal | None = None
    #: What production runs under way held at the close, less at the opening.
    work_in_progress_change: Decimal | None = None
    other_changes: Decimal | None = None
    #: The stock-on-a-date figure for ``date_to``.
    closing_value: Decimal | None = None


class StockAgeEntryDTO(BaseModel):
    """One receipt entry — a single StockMove for a product, with age.

    Built from moves with no ``from_location_id`` (external receipts), so the aging
    report is per receipt, not per current quant.
    """

    model_config = ConfigDict(from_attributes=True)

    move_id: UUID
    received_at: datetime
    quantity: Decimal
    location_id: UUID | None = None
    lot_id: UUID | None = None
    reference_type: str | None = None
    days_in_stock: int


class StockAgeBucketDTO(BaseModel):
    """Aggregated bucket of stock by age range; ``max_days=None`` is an open upper bound
    (``180+``).
    """

    model_config = ConfigDict(from_attributes=True)

    label: str
    min_days: int
    max_days: int | None = None
    quantity: Decimal
    move_count: int


class ReservedSliceDTO(BaseModel):
    """One slice a reservation locked: its lot, its owner, its quantity.

    ``reservation_id`` names the hold, for giving it back. ``None`` when the reservation
    was made without a document: no row records it.
    """

    reservation_id: UUID | None = None
    lot_id: UUID | None = None
    owner_id: UUID | None = None
    quantity: Decimal


class ReservationResultDTO(BaseModel):
    """Outcome of an atomic stock reservation attempt.

    ``unreserved_quantity`` is the shortfall when the request could not be fully
    satisfied.
    """

    reserved: list[ReservedSliceDTO] = Field(default_factory=list)
    unreserved_quantity: Decimal = Decimal('0')
    success: bool = True
    message: str = ''


class ReservationDTO(BaseModel):
    """Per-document stock reservation record, named by lot and owner the way the stock
    it holds is counted.
    """

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    organization_id: UUID
    document_id: UUID
    document_line_id: UUID | None = None
    product_template_id: UUID | None = None
    location_id: UUID | None = None
    lot_id: UUID | None = None
    owner_id: UUID | None = None
    quantity: Decimal
    created_at: datetime | None = None


class DocumentReservationHoldDTO(BaseModel):
    """What one document holds at one product on one shelf, as a sum.

    One row per (document, product, shelf), however many reservations make it up. The
    document's own number and date are not here: the document belongs to its module.
    """

    model_config = ConfigDict(from_attributes=True)

    document_id: UUID
    product_template_id: UUID
    location_id: UUID
    quantity: Decimal
    product_name: str
    uom_symbol: str | None = None
    location_name: str
