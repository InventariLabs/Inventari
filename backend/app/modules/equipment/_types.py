"""The shapes the equipment services hand to each other."""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Any, TypedDict
from uuid import UUID

from app.core.file_import import FileAnalysis


class CheckoutRequest(TypedDict):
    """What a checkout approval request remembers about its holder."""

    holder: str
    holder_kind: str
    assigned_to_name: str | None
    assignee_partner_id: str | None
    checkout_location_id: str | None
    expected_return_at: str | None


class CampaignSnapshot(TypedDict):
    name: str
    scope_type: str
    deadline: str | None
    status: str


class CampaignCounts(TypedDict):
    total: int
    confirmed: int
    disputed: int
    pending: int
    expired: int
    returned: int


class ScopeCounts(TypedDict):
    assets: int
    people: int
    without_email: int
    holders: list[str]


class LaunchOutcome(TypedDict):
    responses_created: int
    skipped_no_email: int
    skipped_people: list[str]
    emails_sent: int
    emails_failed: int
    email_unavailable: bool


class ReminderOutcome(TypedDict):
    reminders_sent: int
    awaiting_reply: int
    reminded_recently: int
    not_delivered: int
    email_unavailable: bool


class AuditIdentity(TypedDict):
    name: str | None
    serial_number: str | None


class BookValue(TypedDict):
    purchase_price: Decimal | None
    book_value: Decimal
    depreciation_pct: Decimal
    useful_life_years: int
    is_depreciable: bool


class AssetBookValue(BookValue):
    item_id: str
    item_name: str
    serial_number: str | None


class HeldAsset(TypedDict):
    assignment_id: UUID
    item_id: UUID
    item_name: str
    item_barcode: str | None
    category_name: str | None
    category_code: str | None
    checked_out_at: datetime
    expected_return_at: datetime | None
    checkout_notes: str | None
    equipment_status: str | None
    warranty_until: str | date | None
    serial_number: str | None
    image_url: str | None
    model_image_url: str | None
    holder_name: str | None
    holder_kind: str | None


class ReturnedAsset(TypedDict):
    assignment_id: UUID
    item_id: UUID
    item_name: str
    checked_out_at: datetime
    checked_in_at: datetime | None
    checkin_condition: str | None


class ImportOutcome(TypedDict):
    imported: int
    failed: int
    skipped: int
    updated: int
    errors: list[dict[str, Any]]
    refused_file: dict[str, str] | None
    skipped_serials: list[str]
    created_locations: list[str]
    created_categories: list[str]


class ImportAnalysis(FileAnalysis):
    suggested_mapping: dict[str, str]
