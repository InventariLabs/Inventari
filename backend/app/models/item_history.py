import uuid
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import JSON, DateTime, ForeignKey, Index, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.contracts import ItemAction
from app.database import Base

if TYPE_CHECKING:
    from app.models.item import Item
    from app.models.organization import Organization
    from app.models.user import User

__all__ = [
    'ItemAction',
    'ItemHistory',
    'CONSUMPTION_ACTIONS',
    'DAMAGE_REASON',
    'DISPOSAL_ACTIONS',
    'DELETION_REASON_ACTIONS',
    'CARD_UNITS_PER_PREVIOUS_UNIT',
]


#: Canonical action groupings for queries: what the reports count as a use and
#: what they count as a disposal. The names outlive any one query so a report
#: cannot drift into counting half the story. ``DAMAGED`` is a disposal
#: reason a layer may carry besides the generic ``DISPOSED``: the totals
#: count both, while advice that asks what planning could avoid leaves
#: accidental damage out by reading the generic one alone.
DAMAGE_REASON = 'DAMAGED'
CONSUMPTION_ACTIONS: tuple[str, ...] = (ItemAction.USED.value,)
DISPOSAL_ACTIONS: tuple[str, ...] = (ItemAction.DISPOSED.value, DAMAGE_REASON)

#: What a deletion's reason says happened to the goods. A reason that is not
#: here (lost, retired, test data, other, none) is neither a use nor a disposal.
#: A damaged deletion is a disposal for the totals, and only for a reader that
#: names ``DAMAGE_REASON`` among its actions: its cost layer carries no reason.
DELETION_REASON_ACTIONS: dict[str, str] = {
    'USED': ItemAction.USED.value,
    'EXPIRED': ItemAction.DISPOSED.value,
    DAMAGE_REASON: ItemAction.DISPOSED.value,
    'DISPOSED': ItemAction.DISPOSED.value,
}


#: The key of an ``UPDATED`` row that converted a record into its card's unit:
#: how many of the card's units one unit of the previous one is. The record's
#: quantity and unit price are converted; the numbers recorded before the row
#: stay in the previous unit, and whoever reads them applies this.
CARD_UNITS_PER_PREVIOUS_UNIT = 'card_units_per_previous_unit'


class ItemHistory(Base):
    """
    Item change history:
    - Created
    - Updated
    - Moved
    - Used/Disposed/Deleted
    """

    __tablename__ = 'item_history'
    __table_args__ = (
        Index('ix_item_history_item_created', 'item_id', 'created_at'),
        # The reports' window: one organization, one kind of event, since a
        # date — what consumption, waste and the valuation check all ask.
        Index(
            'ix_item_history_org_action_created',
            'organization_id',
            'action',
            'created_at',
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        index=True,
    )
    item_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('items.id', ondelete='CASCADE')
    )
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL'), index=True
    )
    action: Mapped[str] = mapped_column(String(50))  # ItemAction Enum values
    changes: Mapped[dict[str, Any] | None] = mapped_column(JSON)  # change details
    source_document_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('documents.id', ondelete='SET NULL'),
        nullable=True,
        index=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )

    # Relationships
    organization: Mapped['Organization'] = relationship()
    item: Mapped['Item'] = relationship(back_populates='history')
    user: Mapped['User | None'] = relationship(backref='activity_history')
