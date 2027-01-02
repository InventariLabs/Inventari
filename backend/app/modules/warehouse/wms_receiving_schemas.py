from datetime import date, datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.core.module_sdk import ScannedCode

from .models import DocumentDiscrepancyCode

#: Receiving's words for line states; stored lines use the picking ones and the
#: router translates. Spelled out so the client's union is checked against it.
ReceiveLineStatus = Literal['pending', 'received', 'short', 'skipped']


class WmsReceiveLotPart(BaseModel):
    """One lot's share of what arrived on a line."""

    batch_number: str | None = Field(default=None, max_length=100)
    expiry_date: date | None = None
    quantity: Decimal = Field(gt=0)
    #: Sent with the ``lot_expiry_conflict`` answer: the date turned down, with
    #: ``expiry_date`` the one chosen.
    rejected_expiry_date: date | None = None


class WmsReceiveLotPartRequest(WmsReceiveLotPart):
    """One lot's share of a count sent to the server."""

    #: ``expiry_date`` is only the card's suggestion: a lot on record keeps its own.
    expiry_suggested: bool = False


class WmsReceiveLineOut(BaseModel):
    id: UUID
    document_line_id: UUID
    pick_order: int
    status: ReceiveLineStatus
    received_quantity: float
    product_name: str | None = None
    #: What to scan for this line, as on the document line.
    product_code: str | None = None
    lot_name: str | None = None
    #: What has arrived of the line, by lot and expiry; empty while nothing
    #: has arrived with either.
    parts: list[WmsReceiveLotPart] = []
    expected_quantity: float
    uom_symbol: str | None = None
    #: Of what was received, how much is held back (damage or a quality hold).
    held_quantity: float | None = None
    #: Why the line differs from expected; for a held quantity, why it is held.
    discrepancy_code: DocumentDiscrepancyCode | None = None
    #: The goods were ordered: ``expected_quantity`` is what the order still owes.
    #: Without an order it is a count somebody wrote down, not "ordered".
    from_order: bool = False
    #: ``expected_quantity`` is only a count typed on the first screen: receiving
    #: more is the true count, so no "more than expected" warning.
    expected_is_count: bool = False
    #: The line's own lot and date, and the date the product card's sealed days
    #: propose when the line names none.
    batch_number: str | None = None
    expiry_date: date | None = None
    proposed_expiry_date: date | None = None

    #: Where the goods go and who decided, from the same planner and under the
    #: same names as on ``DocumentLine``: the frontend's ``plannedPutaway`` reads
    #: both structurally.
    planned_location_id: UUID | None = None
    planned_location_name: str | None = None
    #: What a worker scans to name the planned shelf: its code or a pool label's,
    #: empty if neither. The session asks for the shelf only when this is set.
    planned_location_code: str | None = None
    planned_source: str | None = None
    planned_rule_match_key: str | None = None
    planned_rule_match_name: str | None = None
    planned_rule_warning: str | None = None
    planned_over_capacity: bool | None = None
    planned_capacity_used: Decimal | None = None
    planned_capacity_max: Decimal | None = None
    planned_shelf_fill: int | None = None
    #: The shelf named on this line; empty means follow the plan. The plan's
    #: source cannot say this, since a rule may agree with the override.
    target_location_id: UUID | None = None
    #: Offered when the plan is the document's own target and it has shelves
    #: below: ``stock``, the product already lies there; ``zone``, the shelf last
    #: received onto there. Empty when the plan names a shelf or none fits.
    suggested_location_id: UUID | None = None
    suggested_location_name: str | None = None
    suggested_source: Literal['stock', 'zone'] | None = None

    model_config = ConfigDict(from_attributes=True)


