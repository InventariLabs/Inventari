import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import TYPE_CHECKING

from sqlalchemy import (
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Numeric,
    String,
    Text,
    Uuid,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.db_facade import Base

# Core classes are named for the type checker only: SQLAlchemy resolves each
# relationship by that name when the mappers are configured.
if TYPE_CHECKING:
    from app.models.item import Item
    from app.models.partner import Partner
    from app.models.storage_location import StorageLocation


class EquipmentAttachment(Base):
    """File attachments for equipment assets (invoices, warranties, photos, manuals)."""

    __tablename__ = 'equipment_attachments'
    __table_args__ = (
        Index('ix_eq_attachments_org_item', 'organization_id', 'item_id'),
        {'keep_existing': True},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        index=True,
    )
    item_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('items.id', ondelete='CASCADE'),
        index=True,
    )

    file_path: Mapped[str] = mapped_column(String(500))
    original_name: Mapped[str] = mapped_column(String(255))
    file_type: Mapped[str] = mapped_column(
        String(30)
    )  # INVOICE | WARRANTY | PHOTO | MANUAL | OTHER
    content_type: Mapped[str] = mapped_column(String(100))
    size_bytes: Mapped[int] = mapped_column(default=0)

    uploaded_by: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL')
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )


class EquipmentAssignment(Base):
    """Check-out / check-in tracking for equipment assets."""

    __tablename__ = 'equipment_assignments'
    __table_args__ = (
        Index('ix_eq_assignments_org_item', 'organization_id', 'item_id'),
        Index(
            'uq_eq_assignments_active_per_item',
            'item_id',
            unique=True,
            postgresql_where=text('checked_in_at IS NULL'),
        ),
        {'keep_existing': True},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        index=True,
    )
    item_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('items.id', ondelete='CASCADE'),
        index=True,
    )

    # Assignee — optional link to a Partner (type=EMPLOYEE or other)
    assignee_partner_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('partners.id', ondelete='SET NULL'),
        nullable=True,
        index=True,
    )

    # Checkout to location (alternative to person assignment)
    checkout_location_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('storage_locations.id', ondelete='SET NULL'),
        nullable=True,
        index=True,
    )

    # Assignee info (free-text fallback — supports external names without partner records)
    assigned_to_name: Mapped[str] = mapped_column(String(255))
    assigned_to_email: Mapped[str | None] = mapped_column(String(255))

    checked_out_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )
    expected_return_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    checked_in_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    checked_out_by: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL')
    )
    checked_in_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL')
    )

    checkout_notes: Mapped[str | None] = mapped_column(Text)
    checkin_notes: Mapped[str | None] = mapped_column(Text)
    checkin_condition: Mapped[str | None] = mapped_column(
        String(30)
    )  # GOOD | DAMAGED | NEEDS_REPAIR

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )

    item: Mapped['Item'] = relationship(lazy='selectin')
    assignee_partner: Mapped['Partner | None'] = relationship(lazy='selectin')
    checkout_location: Mapped['StorageLocation | None'] = relationship(lazy='selectin')


class EquipmentMaintenanceLog(Base):
    """Service history entries for equipment assets."""

    __tablename__ = 'equipment_maintenance_logs'
    __table_args__ = (
        Index('ix_eq_maintenance_org_item', 'organization_id', 'item_id'),
        Index(
            'uq_eq_maintenance_record_term',
            'organization_id',
            'record_key',
            'plan_id',
            'item_id',
            unique=True,
            postgresql_where=text('record_key IS NOT NULL'),
        ),
        CheckConstraint(
            "inspection_result IN ('PASSED', 'FAILED')",
            name='ck_eq_maintenance_inspection_result',
        ),
        {'keep_existing': True},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        index=True,
    )
    item_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('items.id', ondelete='CASCADE'),
        index=True,
    )

    maintenance_type: Mapped[str] = mapped_column(
        String(30)
    )  # REPAIR | CLEANING | UPGRADE | INSPECTION | OTHER
    title: Mapped[str] = mapped_column(String(255))
    description: Mapped[str | None] = mapped_column(Text)

    cost: Mapped[Decimal | None] = mapped_column(Numeric(10, 2))
    currency: Mapped[str | None] = mapped_column(String(3))

    performed_at: Mapped[date] = mapped_column(Date)
    performed_by: Mapped[str | None] = mapped_column(String(255))
    service_partner_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('partners.id', ondelete='SET NULL'),
        nullable=True,
    )
    next_maintenance_at: Mapped[date | None] = mapped_column(Date)

    # Set on an entry that records a planned inspection, and only there.
    plan_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('equipment_inspection_plans.id', ondelete='SET NULL'),
        nullable=True,
    )
    # PASSED | FAILED
    inspection_result: Mapped[str | None] = mapped_column(String(10))
    attachment_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('equipment_attachments.id', ondelete='SET NULL'),
        nullable=True,
    )
    # Names one filled-in form, so sending it again records each term once.
    record_key: Mapped[uuid.UUID | None] = mapped_column(Uuid)

    created_by: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL')
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(UTC),
        onupdate=lambda: datetime.now(UTC),
    )

    item: Mapped['Item'] = relationship(lazy='selectin')
    attachment: Mapped['EquipmentAttachment | None'] = relationship(lazy='selectin')


