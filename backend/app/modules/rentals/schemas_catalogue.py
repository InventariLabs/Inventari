"""What there is to book for one window."""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel

from .schemas import CategoryOption

CatalogueKind = Literal['model', 'unit', 'kit']


class CatalogueUnit(BaseModel):
    """One unit, as a search or a scanned label finds it."""

    id: UUID
    name: str
    serial_number: str | None = None
    asset_tag: str | None = None
    barcode: str | None = None
    label_code: str | None = None
    image_url: str | None = None
    free: bool
    #: Where the unit is taken: the next time it is free for a window of this length.
    free_from: datetime | None = None
    price: Decimal | None = None


class CatalogueEntry(BaseModel):
    """A model, a unit that has no model, or a kit."""

    kind: CatalogueKind
    name: str
    model: str | None = None
    kit_id: UUID | None = None
    #: A kit's scannable code.
    code: str | None = None
    #: What a kit holds, in words.
    summary: str | None = None
    category_ids: list[UUID]
    image_url: str | None = None
    total: int
    free: int
    #: Where nothing is free: the next time one is, for a window of this length.
    free_from: datetime | None = None
    #: What one costs for the window; ``None`` with no rental price.
    price: Decimal | None = None
    #: The units a model holds; a unit without a model is its own only one.
    units: list[CatalogueUnit]


class CatalogueResponse(BaseModel):
    #: ``None`` while the organization has no price list.
    currency: str | None = None
    categories: list[CategoryOption]
    entries: list[CatalogueEntry]
