"""Which date is right, when a known lot arrives with another one.

A lot has one expiry date, and stock reads it before the date of any record.
A delivery that states another date for a lot already on record is therefore
a question for a person: either the pack was misread or the record is wrong.
Every door that receives asks it, and the answer is written on the lot and in
the audit log when the delivery is posted.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppException
from app.core.public_api import core_api
from app.i18n.service import get_current_lang, get_error_message

from . import document_types as dt
from ._lot_parts import LotPart, lot_name_of, parts_of
from ._wms_line_utils import _line_template_id
from .models import Document, DocumentLine


class LotExpiryConflictError(AppException):
    """409: a lot is on record with another date than the delivery states.

    One row per line and lot, naming both dates. The same call goes again
    with the chosen ``expiry_date`` and the other as ``rejected_expiry_date``.
    """

    def __init__(self, rows: list[dict[str, Any]]) -> None:
        lang = get_current_lang()
        super().__init__(
            status_code=409,
            code='LOT_EXPIRY_CONFLICT',
            message=' '.join(
                get_error_message(
                    'document_lot_expiry_conflict',
                    lang,
                    lot=row['lot_name'],
                    product=row['product'],
                    known=row['known_expiry_date'],
                    stated=row['expiry_date'],
                )
                for row in rows
            ),
            extra={'lines': rows},
        )


@dataclass(frozen=True)
class LotAnswer:
    """The date a person chose for a lot, and the one they turned down."""

    template_id: UUID
    lot_name: str
    is_serial: bool
    expiry_date: date
    rejected_expiry_date: date


def _lots_on(
    lines: Sequence[DocumentLine], *, as_planned: bool = False
) -> dict[tuple[UUID, str], list[tuple[DocumentLine, LotPart]]]:
    """Every dated, named lot the lines bring in, by product and lot name.

    Goods coming back keep the date they left with, which may be an opened
    pack's own, so a line that returns an earlier one is not asked about.
    """
    lots: dict[tuple[UUID, str], list[tuple[DocumentLine, LotPart]]] = {}
    for line in lines:
        template_id = _line_template_id(line)
        if template_id is None or line.corrects_line_id is not None:
            continue
        quantity = line.expected_quantity if as_planned else line.done_quantity
        for part in parts_of(line, quantity or Decimal('0')):
            name = lot_name_of(line, part)
            if name and part.expiry_date:
                lots.setdefault((template_id, name), []).append((line, part))
    return lots


def _answered(parts: Sequence[LotPart]) -> LotPart | None:
    return next((p for p in reversed(parts) if p.rejected_expiry_date), None)


async def known_expiry_async(
    db: AsyncSession,
    org_id: UUID,
    template_id: UUID,
    lot_name: str,
    parts: Sequence[LotPart],
) -> date | None:
    """The date the lot stands at, before the goods being weighed.

    An answer already given for this delivery comes first, then the lot on
    record, then what the delivery itself said of it earlier (*parts*).
    """
    answered = _answered(parts)
    if answered is not None:
        return answered.expiry_date
    lot = await core_api.stock.get_lot_by_name_async(db, org_id, template_id, lot_name)
    if lot is not None and lot.expiry_date is not None:
        return lot.expiry_date
    return parts[0].expiry_date if parts else None


async def delivery_expiry_async(
    db: AsyncSession,
    org_id: UUID,
    doc_lines: Sequence[DocumentLine],
    template_id: UUID,
    lot_name: str,
) -> date | None:
    """The date a lot stands at for a delivery still being received."""
    received = _lots_on(doc_lines).get((template_id, lot_name), [])
    return await known_expiry_async(
        db, org_id, template_id, lot_name, [part for _, part in received]
    )


async def assert_lot_expiries_agree_async(
    db: AsyncSession, org_id: UUID, doc: Document, *, as_planned: bool = False
) -> list[LotAnswer]:
    """Refuse a receipt that gives a lot another date nobody was asked about.

    Returns the answers the delivery carries, for the posting to write.
    ``as_planned`` weighs what the document plans to bring, for a press that
    parks it behind an approval, where nobody stands to answer.
    """
    if not dt.is_receipt(doc.type) or doc.stock_already_applied:
        return []
    conflicts: list[dict[str, Any]] = []
    answers: list[LotAnswer] = []
    for (template_id, name), rows in _lots_on(doc.lines, as_planned=as_planned).items():
        parts = [part for _, part in rows]
        answered = _answered(parts)
        known = await known_expiry_async(db, org_id, template_id, name, parts)
        conflicts.extend(
            {
                'line_id': str(line.id),
                'line_number': line.line_number,
                'product': line.name or '',
                'lot_name': name,
                'expiry_date': part.expiry_date.isoformat(),
                'known_expiry_date': known.isoformat(),
            }
            for line, part in rows
            if known and part.expiry_date and part.expiry_date != known
        )
        if answered and answered.expiry_date and answered.rejected_expiry_date:
            answers.append(
                LotAnswer(
                    template_id,
                    name,
                    any(line.serial_number for line, _ in rows),
                    answered.expiry_date,
                    answered.rejected_expiry_date,
                )
            )
    if conflicts:
        raise LotExpiryConflictError(conflicts)
    return answers


async def write_lot_answers_async(
    db: AsyncSession, doc: Document, answers: Sequence[LotAnswer], user_id: UUID
) -> None:
    """Give each lot asked about the date chosen for it, and say so in the log."""
    for answer in answers:
        lot_id = await core_api.stock.get_or_create_lot_async(
            db,
            doc.organization_id,
            answer.template_id,
            answer.lot_name,
            is_serial=answer.is_serial,
            expiry_date=answer.expiry_date,
        )
        await core_api.stock.set_lot_expiry_async(
            db,
            doc.organization_id,
            lot_id,
            answer.expiry_date,
            rejected_expiry_date=answer.rejected_expiry_date,
            document_number=doc.number,
            user_id=user_id,
        )
