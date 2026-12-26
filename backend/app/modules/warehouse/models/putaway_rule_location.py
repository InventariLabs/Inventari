"""A putaway rule's shelves, in the order tried against capacity.

This table is the only place a rule's shelves live.
"""

from __future__ import annotations

import uuid

from sqlalchemy import (
    ForeignKey,
    Index,
    Integer,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.module_sdk import CoreModelBase


class PutawayRuleLocation(CoreModelBase):
    """One shelf on a rule's ordered list; a lower ``position`` is tried first."""

    __tablename__ = 'putaway_rule_locations'
    __table_args__ = (
        UniqueConstraint(
            'rule_id',
            'location_id',
            name='uq_putaway_rule_locations_rule_loc',
        ),
        Index('ix_putaway_rule_locations_rule', 'rule_id'),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        nullable=False,
    )
    rule_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('putaway_rules.id', ondelete='CASCADE'),
        nullable=False,
    )
    location_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('storage_locations.id', ondelete='CASCADE'),
        nullable=False,
    )
    position: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default='0'
    )

    location = relationship('StorageLocation')
