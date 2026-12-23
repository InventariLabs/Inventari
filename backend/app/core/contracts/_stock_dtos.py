from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from enum import StrEnum
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class IncomingSupplyDTO(BaseModel):
    """Goods on their way to the shelf: a planned run, or a purchase order line.

    What production and purchasing answer a module that promises goods it does
    not hold yet. Quantities are in the product's stock unit.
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
    """What stands on one shelf, told the way a map of a whole floor needs it.

    A floor of two thousand shelves holds hundreds of thousands of product
    groups, and a reader that draws one tile per shelf needs three things of
    each, not the groups themselves: how many products stand there, which one
    when it is one, and the quantities of the products it asked about.
    """

    location_id: UUID
    #: Products with stock on the shelf (a positive quantity).
    products: int
    #: The product, when exactly one stands there, and its quantity.
    only_product_template_id: UUID | None = None
    only_quantity: Decimal | None = None
    #: Each product the caller named that the shelf holds records of, summed
    #: whatever the sign: a limit is weighed against what is there.
    quantities: dict[UUID, Decimal] = {}


class StockQuantRowDTO(BaseModel):
    """A shelf as a person reads it, not as five identifiers.

    Deliberately not a subclass of :class:`StockQuantDTO`: that one carries
    ``available_quantity`` as a Python property, which a response model does
    not serialise, and the whole point of this row is that the promise is a
    column of its own.

    The names are read in the same statement as the row — resolving them per
    row would cost four lookups a row on a page of five hundred.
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
    #: Why a picker may not touch it — a recalled batch is invisible on the
    #: shelf otherwise, and the refusal only arrives at picking time.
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

    Picking names a shelf with a product on it (the group: organization,
    product, shelf — the row ``stock_anchors`` locks) and the batch the
    picker is to take, not a row of the quant table. ``anchor_id`` is
    ``None`` for a group nothing has stocked yet, and the lot is
    ``None`` for stock that carries no batch: both stay ``None`` on a
    line planned against an empty shelf.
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

    Only ``ACTIVE`` stock may be consumed, reserved or picked. Every other
    value means the goods physically exist but are operationally held.

    Lives here rather than in ``app.models`` so that modules — which the
    import lint keeps out of ``app.models`` — can name the values of a field
    the contract already hands them. Re-exported from
    ``app.models.stock_lot`` for callers on that import path.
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
    #: Why the batch is in that state — read from the status history, and
    #: only when the newest entry is about the state the batch is in now.
    #: A status without one is a decision nobody can review.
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

    The grain is a batch, on a shelf, of an owner. A draw on every shelf of
    a product (a production run) says where each part came from and whose
    goods it was, because the caller has to be able to answer both.
    """

    lot_id: UUID | None = None
    consumed: Decimal
    location_id: UUID | None = None
    owner_id: UUID | None = None
    #: Set on stock that carries no batch: the date its records were
    #: received with. A batch's date is the batch's.
    expiry_date: date | None = None
    # Set by a plan read record by record (``plan_draw_async`` with
    # ``by_record``): the stock record that gives this part. A draw that
    # took stock with no batch names the first record of each date.
    record_id: UUID | None = None


class RecordPostDTO(BaseModel):
    """One record a stock movement is, and the number it says afterwards.

    Handed to ``core_api.stock.post_movement_async`` by the door that knows
    the record: the number was read under the record's own lock, and the
    write lands inside the movement's anchor locks, beside the movement —
    one operation, one transition of the pair (record,
    ledger), not the record changed by the door and the ledger settled by
    the service afterwards.
    """

    item_id: UUID
    new_quantity: Decimal
    #: The change's history row. An addition the caller bought — not one it
    #: moved or made — says ``purchase: True`` here; the reports of what was
    #: spent count the added quantity in the window it happened.
    history: dict[str, Any] | None = None
    source_document_id: UUID | None = None
    #: A record the movement leaves with nothing is filed under the Consumed
    #: place, like one used up by hand (a run's reversal taking its output
    #: back, a correction undoing a receipt).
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

    One value exists: every writer lands a row directly at ``DONE`` —
    receipts, deliveries, manual quantity edits, stock-take corrections,
    production. Nothing transitions the column; the other lifecycle
    names were declared and never implemented, so they are not declared
    here anymore.

    Lives here rather than in ``app.models`` so that modules — which the
    import lint keeps out of ``app.models`` — can name the values of a
    field the contract already hands them. Re-exported from
    ``app.models.stock_move`` for callers on that import path.
    """

    DONE = 'done'


