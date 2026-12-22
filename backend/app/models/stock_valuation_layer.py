"""Stock Valuation Layer model for AVCO costing."""

import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import TYPE_CHECKING, Any

from sqlalchemy import (
    CheckConstraint,
    ColumnElement,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Numeric,
    String,
    literal_column,
    text,
)
from sqlalchemy.ext.hybrid import hybrid_property
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base
from app.schemas.validators import PRICE_MAX, PRICE_MAX_DIGITS, PRICE_SCALE

if TYPE_CHECKING:
    from app.models.organization import Organization
    from app.models.product_template import ProductTemplate
    from app.modules.warehouse.models.document import DocumentLine

#: The date a cost layer is *about*, written as SQL so an index can hold it.
#:
#: ``document_date`` is the day a receipt belongs to; a layer with no document
#: behind it falls back to the day its row was written. Casting a
#: ``timestamptz`` to a date reads the session's ``TimeZone`` and is therefore
#: only STABLE, which no index expression may be — pinning the conversion to
#: UTC, the zone the ledger is written and read in, is what makes the
#: expression immutable and the index below possible.
LAYER_DATED_AT_SQL = "coalesce(document_date, (created_at AT TIME ZONE 'UTC')::date)"

#: The widest ``unit_cost`` the column holds — the record price's own shape,
#: since a record's price is the cost its layer opens at.
UNIT_COST_MAX = PRICE_MAX

#: The widest ``total_value`` the column holds — ``numeric(14, 2)``.
TOTAL_VALUE_MAX = Decimal('999999999999.99')


def layer_dated_at() -> ColumnElement[Any]:
    """The date a cost layer is about, as the index above stores it.

    One definition for both sides: the expressions of a query and of an index
    have to be the same tree for the planner to use one for the other, so the
    readers build theirs from this text rather than typing it again.
    """
    return literal_column(LAYER_DATED_AT_SQL)


class CostBasis:
    """Where a layer's ``unit_cost`` came from.

    An inflow with no price must not be posted at 0.00 by one caller and not at
    all by another. Both answers lie in the same direction: the
    first dilutes the average and understates the assets, the second breaks
    the equality between what is on the shelf and what the layers add up to.
    A cost that nobody stated is neither zero nor absent — it is unknown, and
    the ledger now says which of the three it is.
    """

    #: Somebody named the price — a supplier invoice, a priced document line.
    STATED = 'stated'
    #: Nobody named it, so the organization's own current rate was used.
    AVERAGE = 'average'
    #: Nobody named it and there was no rate to fall back on. The quantity is
    #: real; the value is not known and must not be read as zero. An outflow
    #: the layers could not fully cover is marked this way too, and so is one
    #: that drained layers marked this way: what it took off the books is
    #: exact, but it is not the whole cost of what left. Whether a layer is
    #: one of these is :attr:`StockValuationLayer.carries_a_cost`.
    UNKNOWN = 'unknown'
    #: An outflow, valued at what the layers it actually consumed cost.
    #: One formula, applied consistently, as IAS 2 asks. Some outgoing rows
    #: valued at the average of the layers on hand are marked ``stated``: the
    #: migration that added the column gave every row already there that one
    #: value, inflows and outflows alike, so they cannot be told apart.
    FIFO = 'fifo'


