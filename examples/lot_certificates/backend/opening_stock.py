"""Lots that stood on the shelf before the module: booked in, and corrected.

The receiving rule meets goods as they arrive. Lots already in the warehouse
get their certificate number here: one internal receipt books them all, a line
to a lot, and a miscounted one is put right on that receipt. The receipt
belongs to this module (``module=MODULE``), so the warehouse lets it, and no
other module, correct it. Both functions flush; the caller commits.
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from decimal import Decimal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.warehouse.warehouse_api import (
    DocumentCreate,
    DocumentLineCreate,
    warehouse_api,
)

from .seams import MODULE


@dataclass(frozen=True)
class OpeningLot:
    """One lot found on the shelf, and the certificate it came with."""

    product_template_id: UUID
    batch_number: str
    quantity: Decimal
    certificate: str


async def book_in_lots_async(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID,
    location_id: UUID,
    lots: Sequence[OpeningLot],
) -> UUID:
    """Receive *lots* onto one shelf in one document; its id.

    Keep the id: a correction names the receipt it corrects.
    """
    receipt = await warehouse_api.create_and_confirm_document_async(
        db,
        org_id,
        DocumentCreate(
            type='INTERNAL_IN',
            target_location_id=location_id,
            lines=[
                DocumentLineCreate(
                    product_template_id=lot.product_template_id,
                    batch_number=lot.batch_number,
                    expected_quantity=lot.quantity,
                    meta_data={MODULE: {'number': lot.certificate}},
                )
                for lot in lots
            ],
        ),
        user_id,
        module=MODULE,
    )
    await warehouse_api.complete_document_async(db, org_id, receipt.id, MODULE, user_id)
    return receipt.id


async def correct_count_async(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID,
    receipt_id: UUID,
    deltas: Mapping[UUID, Decimal],
) -> UUID:
    """Put a miscounted lot right: ``-2`` takes two off a line. The correction's id.

    A refusal is a ``DocumentChangeRefusedError`` whose message is written for the
    reader, so it is left to reach the screen.
    """
    correction = await warehouse_api.correct_receipt_async(
        db, org_id, receipt_id, MODULE, user_id, deltas=deltas
    )
    return correction.id
