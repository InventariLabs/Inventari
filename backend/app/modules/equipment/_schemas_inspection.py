from datetime import date
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.pagination import PaginatedResponse

InspectionResult = Literal['PASSED', 'FAILED']
InspectionBucket = Literal['overdue', 'soon', 'later']


class InspectionPlanInput(BaseModel):
    """A plan as the form sends it: exactly one of the category and the asset."""

    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=255)
    category_id: UUID | None = None
    item_id: UUID | None = None
    interval_months: int = Field(ge=1, le=1200)
    first_due_date: date
    reminder_days: int = Field(30, ge=0, le=3650)
    usual_performer: str | None = Field(None, max_length=255)


class InspectionPlanRow(BaseModel):
    id: UUID
    name: str
    category_id: UUID | None
    category_name: str | None
    category_code: str | None
    item_id: UUID | None
    item_name: str | None
    item_serial_number: str | None
    interval_months: int
    first_due_date: date
    reminder_days: int
    usual_performer: str | None
    #: How many assets hold a term under this plan now.
    asset_count: int
    next_due_date: date | None
    next_days_left: int | None
    next_failed: bool


class InspectionTerm(BaseModel):
    plan_id: UUID
    plan_name: str
    #: The category a category plan covers; null for a plan of one asset.
    plan_category_id: UUID | None
    plan_category_name: str | None
    plan_category_code: str | None
    interval_months: int
    usual_performer: str | None
    item_id: UUID
    item_name: str
    serial_number: str | None
    asset_tag: str | None
    status: str | None
    #: Where the asset stands now: the place it is checked out to, else its own.
    location_id: UUID | None
    location_name: str | None
    due_date: date
    #: Negative once the date has passed.
    days_left: int
    failed: bool


class InspectionTermCounts(BaseModel):
    """Counted over the search and filters, before the chosen chip."""

    all: int
    overdue: int
    soon: int
    later: int


class InspectionTermPage(PaginatedResponse[InspectionTerm]):
    counts: InspectionTermCounts


class InspectionEntryError(BaseModel):
    item_id: UUID
    plan_id: UUID
    error: str
    code: str | None = None


class InspectionRecordResult(BaseModel):
    success_count: int
    errors: list[InspectionEntryError]


class InspectionRecord(BaseModel):
    """One filled-in form: a single visit covering one term or several."""

    result: InspectionResult
    performed_at: date
    #: For the whole visit; split evenly over the entries.
    cost: Decimal | None = Field(None, ge=0, max_digits=10, decimal_places=2)
    currency: str | None = Field(None, max_length=3)
    performed_by: str | None = Field(None, max_length=255)
    note: str | None = None
    #: Sent again with a retry, so no term is recorded twice.
    record_key: UUID