class StockValuationLayer(Base):
    """
    Tracks individual inventory receipt layers for AVCO valuation.

    Each time inventory is received, a new SVL record is created with:
    - quantity received
    - remaining_qty (decreases as inventory is consumed)
    - unit_cost at time of receipt

    AVCO is calculated as: total_value / total_quantity across all layers.
    """

    __tablename__ = 'stock_valuation_layers'
    __table_args__ = (
        # A layer holds what is left of a receipt. Less than nothing is not a
        # state it can be in, and the table enforces that, so a lost update
        # while two outflows drain it at once cannot leave damage that reads like
        # data.
        CheckConstraint('remaining_qty >= 0', name='ck_svl_remaining_not_negative'),
        # The drain reads one organization's open layers of one product
        # (``remaining_qty > 0``) and nothing else. A template id alone is
        # not unique across tenants: product templates are shared, so the
        # ledger of every organization that ever bought the goods sits under
        # the same id. Ordered by template alone the index handed the scan
        # other organizations' rows to be filtered afterwards — rows nobody
        # asked for, read one by one on the path that runs on every receipt
        # and issue. The organization comes first so the read is of the one
        # tenant that asked.
        #
        # ``ix_svl_org_template`` is now a prefix of this index and the
        # narrower one is left in place on purpose: dropping it is a
        # separate decision about a table written on every movement, not
        # something this index gets to make.
        Index(
            'ix_svl_template_remaining',
            'organization_id',
            'product_template_id',
            'remaining_qty',
        ),
        Index('ix_svl_org_template', 'organization_id', 'product_template_id'),
        # The shape the consumption and waste reports read: one organization's
        # outgoing layers, split by reason.
        Index('ix_svl_org_direction_reason', 'organization_id', 'direction', 'reason'),
        # The valuation of a day cuts on the date a layer is about and orders
        # by that same date, in three statements — the receipts it replays,
        # the count of what a foreign currency dropped, and the outflow total.
        # None of them can be served by an index on ``document_date`` alone:
        # a layer with no document behind it is dated by its write time, so
        # the cut and the sort both run over the coalesce. Without this index
        # the database reads the organization's whole cost history and sorts
        # it in memory on every call, and the report is asked for a day at a
        # time. ``id`` is a key column rather than an INCLUDE one because the
        # ordering ends on it: a covering column does not participate in the
        # sort, so the plan would still need a Sort node above it.
        # ``created_at`` is the tiebreaker the ordering names second.
        Index(
            'ix_svl_org_direction_dated_at',
            'organization_id',
            'direction',
            text(LAYER_DATED_AT_SQL),
            'created_at',
            'id',
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)

    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        index=True,
    )

    product_template_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('product_templates.id', ondelete='CASCADE'),
        index=True,
    )

    document_line_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('document_lines.id', ondelete='SET NULL'),
    )

    quantity: Mapped[Decimal] = mapped_column(Numeric(12, 3), nullable=False)
    remaining_qty: Mapped[Decimal] = mapped_column(Numeric(12, 3), nullable=False)

    unit_cost: Mapped[Decimal] = mapped_column(
        Numeric(PRICE_MAX_DIGITS, PRICE_SCALE), nullable=False
    )
    total_value: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)

    #: The receipt's business date, stated by the document — its scheduled
    #: date. FIFO consumes in business-date order, not in the order rows
    #: happened to be written; a booking typed late must not push the goods
    #: it describes to the back of the queue. NULL on layers with no
    #: document behind them (manual edits, stock-take surpluses): those fall
    #: back to their write time when the order is decided.
    document_date: Mapped[date | None] = mapped_column(Date, nullable=True)

    #: What currency ``unit_cost`` is in — and nothing else.
    #:
    #: Recorded rather than assumed. No reader takes this number for
    #: the organization's own currency, so a receipt priced in the supplier's
    #: wrote a foreign amount into the cost history where nothing could see it
    #: for what it was. NULL means the organization's currency, which is what
    #: the assumption said all along.
    currency: Mapped[str | None] = mapped_column(String(3), nullable=True)

    direction: Mapped[str] = mapped_column(String(10), nullable=False)

    #: Where ``unit_cost`` came from — see :class:`CostBasis`.
    #:
    #: Rows that predate the column are marked ``stated``. For them a receipt
    #: genuinely priced at zero and one where nobody said a price at all look
    #: the same; the column exists to keep the two apart.
    cost_basis: Mapped[str] = mapped_column(
        String(10), nullable=False, default=CostBasis.STATED
    )

    #: Why the stock left, on an ``OUT`` layer. NULL on receipts and on
    #: outflows that are neither a use nor a disposal — a dispatch against a
    #: document is stock going where it was sold to, not stock consumed. A
    #: receipt that gives back goods an outflow took names the same reason,
    #: so a report can net the two against the same record.
    #:
    #: The waste and consumption reports are entirely about telling a use
    #: from a disposal, and ``direction`` cannot say which. Odoo attributes
    #: the same thing by the move's destination location; here the move to a
    #: virtual location happens after the quantity change and only when the
    #: record reaches zero, so the reason has to travel with the layer.
    reason: Mapped[str | None] = mapped_column(String(30), nullable=True)

    #: The record the stock left, on an ``OUT`` layer written by an item path.
    #: A receipt that reverses such an outflow carries the same record, so a
    #: per-record report can take the returned value off that record's total.
    #: Any other receipt names the record its stock stands on, so correcting
    #: that record's purchase price finds the layers to restate.
    #:
    #: ``document_line_id`` has always named the source for document flows;
    #: this is its counterpart for the flows that start from a record on a
    #: shelf. Without it the value of one product template would have to be
    #: split across however many records share it, and a report that
    #: apportions is a report that estimates.
    item_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('items.id', ondelete='SET NULL'),
        nullable=True,
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )

    #: Whether the goods came from the organization's own books rather than
    #: from outside: a product a production run put on the shelf, ingredients
    #: put back when it was undone, a return taken at what the goods had cost.
    #: A quantity raised by hand or by a count is a correction of the shelf
    #: rather than goods that arrived from outside, and carries the same mark.
    #: Such a layer holds stock and value, but nobody was paid for it — the
    #: money was spent when the goods were bought. The reports of what was
    #: spent leave these out; every other reader treats them like any
    #: receipt.
    internal: Mapped[bool] = mapped_column(
        default=False, server_default=text('false'), nullable=False
    )

    #: When a cost that was only known later was put on what was left of this
    #: receipt (``ValuationService.add_value_to_layer_async``), NULL on a layer
    #: nobody revalued. The layer then reads what it is worth now; a report
    #: about an instant before this one reads what it was, from the two
    #: columns below — the added cost belongs to the day it became known, not
    #: to the day the goods came in.
    revalued_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )

    #: What ``unit_cost`` and ``cost_basis`` were just before that revaluation.
    unit_cost_before: Mapped[Decimal | None] = mapped_column(
        Numeric(PRICE_MAX_DIGITS, PRICE_SCALE), nullable=True
    )
    cost_basis_before: Mapped[str | None] = mapped_column(String(10), nullable=True)

    @hybrid_property
    def carries_a_cost(self) -> bool:
        """Whether ``unit_cost`` is a cost anybody knows.

        An ``unknown`` layer holds 0.00 where nobody named a price and there
        was no rate to borrow. The quantity on it is real; the figure is not a
        cost. Readers decide this one in one place, so they cannot disagree: the
        footer leaves such layers out of its rate, and the rate a priceless
        receipt borrows averages them in. A product nobody priced must not borrow
        0.00 from its first priceless arrival and write it down
        as the organization's ``average``, a known cost of zero for goods
        whose cost was never known.

        So it is asked here, once, in SQL and on a loaded row alike: by every
        rate, by the drain pricing what left, and by the reports asking
        whether an outflow was priced.
        """
        return self.cost_basis != CostBasis.UNKNOWN

    organization: Mapped['Organization'] = relationship()
    product_template: Mapped['ProductTemplate'] = relationship()
    document_line: Mapped['DocumentLine | None'] = relationship()

    def __repr__(self) -> str:
        return (
            f'<StockValuationLayer(template={self.product_template_id}, '
            f'qty={self.quantity}, remaining={self.remaining_qty}, '
            f'cost={self.unit_cost})>'
        )