class StockMoveReferenceType(StrEnum):
    """Values written to ``StockMoveDTO.reference_type``.

    The column is free-form (no DB enum, no FK); this enum documents
    what actually lands there, and nothing else is declared:

      - ``document``        — document execution (receipt/delivery lines)
      - ``item``            — a record's stock changed by hand through its
        own door: opening stock, a step added, a use, a disposal, a move
        (``reference_id`` is the record)
      - ``correction``      — a quantity corrected by hand in the record's
        edit form (``reference_id`` is the record); it corrects the shelf
        rather than goods arriving from outside or leaving it
      - ``item_deletion``   — what a record held, leaving as it is deleted
      - ``item_restore``    — the same stock coming back as it is restored
        (for both, ``reference_id`` is the record)
      - ``adjustment``      — stock-take correction
      - ``maker_production``— maker production consumption and output
      - ``recipe_picking``  — ingredients taken for cooking, and put back when
        a pick is undone or the cooking called off (``reference_id`` is the
        picking session)
      - ``item_history``    — one-time backfill from ItemHistory rows
      - ``opening_balance`` — the stock a shelf held before the register knew
        it, posted once by the archived ``openbal01`` migration and since by every door
        that adopts a card for a record that predates one
        (``reference_id`` is then that record)
      - ``import``          — the stock a record brought in from a file arrived
        with (``reference_id`` is that record)
      - ``location_relocation`` — a location that physically moved with the
        stock inside it: one movement per product, the shelf on both ends,
        quantity unchanged (``reference_id`` is the ``LocationRelocation``,
        which names the path it left and the path it reached)

    These strings are a contract, not an internal label: the moves
    register shows the value's translation in its SOURCE column, and rows
    carrying every one of them are already in the field. So a value here
    is renamed only with a data migration, and the frontend follows this
    list rather than the other way round — adding one without a label in
    ``frontend/src/modules/inventory/i18n`` fails
    ``moveSourceVocabulary.test.ts``, which reads this class here in the
    contracts rather than in the model.

    Re-exported from ``app.models.stock_move`` for callers on that import
    path.
    """

    DOCUMENT = 'document'
    ITEM = 'item'
    CORRECTION = 'correction'
    ADJUSTMENT = 'adjustment'
    MAKER_PRODUCTION = 'maker_production'
    RECIPE_PICKING = 'recipe_picking'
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
    #: The partner whose goods moved (consignment), or NULL for the
    #: organization's own. The line posts one record per batch and owner, so
    #: a group of stock is named by all four of product, shelf, batch and
    #: owner — a reader comparing one group must see this one too.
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
    ``stock_moves_service.list_rows_for_org_async``): resolving them per row
    would cost five lookups a row on a page of up to five hundred.

    Every one of them is optional because the movement it describes may not
    have that end at all — a delivery from outside has no origin, a product
    without batches has no batch, and a row written by a background path has
    nobody's name on it. What the source *is* stays ``reference_type`` and
    ``reference_id``; its number is the owning module's to give, in
    ``reference_label``.
    """

    product_name: str | None = None
    uom_symbol: str | None = None
    #: The category of that unit, and what one piece measures: with them a
    #: part of a piece reads as "30 g" beside the list's "170 g", not as
    #: "0.15 pcs". Both stay empty for a product whose card says nothing.
    #: Named as the audit snapshot names them, and never "value": this row
    #: carries no money, so not even a field name may suggest it does.
    uom_category_name: str | None = None
    piece_measure: Decimal | None = None
    piece_measure_unit: str | None = None
    from_location_name: str | None = None
    to_location_name: str | None = None
    #: The path an end had when the goods moved, set only where it is not the
    #: path today: the location, or one above it, physically moved since.
    #: ``None`` means today's path is the one it had.
    from_location_path: str | None = None
    to_location_path: str | None = None
    lot_name: str | None = None
    user_name: str | None = None
    #: The API key that made the change, when one did, and what its caller
    #: wrote about why. ``user_name`` is then the key's owner.
    api_key_name: str | None = None
    note: str | None = None
    #: A movement of a location that physically moved (``reference_type``
    #: ``location_relocation``): its name and the paths it left and reached,
    #: which the shelf on both ends of the row cannot say.
    relocated_location_name: str | None = None
    relocated_from_path: str | None = None
    relocated_to_path: str | None = None
    #: The number a person knows the source by (a document's, a production
    #: run's), from the ``LotTraceSource`` of its ``reference_type``. Filled
    #: by ``GET /stock-moves``; ``None`` where no module names that type or
    #: the source has no number.
    reference_label: str | None = None


class StockMovePostedGroupDTO(BaseModel):
    """One group of stock a source filled, and when it last filled it.

    A movement says what landed where: the product, the shelf it landed on,
    the batch and the owner. Those four together are a group of stock, and a
    later movement has to leave from that same group to have used the goods.
    One source may fill the same group more than once, so this is the
    ledger's reading of a source — one row per group, not per movement.

    ``posted_at`` is the moment the last row landed in the group, which is
    the clock a later departure is compared against. The read is not a page:
    a caller asking whether the stock a document posted has since been used
    has to see every group, because a finite sample drops the oldest group
    whole — and the oldest goods are the ones most likely to have moved on.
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
    """One decision about a batch, as a person reads it.

    The entry in ``meta_data['status_history']`` stores the author as a bare
    UUID and the moment as an ISO string; the reader gets the name resolved
    and the moment typed.
    """

    status: str
    reason: str | None = None
    at: datetime | None = None
    by_name: str | None = None


