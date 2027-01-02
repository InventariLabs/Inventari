"""The shapes the warehouse services pass to each other as dictionaries."""

from collections.abc import Hashable
from datetime import date, datetime
from decimal import Decimal
from typing import Any, NotRequired, TypedDict
from uuid import UUID


class ScanAnswer(TypedDict):
    """What a scan, or a quantity keyed in by hand, answers.

    The quantity comes under the direction's own name: exactly one of
    ``picked_quantity`` and ``received_quantity``.
    """

    status: str
    line_id: str | None
    product_name: str | None
    picked_quantity: NotRequired[float]
    received_quantity: NotRequired[float]
    expected_quantity: float
    uom_symbol: str | None
    bin_location: str | None
    lot_name: str | None
    planned_lot_name: str | None
    expiry_date: date | None
    known_expiry_date: date | None
    lot_known: bool
    shelf: str | None
    shelf_id: str | None
    code: str | None
    lot_unclear: bool
    session_complete: bool
    message: str


class ShortReceiveDetail(TypedDict, total=False):
    """What a keyed-in receipt says beyond its quantity."""

    discrepancy_code: str | None
    discrepancy_reason: str | None
    may_exceed_over_receipt: bool
    replace_scans: bool
    #: Left out or None: the line keeps what it already holds back.
    held_quantity: Decimal | None


class PickLineFields(TypedDict, total=False):
    """What building a session line reads off its document line.

    Receiving fills only the shelf text; picking adds the group and lot it plans
    from, where the line names a product in stock.
    """

    anchor_id: UUID | None
    lot_id: UUID | None
    expiry_date: date | None
    planned_lot_name: str | None
    bin_location: str | None
    location_id: UUID | None


class Shortfall(TypedDict):
    """The figures of a stock refusal, written the way the screen writes them."""

    available: str
    needed: str
    missing: str


class UndatedLine(TypedDict):
    """A receipt line that needs an expiry date before it can be booked."""

    line_id: str
    line_number: int
    product: str


class CorrectionDelta(TypedDict):
    """How much one line of the original document is restated by.

    The line is named by ``original_line_number``, or by ``line_number``.
    """

    quantity_delta: Decimal
    original_line_number: NotRequired[int]
    line_number: NotRequired[int]
    notes: NotRequired[str | None]


class ReturnedLine(TypedDict):
    """How much of one line of the original document comes back."""

    original_line_number: int
    return_quantity: Decimal
    reason: NotRequired[str | None]


class SiblingLine(TypedDict, total=False):
    """The columns in which a split-off line differs from the one it left."""

    source_location_id: UUID | None
    item_id: UUID | None
    batch_number: str | None
    expiry_date: date | None
    quantity: Decimal
    expected_quantity: Decimal
    done_quantity: Decimal
    held_quantity: Decimal
    discrepancy_code: str | None


class AskedLine(TypedDict):
    """One product of a request as its document keeps it, quantities as text."""

    product_template_id: str
    name: str
    quantity: str
    uom_symbol: str | None
    #: Once the request is issued: what was handed over.
    issued_quantity: NotRequired[str]


class PeriodEventData(TypedDict):
    """One closing or reopening of a month."""

    closed: bool
    at: datetime
    by: str | None
    notes: str | None


class PeriodData(TypedDict):
    """One inventory period and who closed or reopened it."""

    id: UUID
    year: int
    month: int
    is_closed: bool
    closed_at: datetime | None
    closed_by: str | None
    reopened_at: datetime | None
    reopened_by: str | None
    notes: str | None
    history: list[PeriodEventData]


class PickListRow(TypedDict):
    """One line of a printed pick list, in walk order."""

    shelf_code: str | None
    shelf_name: str | None
    quantity: Decimal
    unit: str | None
    name: str | None
    sku: str | None
    lot: str | None
    document_number: str


class ProductHit(TypedDict):
    """A product the document line picker offers."""

    product_template_id: str | None
    item_id: str | None
    available_quantity: Decimal | None
    name: str
    sku: str | None
    barcode: str | None
    brand: str | None
    uom_id: str | None
    uom_symbol: str | None
    image_url: str | None
    is_stub: bool
    purchase_price: NotRequired[Decimal | None]
    batch_number: NotRequired[str | None]