class EquipmentInspectionPlan(Base):
    """A recurring inspection of one asset, or of every asset of a category."""

    __tablename__ = 'equipment_inspection_plans'
    __table_args__ = (
        CheckConstraint(
            '(category_id IS NULL) <> (item_id IS NULL)',
            name='ck_eq_inspection_plans_one_target',
        ),
        CheckConstraint('interval_months > 0', name='ck_eq_inspection_plans_interval'),
        CheckConstraint('reminder_days >= 0', name='ck_eq_inspection_plans_lead'),
        {'keep_existing': True},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        index=True,
    )

    name: Mapped[str] = mapped_column(String(255))
    category_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('categories.id', ondelete='CASCADE'),
        nullable=True,
    )
    item_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('items.id', ondelete='CASCADE'),
        nullable=True,
    )
    interval_months: Mapped[int]
    first_due_date: Mapped[date] = mapped_column(Date)
    reminder_days: Mapped[int] = mapped_column(default=30)
    usual_performer: Mapped[str | None] = mapped_column(String(255))

    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL'),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(UTC),
        onupdate=lambda: datetime.now(UTC),
    )


class EquipmentInspectionReminder(Base):
    """A reminder already sent for one due term, so it is sent once."""

    __tablename__ = 'equipment_inspection_reminders'
    __table_args__ = (
        CheckConstraint(
            "kind IN ('AHEAD', 'OVERDUE')", name='ck_eq_inspection_reminders_kind'
        ),
        Index(
            'uq_eq_inspection_reminders_term',
            'plan_id',
            'item_id',
            'due_date',
            'kind',
            unique=True,
        ),
        {'keep_existing': True},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        index=True,
    )
    plan_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('equipment_inspection_plans.id', ondelete='CASCADE')
    )
    item_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('items.id', ondelete='CASCADE')
    )
    due_date: Mapped[date] = mapped_column(Date)
    kind: Mapped[str] = mapped_column(String(10))
    sent_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )


class AuditCampaign(Base):
    """Periodic asset verification campaign."""

    __tablename__ = 'audit_campaigns'
    __table_args__ = (
        Index('ix_audit_campaigns_org', 'organization_id'),
        {'keep_existing': True},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        index=True,
    )

    name: Mapped[str] = mapped_column(String(255))
    description: Mapped[str | None] = mapped_column(Text)

    # Scope: ALL | STORAGE | CATEGORY
    scope_type: Mapped[str] = mapped_column(String(20), default='ALL')
    scope_filter_id: Mapped[uuid.UUID | None] = mapped_column(nullable=True)

    launched_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # A day, not a moment: ``create_campaign`` stores the last microsecond of the
    # deadline's day on the organization's clock. Read it as "last day to
    # answer", never as a time.
    deadline: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    reminder_days_before: Mapped[int] = mapped_column(default=3)
    last_reminder_sent_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True)
    )

    # Status: DRAFT | ACTIVE | COMPLETED | CANCELLED
    status: Mapped[str] = mapped_column(String(20), default='DRAFT')
    # When the campaign was completed or cancelled: a return up to this moment is
    # part of its record, a later one is not.
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    email_subject: Mapped[str | None] = mapped_column(String(255))
    email_body: Mapped[str | None] = mapped_column(Text)

    created_by: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL')
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(UTC),
        onupdate=lambda: datetime.now(UTC),
    )

    responses: Mapped[list['AuditResponse']] = relationship(
        back_populates='campaign', cascade='all, delete-orphan', lazy='selectin'
    )

    def counts_return(self, checked_in_at: datetime | None) -> bool:
        """Whether a return at ``checked_in_at`` belongs to this campaign's record.

        On a live campaign every return does; on a closed one, only a return
        before the close. A closed campaign without a close time counts none, so
        its record does not move.
        """
        if checked_in_at is None:
            return False
        if self.status == 'ACTIVE':
            return True
        return self.closed_at is not None and checked_in_at <= self.closed_at


