from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, EmailStr, Field

from app.schemas.pagination import PaginatedResponse


class AssignmentCreate(BaseModel):
    item_id: UUID
    # Empty when the asset goes to a place, not a person. Whether an empty name
    # is allowed is decided in ``checkout()``, where the refusal is translated.
    assigned_to_name: str = Field('', max_length=255)
    # Validated here because this is the only way in, and the attestation
    # e-mails go to the stored address.
    assigned_to_email: EmailStr | None = Field(None, max_length=255)
    assignee_partner_id: UUID | None = None
    checkout_location_id: UUID | None = None
    expected_return_at: datetime | None = None
    checkout_notes: str | None = None


class AssignmentCheckin(BaseModel):
    checkin_notes: str | None = None
    checkin_condition: str | None = Field(None, pattern='^(GOOD|DAMAGED|NEEDS_REPAIR)$')
    # Where the asset goes back to. The form offers the asset's own location; a
    # different one records a return elsewhere, without a separate move.
    return_location_id: UUID | None = None


class AssignmentSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    item_id: UUID
    item_name: str
    item_serial: str | None = None
    """Which unit, not which model.

    Six rows reading "OptiPlex 7010" name a model the organization owns six
    of; the person sent to collect one of them needs the number on the case.
    """
    item_asset_tag: str | None = None
    assignee_partner_id: UUID | None
    partner_name: str | None
    checkout_location_id: UUID | None
    checkout_location_name: str | None
    assigned_to_name: str
    assigned_to_email: str | None
    # Who or what holds the asset, for every screen; ``holder_kind`` says which,
    # because the screens word a person and a place differently.
    holder_name: str | None = None
    holder_kind: Literal['person', 'location'] | None = None
    # Whether the signed-in reader holds this one, by the rule "My assets" uses.
    # Filled by an asset's assignment history only; null elsewhere.
    held_by_viewer: bool | None = None
    checked_out_at: datetime
    expected_return_at: datetime | None
    checked_in_at: datetime | None
    checked_out_by: UUID
    checked_in_by: UUID | None
    # The operators' names, so a timeline can tell "the holder returned it" from
    # "someone checked the return off for them".
    checked_out_by_name: str | None = None
    checked_in_by_name: str | None = None
    checkout_notes: str | None
    checkin_notes: str | None
    checkin_condition: str | None
    created_at: datetime


class AssignmentListResponse(PaginatedResponse[AssignmentSchema]):
    """Paginated response for the active-assignments list endpoint."""


class OverdueAssignmentItem(BaseModel):
    assignment_id: UUID
    item_id: UUID
    item_name: str
    item_barcode: str | None
    item_serial: str | None = None
    item_asset_tag: str | None = None
    # The holder, a person or a place; only a person has the e-mail.
    holder_name: str | None = None
    holder_kind: Literal['person', 'location'] | None = None
    assigned_to_email: str | None
    checked_out_at: datetime
    expected_return_at: datetime | None
    days_overdue: int


class OverdueAssignmentListResponse(PaginatedResponse[OverdueAssignmentItem]):
    """Paginated response for the overdue-assignments list endpoint."""
