import uuid
from datetime import UTC, date, datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import (
    ColumnElement,
    Date,
    DateTime,
    ForeignKey,
    Index,
    String,
    UniqueConstraint,
    and_,
    case,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.contracts._stock_dtos import LotStatus
from app.database import Base

__all__ = ['LotStatus', 'StockLot', 'effective_status_expression']

if TYPE_CHECKING:
    from app.models.product_template import ProductTemplate


class StockLot(Base):
    """A batch of products sharing the same origin.

    With ``is_serial`` it is a single unique item, tracked by its serial number.
    """

    __tablename__ = 'stock_lots'

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        index=True,
    )
    product_template_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('product_templates.id', ondelete='CASCADE'),
        index=True,
    )
    name: Mapped[str] = mapped_column(String(100))
    is_serial: Mapped[bool] = mapped_column(default=False)

    expiry_date: Mapped[date | None] = mapped_column(Date, index=True)
    production_date: Mapped[date | None] = mapped_column(Date)
    use_by_date: Mapped[date | None] = mapped_column(Date)

    removal_strategy: Mapped[str] = mapped_column(String(10), default='FIFO')

    status: Mapped[str] = mapped_column(String(20), default=LotStatus.ACTIVE)

    meta_data: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )

    product_template: Mapped['ProductTemplate'] = relationship()

    @property
    def effective_status(self) -> str:
        """The state the batch is really in, read against the server's UTC day.

        The fallback for a row read outside a request, where there is no organization
        clock; a caller that knows the organization's day uses
        :meth:`effective_status_at`.

        ``status`` is what somebody decided. Expiry is read off the dates, since no code
        writes ``LotStatus.EXPIRED``. A decision outranks the date: a recalled batch
        stays recalled after it. :func:`effective_status_expression` is the SQL twin of
        this rule: change both or neither.
        """
        return self.effective_status_at(datetime.now(UTC).date())

    def effective_status_at(self, today: date) -> str:
        """The same state, with *today* being the organization's day.

        A lot keeps until the end of its date where the organization is; against the
        server's UTC day it would expire hours early or late.
        """
        if self.status != LotStatus.ACTIVE:
            return self.status
        dates = [d for d in (self.use_by_date, self.expiry_date) if d is not None]
        if dates and min(dates) < today:
            return LotStatus.EXPIRED
        return self.status

    @property
    def status_reason(self) -> str | None:
        """Why the batch is in the state it is in, if anybody said.

        Read off the last entry of ``meta_data['status_history']``, and only when that
        entry is about the current state: ``quarantine_lot_async`` and
        ``release_lot_async`` change the status without appending, so it can describe a
        state the batch has left.
        """
        meta = self.meta_data or {}
        history = meta.get('status_history') or []
        last = history[-1] if history else None
        if isinstance(last, dict) and last.get('status') == self.status:
            reason = last.get('reason')
            return reason if isinstance(reason, str) else None
        # A quarantine placed through the module path leaves its reason in
        # ``meta_data['quarantine']`` and no history entry.
        if self.status == LotStatus.QUARANTINED:
            reason = (meta.get('quarantine') or {}).get('reason')
            return reason if isinstance(reason, str) else None
        return None

    __table_args__ = (
        UniqueConstraint(
            'organization_id',
            'product_template_id',
            'name',
            name='uq_lot_org_product_name',
        ),
        Index('ix_lot_org_expiry', 'organization_id', 'expiry_date'),
    )


def effective_status_expression(today: date | None = None) -> ColumnElement[Any]:
    """SQL twin of :meth:`StockLot.effective_status_at`, to filter and count on.

    *today* is the organization's day; left unset, the expression reads the server's.
    """
    earliest = func.least(
        func.coalesce(StockLot.use_by_date, StockLot.expiry_date),
        func.coalesce(StockLot.expiry_date, StockLot.use_by_date),
    )
    day: Any = today if today is not None else func.current_date()
    return case(
        (
            and_(
                StockLot.status == LotStatus.ACTIVE,
                earliest.is_not(None),
                earliest < day,
            ),
            LotStatus.EXPIRED.value,
        ),
        else_=StockLot.status,
    )