class AuditResponse(Base):
    """Individual assignee response within an audit campaign."""

    __tablename__ = 'audit_responses'
    __table_args__ = (
        Index('ix_audit_responses_campaign_status', 'campaign_id', 'status'),
        {'keep_existing': True},
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    campaign_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('audit_campaigns.id', ondelete='CASCADE'),
        index=True,
    )
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE'),
        index=True,
    )
    assignment_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('equipment_assignments.id', ondelete='CASCADE'),
        nullable=True,  # grouped responses bind items instead
        index=True,
    )

    assignee_email: Mapped[str] = mapped_column(String(255))
    assignee_name: Mapped[str] = mapped_column(String(255))

    # Secure zero-login token
    token: Mapped[str] = mapped_column(String(86), unique=True, index=True)
    token_expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))

    # Response: PENDING | CONFIRMED | DISPUTED | EXPIRED
    status: Mapped[str] = mapped_column(String(20), default='PENDING')
    responded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    dispute_reason: Mapped[str | None] = mapped_column(Text)
    # MISSING | DAMAGED | WRONG_ITEM | OTHER
    dispute_type: Mapped[str | None] = mapped_column(String(30))

    response_ip: Mapped[str | None] = mapped_column(String(45))
    response_user_agent: Mapped[str | None] = mapped_column(String(500))

    email_sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    reminder_sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )

    campaign: Mapped['AuditCampaign'] = relationship(
        back_populates='responses', lazy='selectin'
    )
    assignment: Mapped['EquipmentAssignment'] = relationship(lazy='selectin')
    items: Mapped[list['AuditResponseItem']] = relationship(
        back_populates='response', cascade='all, delete-orphan', lazy='selectin'
    )

    @property
    def item_name(self) -> str:
        # Read by the response schema through ``from_attributes``. A grouped
        # response has no single assignment and answers with its first item.
        assignment = self.assignment
        if assignment is None:
            return self.items[0].item_name if self.items else ''
        item = getattr(assignment, 'item', None)
        if item is None:
            return ''
        return getattr(item, 'name', '') or ''

    @property
    def assets_returned(self) -> bool:
        """Every asset this response asks about is back from its holder.

        Read from the assignments, so every way of returning an asset counts. A
        closed campaign counts only the returns made before it closed.
        """
        assignments = [item.assignment for item in self.items] or [self.assignment]
        campaign = self.campaign
        return all(
            a is not None
            and (
                a.checked_in_at is not None
                if campaign is None
                else campaign.counts_return(a.checked_in_at)
            )
            for a in assignments
        )

    @property
    def serial_number(self) -> str | None:
        from ._serial import serial_of

        assignment = self.assignment
        if assignment is None:
            return self.items[0].serial_number if self.items else None
        item = getattr(assignment, 'item', None)
        return serial_of(item) if item is not None else None


class AuditResponseItem(Base):
    """One asset of a person's attestation response.

    A campaign creates one ``AuditResponse`` per person (grouped by e-mail) with
    an item row per asset, so the public page confirms everything at once and
    can dispute one asset.
    """

    __tablename__ = 'audit_response_items'
    __table_args__ = ({'keep_existing': True},)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    response_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('audit_responses.id', ondelete='CASCADE'),
        index=True,
    )
    assignment_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('equipment_assignments.id', ondelete='CASCADE'),
        index=True,
    )
    item_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('items.id', ondelete='CASCADE'),
        index=True,
    )

    # Snapshots: the public page must not depend on item rows edited later.
    item_name: Mapped[str] = mapped_column(String(255))
    serial_number: Mapped[str | None] = mapped_column(String(100))

    # Per-item response: PENDING | CONFIRMED | DISPUTED
    status: Mapped[str] = mapped_column(String(20), default='PENDING')
    dispute_type: Mapped[str | None] = mapped_column(String(30))
    dispute_reason: Mapped[str | None] = mapped_column(Text)
    # When this asset was answered. The response's own ``responded_at`` is set
    # only once every asset has an answer, so it cannot date a single report.
    responded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )

    response: Mapped['AuditResponse'] = relationship(
        back_populates='items', lazy='selectin'
    )
    assignment: Mapped['EquipmentAssignment'] = relationship(lazy='selectin')

    @property
    def returned(self) -> bool:
        """The asset came back before it was answered.

        An answered item keeps its answer, and a closed campaign ignores returns
        made after it closed.
        """
        campaign = self.response.campaign
        return (
            self.status == 'PENDING'
            and campaign is not None
            and self.assignment is not None
            and campaign.counts_return(self.assignment.checked_in_at)
        )
