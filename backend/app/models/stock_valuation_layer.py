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

#: The date a cost layer is *about*, written as SQL so an index can hold it: the
#: receipt's day, or the day the row was written when no document stands behind it.
#: Pinned to UTC, the zone the ledger is written and read in: a ``timestamptz`` cast to
#: a date reads the session's ``TimeZone`` and is only STABLE, which no index expression
#: may be.
LAYER_DATED_AT_SQL = "coalesce(document_date, (created_at AT TIME ZONE 'UTC')::date)"

#: The widest ``unit_cost`` the column holds — the record price's own shape,
#: since a record's price is the cost its layer opens at.
UNIT_COST_MAX = PRICE_MAX

#: The widest ``total_value`` the column holds — ``numeric(14, 2)``.
TOTAL_VALUE_MAX = Decimal('999999999999.99')


def layer_dated_at() -> ColumnElement[Any]:
    """The date a cost layer is about, as the index stores it.

    The planner uses the index only for the same expression, so readers build theirs
    from this text instead of typing it again.
    """
    return literal_column(LAYER_DATED_AT_SQL)


class CostBasis:
    """Where a layer's ``unit_cost`` came from.

    A cost nobody stated is unknown, neither zero nor absent: zero would dilute the
    average and understate the assets, and no layer at all would break the equality
    between the shelf and what the layers add up to.
    """

    #: Somebody named the price — a supplier invoice, a priced document line.
    STATED = 'stated'
    #: Nobody named it, so the organization's own current rate was used.
    AVERAGE = 'average'
    #: Nobody named it and there was no rate to fall back on. The quantity is real; the
    #: value is not known and must not be read as zero. Also marks an outflow the layers
    #: could not fully cover and one that drained layers marked this way: what it took
    #: off the books is exact, but not the whole cost of what left. Asked through
    #: :attr:`StockValuationLayer.carries_a_cost`.
    UNKNOWN = 'unknown'
    #: An outflow, valued at what the layers it actually consumed cost. Outgoing rows
    #: that predate the column are marked ``stated``, although some were valued at the
    #: average of the layers on hand.
    FIFO = 'fifo'


class StockValuationLayer(Base):
    """Tracks individual inventory receipt layers for AVCO valuation.

    A receipt opens a layer with its quantity and unit cost; ``remaining_qty`` falls as
    inventory is consumed. AVCO is total_value / total_quantity across all layers.
    """

    __tablename__ = 'stock_valuation_layers'
    __table_args__ = (
        # A layer cannot hold less than nothing. The table enforces it, so a lost update
        # while two outflows drain one layer fails instead of being stored.
        CheckConstraint('remaining_qty >= 0', name='ck_svl_remaining_not_negative'),
        # The drain reads one organization's open layers of one product (``remaining_qty
        # > 0``), on every receipt and issue. The organization comes first because
        # product templates are shared: a template id alone would hand the scan other
        # organizations' rows to filter.
        #
        # ``ix_svl_org_template`` is a prefix of this index and is left in place on
        # purpose: dropping it is a separate decision.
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
        # The valuation of a day cuts and orders on the date a layer is about. That is
        # the coalesce, so an index on ``document_date`` alone cannot serve it.
        # ``created_at`` and ``id`` are key columns, not INCLUDE ones, because the
        # ordering ends on them: a covering column would leave a Sort node above the
        # scan.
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

    #: The day of the document behind the layer, on the organization's calendar. FIFO
    #: consumes receipts in this order, so a booking typed late does not push its goods
    #: to the back of the queue. NULL on layers with no document behind them (manual
    #: edits, stock-take surpluses), which fall back to their write time.
    document_date: Mapped[date | None] = mapped_column(Date, nullable=True)

    #: On an ``OUT`` layer, the receipt whose goods it took back: a document line (a
    #: corrected delivery, a return to the supplier) or one layer (a production run's
    #: undone output). The draw starts there and not at the oldest layer, and a report
    #: replaying the draws has to do the same. No foreign key: a line that is gone
    #: matches nothing.
    drawn_from_line_id: Mapped[uuid.UUID | None] = mapped_column(nullable=True)
    drawn_from_layer_id: Mapped[uuid.UUID | None] = mapped_column(nullable=True)

    #: What currency ``unit_cost`` is in. NULL means the organization's own; a reader
    #: must not take a foreign amount for that.
    currency: Mapped[str | None] = mapped_column(String(3), nullable=True)

    direction: Mapped[str] = mapped_column(String(10), nullable=False)

    #: Where ``unit_cost`` came from — see :class:`CostBasis`. Rows that predate the
    #: column are marked ``stated``: among them a receipt priced at zero and one with no
    #: price at all look the same.
    cost_basis: Mapped[str] = mapped_column(
        String(10), nullable=False, default=CostBasis.STATED
    )

    #: Why the stock left, on an ``OUT`` layer: what tells a use from a disposal in the
    #: reports. NULL on receipts and on outflows that are neither, such as a dispatch
    #: against a document. A receipt that gives back goods an outflow took names the
    #: same reason, so a report can net the two against the same record.
    #:
    #: It travels with the layer because the move to a virtual location happens after
    #: the quantity change, and only when the record reaches zero.
    reason: Mapped[str | None] = mapped_column(String(30), nullable=True)

    #: The record the stock left, on an ``OUT`` layer written by an item path;
    #: ``document_line_id`` names the source for document flows. A receipt that reverses
    #: such an outflow carries the same record, so a per-record report can take the
    #: returned value off its total. Any other receipt names the record its stock stands
    #: on, so correcting that record's purchase price finds the layers to restate.
    item_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('items.id', ondelete='SET NULL'),
        nullable=True,
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )

    #: Whether the goods came from the organization's own books rather than from
    #: outside: a product a production run made, ingredients put back when it was
    #: undone, a return taken at what the goods had cost, a quantity raised by hand or
    #: by a count. The reports of what was spent leave these out, because nobody was
    #: paid; every other reader treats them like any receipt.
    internal: Mapped[bool] = mapped_column(
        default=False, server_default=text('false'), nullable=False
    )

    #: When a cost that was only known later was put on what was left of this receipt
    #: (``ValuationService.add_value_to_layer_async``), NULL on a layer nobody revalued.
    #: The added cost belongs to the day it became known: a report about an earlier
    #: instant reads the two columns below.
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

        An ``unknown`` layer holds 0.00 where nobody named a price and there was no rate
        to borrow: the quantity is real, the figure is not. Every rate, the drain
        pricing what left and the reports ask here, in SQL and on a loaded row alike, so
        that no reader takes that zero for a known cost.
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