class WmsReceiveScanRequest(BaseModel):
    barcode: ScannedCode | None = None
    quantity: Decimal = Field(default=Decimal('1'), gt=0)
    #: The scanned goods' lot and expiry, also the ``needs_lot_expiry`` answer on
    #: the same scan resent. Another lot or date than the line's opens a new part.
    batch_number: str | None = Field(default=None, max_length=100)
    expiry_date: date | None = None
    #: ``expiry_date`` is only the card's suggestion: a lot on record keeps its own.
    expiry_suggested: bool = False
    #: Sent with the answer to ``lot_expiry_conflict``, as on a part.
    rejected_expiry_date: date | None = None


class WmsReceiveScanResponse(BaseModel):
    status: str
    line_id: UUID | None = None
    product_name: str | None = None
    received_quantity: float = 0
    expected_quantity: float = 0
    uom_symbol: str | None = None
    #: The shelf a shelf answer is about: the one confirmed, or the one the
    #: line waits at.
    shelf: str | None = None
    shelf_id: UUID | None = None
    #: ``lot_expiry_conflict``: the lot, the stated date and the recorded one;
    #: nothing is recorded until the call repeats with one chosen. On
    #: ``confirm_lot``, ``needs_lot_expiry`` and ``identified``: the lot and date
    #: a GS1 code carried, to be confirmed with the count.
    lot_name: str | None = None
    expiry_date: date | None = None
    known_expiry_date: date | None = None
    #: The scanned code's lot is already on record for this product, so its
    #: own date applies and the product card's suggestion is not offered.
    lot_known: bool = False
    #: The GTIN a GS1 code names the product by: what an unknown one is added
    #: under, and what the confirmed scan is sent again with.
    code: str | None = None
    #: The code's lot cannot be read off it, so it is asked for. With
    #: ``carton_code`` the GTIN names a pack: nothing is recorded and the person
    #: picks the line.
    lot_unclear: bool = False
    message: str = ''
    session_complete: bool = False


class WmsReceiveShortRequest(BaseModel):
    line_id: UUID
    #: The line's final total, not an increment. Zero is a real answer: nothing
    #: of the line arrived.
    received_quantity: Decimal = Field(ge=0)
    discrepancy_code: DocumentDiscrepancyCode | None = None
    discrepancy_reason: str | None = None
    #: How much of ``received_quantity`` is unusable (damage, quality hold). Zero
    #: makes it all ordinary stock, and the code then only explains the gap (a
    #: delivery refused at the door). Omitted keeps the line's, up to the count.
    held_quantity: Decimal | None = Field(default=None, ge=0)
    #: The total is below what was scanned and replaces it (a mistaken scan).
    replace_scans: bool = False
    #: A dated product's ``needs_lot_expiry`` answer, resent as on the scan; the
    #: lot is optional. What the count adds arrived under them.
    batch_number: str | None = Field(default=None, max_length=100)
    expiry_date: date | None = None
    #: ``expiry_date`` is only the card's suggestion: a lot on record keeps its own.
    expiry_suggested: bool = False
    rejected_expiry_date: date | None = None
    #: The lot and date speak for the whole count: goods counted before without
    #: one take it too. Goods under another lot or date keep theirs.
    whole_count: bool = False
    #: The whole count by lot, replacing what was recorded of the line. The
    #: quantities add up to ``received_quantity``.
    parts: list[WmsReceiveLotPartRequest] | None = Field(
        default=None, min_length=1, max_length=50
    )


class WmsReceiveSessionOut(BaseModel):
    id: UUID
    document_id: UUID
    assigned_to: UUID | None = None
    #: The holder's name, for a reader who has to be told who is scanning.
    assigned_to_name: str | None = None
    status: str
    started_at: datetime | None = None
    completed_at: datetime | None = None
    lines: list[WmsReceiveLineOut] = []
    total_lines: int = 0
    received_lines: int = 0
    pending_lines: int = 0
    #: Whether this session asks for the shelf's label before the product, and
    #: the shelf the last accepted label named.
    shelf_scan_required: bool = False
    confirmed_shelf_id: UUID | None = None


class WmsReceiveUndoResponse(BaseModel):
    line_id: UUID
    product_name: str | None = None
    restored_quantity: float = 0