class StockLotDetailDTO(StockLotDTO):
    """A batch with the two things a recall asks for beyond its own fields.

    ``on_hand`` and ``locations`` come from the records, not from replaying
    the ledger: the shelf is its own record, and the point of putting the
    two next to each other is that a reader can see whether they agree.
    """

    product_name: str | None = None
    uom_symbol: str | None = None
    on_hand: Decimal = Decimal('0')
    locations: list[LotLocationDTO] = []
    #: The decisions the batch went through, newest first — the quarantine
    #: with its reason, author and day that the ledger of movements never
    #: held.
    status_history: list[LotStatusEventDTO] = []


class LotTraceReferenceDTO(BaseModel):
    """What the module that wrote a movement says its source is.

    Answered by a ``LotTraceSource`` (``app.core.lot_trace``) for one
    reference: the number a person finds on the paper, and the partner on the
    other side. The partner's name and address are the ones the source
    recorded at the time when it has them (a document's snapshot); left empty,
    the trace reads them from the partner record.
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

    Every movement of the batch under one reference is summed: a run undone
    nets to nothing and is not listed, and a delivery picked from three shelves
    is one line. Movements between two shelves of the organization are not
    here at all — the goods stayed in the house.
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
    """A batch's trace for a recall: the batch first, then what was made of it.

    ``lots`` is breadth-first: the batch asked about, then every batch a
    production run made from it, then theirs. ``truncated`` says the walk
    stopped at its limit — the reader is told rather than handed a trace that
    looks complete.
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

    ``complete_from`` is the boundary the ledger can answer from — the
    oldest movement it holds. A date before it is refused rather than
    answered: calm numbers for a year nothing was recorded in are more
    dangerous than a refusal.
    """

    model_config = ConfigDict(from_attributes=True)

    as_of: datetime
    generated_at: datetime
    complete_from: datetime
    organization_name: str | None = None
    currency: str | None = None
    #: ``valuation_layers`` — the same name every other value report uses
    #: for the ledger — where the organization posts layers, else None.
    #: Never ``purchase_price``: that is a field on a form today and cannot
    #: say what a shelf was worth last month.
    value_source: str | None = None
    #: Rows left out of the total because their currency is not the
    #: organization's — two currencies do not add.
    excluded_currency_rows: int = 0
    #: Products whose priced cost history is kept only in another currency.
    #: Their amounts are left out for that reason, not because no history
    #: exists, and the screen says so.
    excluded_currency_products: int = 0
    #: The currencies those rows and products are priced in, so the reader
    #: sees which money the amounts are in instead of a bare zero.
    excluded_currencies: list[str] = []
    #: The value of every row, whichever page ``items`` holds, plus what
    #: production runs that were started and not yet finished still held.
    total_value: Decimal | None = None
    #: The part of ``total_value`` that belongs to no row: what runs under way
    #: held that day. None when there was none.
    work_in_progress_value: Decimal | None = None
    #: One page of the rows, in name order: ``limit`` of them from
    #: ``offset``, out of ``total``. The files carry every row.
    items: list[StockAsOfRowDTO] = []
    total: int = 0
    limit: int | None = None
    offset: int = 0
    has_more: bool = False
    #: Rows whose value nobody can state, counted over every row.
    unpriced: int = 0


class StockValueMovementDTO(BaseModel):
    """What the stock was worth when a period opened, what moved it, and what
    it was worth when it closed.

    Every movement is signed as it changes the value: what came in is
    positive, what left is negative, so ``opening_value`` plus every
    movement field is ``closing_value`` to the cent. ``other_changes``
    is what is left to make that true — the part of the closing that the
    layers' own receipts and issues do not account for, such as a cost
    added to a receipt after it was posted; it is 0.00 when nothing of the
    kind happened. All of the figures are None where the organization keeps
    no cost history (``value_source`` is None): there is nothing to state,
    and zeros would state it.
    """

    model_config = ConfigDict(from_attributes=True)

    date_from: date
    date_to: date
    generated_at: datetime
    complete_from: datetime
    organization_name: str | None = None
    currency: str | None = None
    value_source: str | None = None
    #: Receipts in the period left out because their currency is not the
    #: organization's — two currencies do not add.
    excluded_currency_receipts: int = 0
    #: Issues in the period left out for the same reason. An outflow posted
    #: before a currency change is not an issue of the new currency either.
    excluded_currency_issues: int = 0
    #: Products on the last day whose priced history is kept only in another
    #: currency. A period in which nothing moved still has a shelf, and its
    #: amounts are left out for their currency, not because no history exists.
    excluded_currency_products: int = 0
    #: The currencies those movements and products are priced in, named for
    #: the reader.
    excluded_currencies: list[str] = []
    #: The stock-on-a-date figure for the evening before ``date_from``.
    opening_value: Decimal | None = None
    #: Goods that came in from outside.
    receipts: Decimal | None = None
    #: Goods the organization's own books put back on the shelf: what a
    #: production run made, ingredients returned, a return taken in, a
    #: quantity raised by hand or by a count.
    internal_receipts: Decimal | None = None
    used: Decimal | None = None
    disposed: Decimal | None = None
    #: Goods that left against a document line — a dispatch or a delivery.
    dispatched: Decimal | None = None
    #: Every other way stock left: counted shortages, corrections. The layer
    #: keeps no reason for those, so a count difference cannot be told from
    #: any other correction.
    other_issues: Decimal | None = None
    #: What production runs under way held at the close, less at the opening.
    work_in_progress_change: Decimal | None = None
    other_changes: Decimal | None = None
    #: The stock-on-a-date figure for ``date_to``.
    closing_value: Decimal | None = None


class StockAgeEntryDTO(BaseModel):
    """One receipt entry — a single StockMove for a product, with age.

    Built from StockMove rows where ``from_location_id IS NULL``
    (external receipts) so the aging report is per-receipt rather
    than per-current-quant.  ``days_in_stock`` is computed at query
    time, not stored.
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
    """Aggregated bucket of stock by age range (for aging reports).

    Open-ended upper bound (e.g. ``180+``) is represented by
    ``max_days=None``.
    """

    model_config = ConfigDict(from_attributes=True)

    label: str
    min_days: int
    max_days: int | None = None
    quantity: Decimal
    move_count: int