class StockHit(ProductHit):
    """A stock record the picker offers, with where it stands."""

    merged: bool
    added_date: date | None
    expiry_date: str | None
    serial_number: str | None
    label_code: str | None
    location_id: str
    location_name: str | None
    at_partner_name: str | None
    #: The record's batch; kept out of the answer.
    lot_id: str | None
    shelf_quantity: NotRequired[Decimal]
    lot_quantity: NotRequired[Decimal]
    batchless_quantity: NotRequired[Decimal]
    undated_quantity: NotRequired[Decimal]


class UnstockedRow(TypedDict):
    """An imported row whose line found no stock record to take from."""

    row: int
    name: str | None


class ImportedLine(TypedDict):
    """A line an import built, with everything the line form holds."""

    id: str
    name: str | None
    brand: str | None
    barcode: str | None
    quantity: str
    product_template_id: str | None
    product_name: str | None
    item_id: str | None
    uom_id: str | None
    unit_price: str | None
    tax_rate: str | None
    batch_number: str | None
    expiry_date: date | None


class ImportReport(TypedDict):
    """What became of the rows of an imported sheet."""

    imported: int
    matched: int
    unmatched: int
    stubs_created: int
    failed: int
    # The shape of ``refusal_row``, which every spreadsheet import shares.
    errors: list[dict[str, Any]]
    refused_file: dict[str, str] | None
    no_stock: list[UnstockedRow]


class ImportedLines(ImportReport):
    """An import into document lines."""

    lines: list[ImportedLine]


class OpeningStockOutcome(ImportReport):
    """An opening-stock sheet: one draft receipt, or none."""

    total: int
    document_id: str | None
    number: str | None


class PastedPreview(TypedDict):
    """The first rows of pasted text, for the column mapping step."""

    headers: list[str]
    preview_rows: list[dict[Hashable, object]]
    preview_rows_as_written: list[dict[Hashable, object]]
    total_rows: int


class WorkStage(TypedDict):
    """Where the work on a document stands, and what it asks for next."""

    work_stage: str
    next_action: str | None
    stage_holder_name: str | None
    stage_holder_id: UUID | None


class TaxSummaryLine(TypedDict):
    """The completed lines of one tax rate, added up."""

    tax_rate: Decimal
    net: Decimal
    tax: Decimal
    gross: Decimal
    line_count: int


class UnitTotal(TypedDict):
    """The quantities of the lines that share a unit."""

    symbol: str | None
    expected: Decimal
    ordered: Decimal
    done: Decimal


class PrintedPackageLine(TypedDict):
    """One line of a package, as the packing slip prints it."""

    line_number: int
    name: str | None
    sku: str | None
    barcode: str | None
    batch_number: str | None
    quantity: Decimal
    unit: str | None


class PrintedPackage(TypedDict):
    """A package on the packing slip, with the barcode of its code."""

    number: int
    count: int
    code: str
    weight_kg: Decimal | None
    code128_img: object
    code128_width_mm: object
    code128_height_mm: object
    lines: list[PrintedPackageLine]


class OccupancyEntry(TypedDict):
    """One product's share of a shelf."""

    product_template_id: UUID
    product_template_name: str | None
    product_unit_symbol: str | None
    quantity: Decimal
    max_quantity: Decimal | None
    share: int | None


class OccupancyCell(TypedDict):
    """How full one shelf is, product by product."""

    location_id: UUID
    location_name: str | None
    entries: list[OccupancyEntry]
    capacity_product_name: str | None
    capacity_used: Decimal | None
    capacity_max: Decimal | None
    fill: int | None
    status: str
    unmeasured: bool
    capped_products: int
    products: int
    items_count: int


class ShelfSummary(TypedDict):
    """The shelves under one location, counted."""

    shelves: int
    with_limit: int
    full: int
    over: int
    empty: int
    average_fill: int | None
