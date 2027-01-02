"""Schemas of the request screen: what a member asks for and how it goes.

Nothing here carries a price, a shelf or another person: who may only ask sees
their own requests and what is on hand, and no more of the warehouse.
"""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, Field, computed_field, field_validator

from app.core.exceptions import ServiceRejectionError
from app.core.module_sdk import QUANTITY_MAX

#: Where a request stands, in the words the asker reads.
RequestState = Literal[
    'waiting',
    'waiting_approval',
    'approved',
    'accepted',
    'picking',
    'issued',
    'partly_issued',
    'rejected',
    'cancelled',
]


class RequestableProduct(BaseModel):
    """A product offered to ask for."""

    product_template_id: UUID
    name: str
    sku: str | None = None
    brand: str | None = None
    uom_symbol: str | None = None
    #: What no other document holds, in the product's unit.
    on_hand: Decimal


class RequestLineCreate(BaseModel):
    product_template_id: UUID
    #: In the product's unit.
    quantity: Decimal = Field(gt=0, le=QUANTITY_MAX, decimal_places=3)


class RequestCreate(BaseModel):
    lines: list[RequestLineCreate] = Field(min_length=1)
    #: What it is for.
    purpose: str | None = Field(default=None, max_length=2000)
    needed_by: date | None = None

    @field_validator('purpose')
    @classmethod
    def reject_null_bytes(cls, v: str | None) -> str | None:
        if v is not None and '\x00' in v:
            raise ServiceRejectionError('text_has_a_null_character')
        return v


class RequestLine(BaseModel):
    """One product of a request, whatever shelves it is taken from."""

    name: str
    #: What was asked for; zero for a product the warehouse added.
    quantity: Decimal
    #: Set once the request is issued: what was handed over.
    issued_quantity: Decimal | None = None
    uom_symbol: str | None = None

    @computed_field  # type: ignore[prop-decorator]
    @property
    def missing_quantity(self) -> Decimal | None:
        """Once the request is issued: what was asked for and not handed over."""
        if self.issued_quantity is None:
            return None
        return max(self.quantity - self.issued_quantity, Decimal('0'))


class RequestSchema(BaseModel):
    id: UUID
    #: Empty until the warehouse or an approver takes the request up.
    number: str | None = None
    state: RequestState
    created_at: datetime
    needed_by: date | None = None
    purpose: str | None = None
    lines: list[RequestLine]
    rejection_reason: str | None = None