class ReservedSliceDTO(BaseModel):
    """One slice a reservation locked: its lot, its owner, its quantity.

    The row that records it is the reservation's own id, so a caller that
    has to give a hold back — or say which hold it means — names the row
    and never a quant: a hold is named by its own row. ``reservation_id`` is
    ``None`` when the reservation was made without a document, because
    then no row exists to name.
    """

    reservation_id: UUID | None = None
    lot_id: UUID | None = None
    owner_id: UUID | None = None
    quantity: Decimal


class ReservationResultDTO(BaseModel):
    """Outcome of an atomic stock reservation attempt.

    ``reserved`` holds one :class:`ReservedSliceDTO` per slice the
    reservation locked — lot, owner, quantity and the row that records
    it; ``unreserved_quantity`` is the shortfall when the request could
    not be fully satisfied.
    """

    reserved: list[ReservedSliceDTO] = Field(default_factory=list)
    unreserved_quantity: Decimal = Decimal('0')
    success: bool = True
    message: str = ''


class ReservationDTO(BaseModel):
    """Per-document stock reservation record.

    Named by lot and owner, the way the stock it holds is counted, and by
    its own row id. There is no quant reference in the
    contract: after the record migration nothing reads one, and a
    contract that named it would keep the id alive in every caller.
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

    The reservations a document owns are several rows whenever it held the
    same group twice; this is one row per (document, product, shelf), which
    is the grain a screen shows a hold at. The product, the shelf and the
    unit come with the row — read in the same statement, because resolving
    them per row would be three lookups per hold across a screen of held
    documents.

    The document's own number and date are not here: the document table
    belongs to the module that owns the document, and this contract stays
    on the stock side of the join.
    """

    model_config = ConfigDict(from_attributes=True)

    document_id: UUID
    product_template_id: UUID
    location_id: UUID
    quantity: Decimal
    product_name: str
    uom_symbol: str | None = None
    location_name: str
