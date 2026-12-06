import re
import uuid
from datetime import datetime
from decimal import Decimal
from typing import Annotated, Any

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
)

from app.core.contracts import (
    CUSTOMER_ROLE_TYPES as CUSTOMER_ROLE_TYPES,
)
from app.core.contracts import (
    SUPPLIER_ROLE_TYPES as SUPPLIER_ROLE_TYPES,
)
from app.core.contracts._core_dtos import ISO_3166_ALPHA2_CODES
from app.core.exceptions import ServiceRejectionError
from app.schemas._common import RefusedRowsFile

ALLOWED_PARTNER_TYPES = frozenset(
    {'SUPPLIER', 'CUSTOMER', 'BOTH', 'SERVICE_PROVIDER', 'MANUFACTURER', 'EMPLOYEE'}
)

# Canonical role sets: the contract owns them, so every consumer — document
# validation, the purchase-order workflow, the pricelist and both partner
# dropdowns — answers "who is a supplier?" the same way, including modules
# kept out of the core schemas by the import lint. Re-exported here for the
# core callers that already import this module.


#: A name as it is written: every path that saves one drops the spaces
#: around it, so two spellings of one company do not sit side by side.
PartnerName = Annotated[str, StringConstraints(strip_whitespace=True, max_length=255)]


class PartnerAddress(BaseModel):
    """Structured partner address accepted on create/update.

    ``extra='forbid'`` rejects unknown keys so dead data never reaches the
    JSONB column. ``country`` is an ISO 3166-1 alpha-2 code (two uppercase
    letters); :class:`PartnerAddressOut` is the lenient read shape that
    tolerates legacy free-text country values already stored in the DB.
    """

    model_config = ConfigDict(extra='forbid')

    street: str | None = Field(None, max_length=255)
    city: str | None = Field(None, max_length=255)
    postal_code: str | None = Field(None, max_length=20)
    country: str | None = Field(None, max_length=2)

    @field_validator('country', mode='before')
    @classmethod
    def validate_country_code(cls, v: object) -> str | None:
        if v is None or v == '':
            return None
        code = str(v).strip().upper()
        if code not in ISO_3166_ALPHA2_CODES:
            raise ServiceRejectionError('invalid_country_code')
        return code


class PartnerAddressOut(BaseModel):
    """Lenient read shape for a partner address.

    ``extra='allow'`` preserves unknown legacy keys instead of rejecting them,
    and ``country`` may be a free-text value (e.g. "Polska") written before the
    ISO alpha-2 migration. The frontend renders such values as "other: <value>".
    """

    model_config = ConfigDict(extra='allow')

    street: str | None = None
    city: str | None = None
    postal_code: str | None = None
    country: str | None = None


class PartnerBase(BaseModel):
    name: str = Field(max_length=255)
    code: str | None = Field(None, max_length=50)
    type: str = Field(max_length=30)
    # Free text up to 50 characters, with no format check: tax identifiers
    # differ by country, and the platform is country-neutral.
    tax_id: str | None = Field(None, max_length=50)
    # A private person, who has no tax id; the documents' tax-id requirement
    # does not apply to them.
    is_consumer: bool = False
    email: str | None = Field(None, max_length=255)
    phone: str | None = Field(None, max_length=50)
    website: str | None = Field(None, max_length=500)
    contact_person: str | None = Field(None, max_length=255)
    notes: str | None = None

    @field_validator('type')
    @classmethod
    def validate_type(cls, v: str) -> str:
        upper = v.upper()
        if upper not in ALLOWED_PARTNER_TYPES:
            raise ServiceRejectionError('invalid_partner_type')
        return upper

    @field_validator('website')
    @classmethod
    def validate_website(cls, v: str | None) -> str | None:
        if v is None:
            return v
        if not re.match(r'^https?://', v):
            return f'https://{v}'
        return v


class PartnerCreate(PartnerBase):
    name: PartnerName
    address: PartnerAddress | None = None


class PartnerUpdate(BaseModel):
    """All fields optional — supports partial (PATCH-style) updates via PUT."""

    name: PartnerName | None = None
    code: str | None = Field(None, max_length=50)
    type: str | None = Field(None, max_length=30)
    # Free text up to 50 characters, with no format check: tax identifiers
    # differ by country, and the platform is country-neutral.
    tax_id: str | None = Field(None, max_length=50)
    is_consumer: bool | None = None
    email: str | None = Field(None, max_length=255)
    phone: str | None = Field(None, max_length=50)
    website: str | None = Field(None, max_length=500)
    contact_person: str | None = Field(None, max_length=255)
    address: PartnerAddress | None = None
    notes: str | None = None

    @field_validator('type')
    @classmethod
    def validate_type(cls, v: str | None) -> str | None:
        if v is None:
            return v
        upper = v.upper()
        if upper not in ALLOWED_PARTNER_TYPES:
            raise ServiceRejectionError('invalid_partner_type')
        return upper


class PartnerSchema(PartnerBase):
    """Full response schema."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    organization_id: uuid.UUID
    is_active: bool
    created_by: uuid.UUID | None
    created_at: datetime
    updated_at: datetime
    address: PartnerAddressOut | None = None


class PartnerListItem(PartnerSchema):
    """List item with document collaboration stats.

    Aggregated in ``partner_service.list_partners_async`` from the
    ``documents`` table; zero-valued when no documents reference the partner.
    """

    document_count: int = 0
    total_amount: Decimal | None = None
    # Currency of ``total_amount`` — set only when the partner's countable
    # documents (left draft, not cancelled) fall under exactly one currency;
    # None means no turnover or multiple currencies, and the UI says so
    # instead of guessing.
    turnover_currency: str | None = None
    last_activity_at: datetime | None = None
    # Every status counts (DRAFT and CANCELLED included): the sheet link this
    # number backs opens the purchase-order list, whose status filter defaults
    # to ALL. ``document_count`` beside it deliberately excludes DRAFT and
    # CANCELLED — the two semantics are both intentional, not an oversight.
    purchase_order_count: int = 0


class PartnerImportResponse(BaseModel):
    """What one partner import did; ``errors`` names the row and the reason."""

    total: int
    imported: int
    #: Rows that were a company's contact persons and became part of it.
    contacts: int = 0
    failed: int
    errors: list[dict[str, Any]] = []
    #: Every refused row, to correct and upload alone.
    refused_file: RefusedRowsFile | None = None


class PartnerPlace(BaseModel):
    """A place that stands at the partner: it names them, or a place above it does."""

    id: uuid.UUID
    name: str
    #: The places above it and its own name, e.g. "Café Lipowa › Counter".
    full_path: str | None = None


class PartnerStockLine(BaseModel):
    """One product at the partner's places, summed across them."""

    product_template_id: uuid.UUID
    product_name: str
    uom_symbol: str | None = None
    quantity: Decimal
    #: The quantity at the organization's average cost; None while the
    #: product has no cost to value it by.
    value: Decimal | None = None


class PartnerStock(BaseModel):
    """What stands at a partner's places: still the organization's stock and value."""

    places: list[PartnerPlace] = []
    lines: list[PartnerStockLine] = []
    #: The sum of the values that are known; None when no line has one.
    total_value: Decimal | None = None
    #: The currency the values are in — the organization's own.
    currency: str | None = None
