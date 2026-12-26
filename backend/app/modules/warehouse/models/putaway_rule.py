"""PutawayRule: where received goods are routed.

At least one match key is set (a CHECK constraint). Resolution: product
template, then category, context tag, storage type; ``priority`` (lower wins)
within a tier; with no rule the document's ``target_location_id`` stands.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship, synonym

from app.core.module_sdk import CoreModelBase

if TYPE_CHECKING:
    from .putaway_rule_location import PutawayRuleLocation


class PutawayRule(CoreModelBase):
    """Auto-route receiving lines to a target storage location.

    A rule matches when ANY of its set keys matches: ``category_id=DAIRY`` with
    ``storage_type_code=FREEZER`` fires for a dairy line headed anywhere, or any
    line headed to a freezer. Its most specific matching key sets its tier.
    """

    __tablename__ = 'putaway_rules'
    __table_args__ = (
        CheckConstraint(
            '(product_template_id IS NOT NULL) OR '
            '(category_id IS NOT NULL) OR '
            '(context_tag IS NOT NULL) OR '
            '(storage_type_code IS NOT NULL)',
            name='ck_putaway_rules_at_least_one_match',
        ),
        Index('ix_putaway_rules_org_priority', 'organization_id', 'priority'),
        Index('ix_putaway_rules_org_product', 'organization_id', 'product_template_id'),
        Index('ix_putaway_rules_org_category', 'organization_id', 'category_id'),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)

    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        nullable=False,
    )

    # Match keys (all optional, but at least one required via CHECK)
    product_template_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('product_templates.id', ondelete='CASCADE'),
        nullable=True,
    )
    category_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('categories.id', ondelete='CASCADE'),
        nullable=True,
    )
    context_tag: Mapped[str | None] = mapped_column(String(100), nullable=True)
    storage_type_code: Mapped[str | None] = mapped_column(String(50), nullable=True)
    #: The API says location type; the table keeps its ``storage_type`` spelling.
    location_type_code: Mapped[str | None] = synonym('storage_type_code')

    # The shelves, in walk order, are ``PutawayRuleLocation`` rows: a first
    # shelf filling up is not the end.

    # Tie-breaker within the same specificity tier
    priority: Mapped[int] = mapped_column(Integer, nullable=False, default=100)

    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default='true'
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    locations: Mapped[list[PutawayRuleLocation]] = relationship(
        'PutawayRuleLocation',
        order_by='PutawayRuleLocation.position',
        cascade='all, delete-orphan',
        lazy='selectin',
    )
