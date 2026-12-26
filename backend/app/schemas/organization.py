from datetime import datetime
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.contracts._core_dtos import ISO_3166_ALPHA2_CODES
from app.core.exceptions import ServiceRejectionError
from app.core.print_page_size import PAGE_SIZES


def _validated_timezone(v: object) -> str:
    """Coerce and check a timezone string: IANA name, or empty for UTC.

    A zone the backend cannot read turns every org-clock read into UTC with only a log
    warning, shifting expiry buckets and period guards, so it is refused here.
    """
    name = str(v).strip() if v is not None else ''
    if not name:
        return 'UTC'
    try:
        ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError) as exc:
        raise ServiceRejectionError('invalid_timezone') from exc
    return name


def _validated_name(v: object) -> object:
    """Strip an organization name; a blank one is refused.

    Invitations, emails and printed documents call the organization by it.
    """
    if not isinstance(v, str):
        return v
    name = v.strip()
    if not name:
        raise ServiceRejectionError('organization_name_required')
    return name


def validated_country_code(v: object) -> str | None:
    """Coerce and check an ISO 3166-1 alpha-2 code: empty → no country."""
    if v is None or v == '':
        return None
    code = str(v).strip().upper()
    if code not in ISO_3166_ALPHA2_CODES:
        raise ServiceRejectionError('invalid_country_code')
    return code


class OrganizationBase(BaseModel):
    name: str = Field(max_length=255)
    timezone: str = 'UTC'

    @field_validator('timezone', mode='before')
    @classmethod
    def validate_timezone(cls, v: object) -> str:
        return _validated_timezone(v)


class OrganizationCreate(OrganizationBase):
    # No default: the service resolves it from the organization's country or
    # the creator's language, so a new organization starts in its own money.
    currency: str | None = Field(None, max_length=3)
    country: str | None = Field(None, max_length=2)
    settings: dict[str, Any] | None = None

    @field_validator('name', mode='before')
    @classmethod
    def validate_name(cls, v: object) -> object:
        return _validated_name(v)

    @field_validator('country', mode='before')
    @classmethod
    def validate_country_code(cls, v: object) -> str | None:
        return validated_country_code(v)


class OrganizationAddress(BaseModel):
    """Structured issuer address.

    No ``country`` here: the organization has its own ISO column.
    """

    model_config = ConfigDict(extra='forbid')

    street: str | None = Field(None, max_length=255)
    city: str | None = Field(None, max_length=255)
    postal_code: str | None = Field(None, max_length=20)


class OrganizationUpdate(BaseModel):
    name: str | None = Field(None, max_length=255)
    currency: str | None = Field(None, max_length=3)
    timezone: str | None = None
    settings: dict[str, Any] | None = None
    # Issuer identity, which a document profile needs.
    tax_id: str | None = Field(None, max_length=50)
    country: str | None = Field(None, max_length=2)
    address: OrganizationAddress | None = None
    # The paper the office prints on — absent/empty means the country
    # answers, so an organization moving countries has nothing to clear.
    print_page_size: str | None = Field(None, max_length=10)

    @field_validator('name', mode='before')
    @classmethod
    def validate_name(cls, v: object) -> object:
        return _validated_name(v)

    @field_validator('timezone', mode='before')
    @classmethod
    def validate_timezone(cls, v: object) -> str | None:
        if v is None:
            return None
        return _validated_timezone(v)

    @field_validator('country', mode='before')
    @classmethod
    def validate_country_code(cls, v: object) -> str | None:
        return validated_country_code(v)

    @field_validator('print_page_size', mode='before')
    @classmethod
    def validate_print_page_size(cls, v: object) -> str | None:
        if v is None or v == '':
            return None
        value = str(v).strip().lower()
        if value not in PAGE_SIZES:
            raise ServiceRejectionError('invalid_print_page_size')
        return value


class Organization(OrganizationBase):
    id: UUID
    short_id: str | None = None
    created_at: datetime
    created_by: UUID | None = None
    currency: str
    timezone: str
    settings: dict[str, Any] | None = None
    member_count: int | None = None
    active_profile_id: str | None = None
    onboarding_completed: bool | None = None
    # Issuer identity, edited in settings and printed on PDFs.
    tax_id: str | None = None
    country: str | None = None
    address: dict[str, Any] | None = None
    logo_url: str | None = None
    # The paper the office prints on, or None where the country answers.
    print_page_size: str | None = None
    # Whether anything this organization sends can leave, resolved as the send path
    # does: its own SMTP if it has one, the installation's otherwise.
    can_send_email: bool = False

    model_config = ConfigDict(from_attributes=True)


class InvitationSummary(BaseModel):
    """One issued invitation, as the settings screen lists them."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    code: str
    role: str
    role_id: UUID | None = None
    is_used: bool
    expires_at: datetime
    created_at: datetime
    invited_email: str | None = None
    #: Who used the code and when. The id links to the member; a code opens only for the
    #: address it was issued for, so `invited_email` already names the account.
    used_by_user_id: UUID | None = None
    used_at: datetime | None = None
    #: How the mail carrying this code ended: 'sent', 'failed', or still in flight
    #: ('pending'/'sending'). NULL when there was no mail to send: a bearer code, or an
    #: installation without SMTP. The queue's own words, passed through as a plain
    #: string, so a new one is not a 500 on this list.
    email_status: str | None = None


class FailedEmailSummary(BaseModel):
    """One message the queue gave up on, as the email screen lists it.

    Without the body on purpose: a rendered invitation holds a link that anyone reading
    over the administrator's shoulder could redeem.
    """

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    to_email: str
    subject: str
    attempts: int
    max_attempts: int
    #: What the relay said on the last attempt. NULL only for rows written
    #: before the queue recorded the reason at all.
    last_error: str | None = None
    created_at: datetime


class OrganizationMemberCustomRole(BaseModel):
    """The org-scoped custom role a member holds, if any."""

    model_config = ConfigDict(from_attributes=True)

    id: UUID
    name: str
    permissions: list[str] = []


class OrganizationMember(BaseModel):
    id: UUID
    email: str
    full_name: str | None = None
    role: str
    custom_role: OrganizationMemberCustomRole | None = None
