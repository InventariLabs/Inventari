from datetime import date, datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

#: Literals, so the API contract carries the allowed values to the screens.
CampaignScopeType = Literal['ALL', 'STORAGE', 'CATEGORY']
CampaignStatus = Literal['DRAFT', 'ACTIVE', 'COMPLETED', 'CANCELLED']


class CampaignCreate(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    description: str | None = None
    scope_type: CampaignScopeType = 'ALL'
    scope_filter_id: UUID | None = None
    # Whether it lies in the future is checked in ``create_campaign``, where the
    # organization's clock is known. The form sends noon of the picked day, so
    # comparing with "now" here would refuse "today" all afternoon.
    deadline: datetime
    reminder_days_before: int = Field(default=3, ge=0, le=30)
    email_subject: str | None = Field(None, max_length=255)
    email_body: str | None = None


class CampaignSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    organization_id: UUID
    name: str
    description: str | None
    scope_type: CampaignScopeType
    scope_filter_id: UUID | None
    launched_at: datetime | None
    deadline: datetime
    reminder_days_before: int
    last_reminder_sent_at: datetime | None
    status: CampaignStatus
    email_subject: str | None
    email_body: str | None
    created_by: UUID
    created_at: datetime
    updated_at: datetime


class CampaignStats(BaseModel):
    total: int = 0
    confirmed: int = 0
    disputed: int = 0
    pending: int = 0
    expired: int = 0
    # Unanswered, but every asset it asked about has been returned.
    returned: int = 0


class ReminderRunResult(BaseModel):
    """What one press of Send Reminders did, and why it did no more."""

    reminders_sent: int
    # Still waiting for an answer: not answered, not expired, assets still out.
    awaiting_reply: int
    # Of those, skipped because a reminder went out within the last 24 hours.
    reminded_recently: int
    # Of those, handed to the mail system and refused there.
    not_delivered: int
    # No mail server is configured, so nothing was sent to anyone.
    email_unavailable: bool


class ScopePreview(BaseModel):
    """What a scope holds before a campaign exists: the counts and the holders' names."""

    assets: int = 0
    people: int = 0
    without_email: int = 0
    holders: list[str] = Field(default_factory=list)


class AuditResponseItemSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    response_id: UUID
    assignment_id: UUID
    item_id: UUID
    item_name: str
    serial_number: str | None
    status: str
    dispute_type: str | None
    dispute_reason: str | None
    # Returned since the request went out, so not offered for confirmation.
    returned: bool = False


class AuditResponseSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    campaign_id: UUID
    # None for a grouped response (one per person).
    assignment_id: UUID | None
    assignee_email: str
    assignee_name: str
    # The asset asked about; read from the AuditResponse properties of the same
    # name.
    item_name: str = ''
    serial_number: str | None = None
    items: list[AuditResponseItemSchema] = []
    status: str
    responded_at: datetime | None
    dispute_reason: str | None
    dispute_type: str | None
    email_sent_at: datetime | None
    reminder_sent_at: datetime | None
    created_at: datetime
    # Why the public link cannot take an answer: 'expired',
    # 'assignment_already_returned' or 'campaign_closed', as in the
    # confirm/dispute refusals; None while it is open. Only the public GET fills
    # it, and a read never writes: ``status`` stays PENDING until an answer is
    # attempted.
    closed_reason: str | None = None
    # Who is asking and until which day; public GET only. ``deadline_day`` is a
    # day on the organization's clock, never an instant, and
    # ``organization_country`` decides how the page spells it ("3 Dec 2026", or
    # "Dec 3, 2026" in the US).
    organization_name: str | None = None
    organization_country: str | None = None
    deadline_day: date | None = None
    # What the campaign's author wrote for the people asked; public GET only.
    campaign_description: str | None = None


class CampaignResponseSchema(AuditResponseSchema):
    """A response as the campaign's own page lists it."""

    # Every asset it asks about is back, so an unanswered response is closed,
    # not waiting. Staff-side only; the public page reads ``closed_reason``.
    assets_returned: bool = False


class CampaignDetail(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    organization_id: UUID
    name: str
    description: str | None
    scope_type: CampaignScopeType
    scope_filter_id: UUID | None
    launched_at: datetime | None
    deadline: datetime
    reminder_days_before: int
    last_reminder_sent_at: datetime | None
    status: CampaignStatus
    email_subject: str | None
    email_body: str | None
    created_by: UUID
    created_at: datetime
    updated_at: datetime
    stats: CampaignStats
    responses: list[CampaignResponseSchema]


class DisputeForm(BaseModel):
    dispute_type: str = Field(pattern='^(MISSING|DAMAGED|WRONG_ITEM|OTHER)$')
    reason: str = Field(min_length=1, max_length=1000)
    # Names the disputed asset when the response asks about several.
    assignment_id: UUID | None = None
