"""What an original document's figures and status are after later documents.

A correction or a return restates part of a completed line, and a write-off
or a transfer takes quarantined goods off the shelf a receipt held them on.
The stored document stays the record it was filed as; this read-time view
carries the figures and status those later documents left behind, so the
original's screen and its printout show the delivery that stands now and
name the correction or write-off that changed it.
"""

from __future__ import annotations

from collections import defaultdict
from decimal import Decimal
from uuid import UUID

from sqlalchemy import and_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import LotStatus
from app.core.money import quantise
from app.core.public_api import core_api

from . import document_types as dt
from .document_value_service import compute_line_gross, compute_line_tax
from .models import (
    Document,
    DocumentLine,
    DocumentLineStatus,
    DocumentRelation,
    DocumentStatus,
)

#: The transient attribute carrying the read-time overrides on a document or
#: a line. It is not a column: the ORM row keeps what was filed.
CURRENT_VALUES = '_current_values'
_QTY_STEP = Decimal('0.001')
_CLEARED_CODES = ('SURPLUS', 'SHORTAGE', 'DAMAGE', 'QUALITY_HOLD')


def _quantity(value: Decimal) -> Decimal:
    """A quantity in the scale every quantity column keeps."""
    return value.quantize(_QTY_STEP)


def current_values(obj: object) -> dict[str, object]:
    """The read-time overrides attached to *obj*, or an empty mapping."""
    return getattr(obj, CURRENT_VALUES, None) or {}


def _reference(document: Document) -> dict[str, object]:
    return {
        'id': document.id,
        'number': document.number,
        'type': document.type,
        'status': document.status,
        'created_at': document.created_at,
        'reason_code': document.reason_code,
    }


def _line_status(code: str | None, done: Decimal, expected: Decimal) -> str:
    if code:
        return DocumentLineStatus.EXCEPTION.value
    if done >= expected:
        return DocumentLineStatus.DONE.value
    if done > 0:
        return DocumentLineStatus.PARTIAL.value
    return DocumentLineStatus.PENDING.value


async def _restatement_deltas_async(
    db: AsyncSession, org_id: UUID, doc_id: UUID, line_ids: list[UUID]
) -> tuple[dict[UUID, Decimal], dict[UUID, Document]]:
    """What completed corrections took off or added to each line.

    Only a ``corrects`` correction restates the original's figures. A return
    is its own document and an Undo reversal stores a ``reverses`` relation
    instead; neither makes the filed figures of the original wrong, so both
    stay out of the restatement.
    """
    deltas: dict[UUID, Decimal] = defaultdict(Decimal)
    corrections: dict[UUID, Document] = {}
    correction_rows = (
        await db.execute(
            select(DocumentLine.corrects_line_id, DocumentLine.done_quantity, Document)
            .join(Document, Document.id == DocumentLine.document_id)
            .join(
                DocumentRelation,
                and_(
                    DocumentRelation.source_document_id == Document.id,
                    DocumentRelation.target_document_id == doc_id,
                    DocumentRelation.relation_type == 'corrects',
                ),
            )
            .where(
                Document.organization_id == org_id,
                Document.corrects_document_id == doc_id,
                Document.status == DocumentStatus.COMPLETED.value,
                DocumentLine.corrects_line_id.in_(line_ids),
            )
            .order_by(Document.created_at, Document.id)
        )
    ).all()
    for line_id, delta, correction in correction_rows:
        if line_id is None:
            continue
        deltas[line_id] += delta or Decimal('0')
        corrections[correction.id] = correction
    return deltas, corrections


async def _write_offs_async(
    db: AsyncSession, org_id: UUID, doc_id: UUID
) -> list[Document]:
    """The completed write-offs that disposed of goods this document held."""
    rows = (
        await db.execute(
            select(Document)
            .join(
                DocumentRelation,
                DocumentRelation.source_document_id == Document.id,
            )
            .where(
                Document.organization_id == org_id,
                DocumentRelation.target_document_id == doc_id,
                DocumentRelation.relation_type == 'writes_off',
                Document.status == DocumentStatus.COMPLETED.value,
            )
            .order_by(Document.created_at, Document.id)
        )
    ).scalars()
    write_offs: dict[UUID, Document] = {}
    for write_off in rows:
        write_offs[write_off.id] = write_off
    return list(write_offs.values())


async def _write_off_disposals_async(
    db: AsyncSession, org_id: UUID, write_offs: list[Document]
) -> dict[tuple[UUID, str], Decimal]:
    """How much of each product's batch the completed write-offs took.

    A batch line is held by its lot's status rather than by a reservation
    row, so a write-off leaves no reservation change to read. The write-off
    line names the batch it took (or the record the batch stands on), and
    its quantity is what the receipt line's hold gives up.
    """
    if not write_offs:
        return {}
    write_off_lines = (
        (
            await db.execute(
                select(DocumentLine).where(
                    DocumentLine.document_id.in_([w.id for w in write_offs])
                )
            )
        )
        .scalars()
        .all()
    )
    lot_names: dict[UUID, str | None] = {}
    disposed: dict[tuple[UUID, str], Decimal] = defaultdict(Decimal)
    for write_off_line in write_off_lines:
        template_id = write_off_line.product_template_id
        item = write_off_line.item
        if template_id is None and item is not None:
            template_id = item.template_id
        if template_id is None:
            continue
        lot_name = write_off_line.batch_number or write_off_line.serial_number
        if lot_name is None and item is not None and item.lot_id is not None:
            if item.lot_id not in lot_names:
                lot = await core_api.stock.get_lot_async(db, org_id, item.lot_id)
                lot_names[item.lot_id] = lot.name if lot else None
            lot_name = lot_names[item.lot_id]
        if not lot_name:
            continue
        disposed[(template_id, lot_name)] += await core_api.uoms.to_stock_uom_async(
            db,
            org_id,
            template_id,
            write_off_line.done_quantity,
            write_off_line.uom_id,
        )
    return disposed


async def _held_now_async(
    db: AsyncSession, org_id: UUID, doc: Document, lines: list[DocumentLine]
) -> dict[UUID, Decimal]:
    """How much each receipt line still holds in quarantine, in stock units."""
    if not dt.is_receipt(doc.type) or not any(line.held_quantity for line in lines):
        return {}
    held: dict[UUID, Decimal] = {}
    reservations = await core_api.stock.list_document_reservations_async(
        db, org_id, doc.id
    )
    for reservation in reservations:
        if reservation.document_line_id is None:
            continue
        held[reservation.document_line_id] = (
            held.get(reservation.document_line_id, Decimal('0')) + reservation.quantity
        )
    return held


async def _line_held_async(
    db: AsyncSession,
    org_id: UUID,
    line: DocumentLine,
    held_now: dict[UUID, Decimal],
    disposed: dict[tuple[UUID, str], Decimal],
) -> Decimal:
    """The line's current held quantity in the line's own unit."""
    if line.batch_number or line.serial_number:
        # A named batch is held by its lot status, not by a reservation row:
        # it stays held only while the lot is still quarantined and has goods
        # on hand. A write-off of the batch takes its quantity off the hold,
        # and a write-off leaving the lot empty releases the rest.
        lot_name = line.serial_number or line.batch_number
        if not lot_name or line.product_template_id is None:
            return _quantity(Decimal('0'))
        lot = await core_api.stock.get_lot_by_name_async(
            db, org_id, line.product_template_id, lot_name
        )
        if lot is None or lot.status != LotStatus.QUARANTINED:
            return _quantity(Decimal('0'))
        detail = await core_api.stock.get_lot_detail_async(db, org_id, lot.id)
        if detail is None or detail.on_hand <= 0:
            return _quantity(Decimal('0'))
        held_stock = await core_api.uoms.to_stock_uom_async(
            db, org_id, line.product_template_id, line.held_quantity, line.uom_id
        )
        if held_stock <= 0:
            return _quantity(Decimal('0'))
        remaining_stock = held_stock - disposed.get(
            (line.product_template_id, lot_name), Decimal('0')
        )
        remaining_stock = max(Decimal('0'), remaining_stock)
        remaining_stock = min(remaining_stock, detail.on_hand)
        # Back into the line's own unit, keeping the ratio the conversion
        # gave, so a receipt stated in the supplier's unit reads the same.
        return _quantity(remaining_stock * line.held_quantity / held_stock)
    stock_held = held_now.get(line.id, Decimal('0'))
    if line.uom_id is None:
        return _quantity(stock_held)
    stock_of_stored = await core_api.uoms.to_stock_uom_async(
        db, org_id, line.product_template_id, line.held_quantity, line.uom_id
    )
    if stock_of_stored <= 0:
        return _quantity(stock_held)
    return _quantity(stock_held * line.held_quantity / stock_of_stored)


def _line_values(
    line: DocumentLine, effective_done: Decimal
) -> tuple[Decimal | None, Decimal | None, Decimal | None]:
    if line.unit_price is None:
        return line.line_value, line.line_tax, line.line_gross
    line_value = quantise(effective_done * line.unit_price)
    line_tax = compute_line_tax(line_value, line.tax_rate)
    return line_value, line_tax, compute_line_gross(line_value, line_tax)


async def _line_current_async(
    db: AsyncSession,
    org_id: UUID,
    doc: Document,
    line: DocumentLine,
    deltas: dict[UUID, Decimal],
    held_now: dict[UUID, Decimal],
    disposed: dict[tuple[UUID, str], Decimal],
) -> tuple[
    dict[str, object],
    tuple[Decimal | None, Decimal | None, Decimal | None],
    bool,
]:
    """One line's current figures, status and whether its hold moved."""
    effective_done = _quantity(line.done_quantity + deltas.get(line.id, Decimal('0')))
    effective_held = line.held_quantity
    moved = False
    if dt.is_receipt(doc.type) and line.held_quantity > 0:
        effective_held = await _line_held_async(db, org_id, line, held_now, disposed)
        moved = effective_held != line.held_quantity

    code = line.discrepancy_code
    reason = line.discrepancy_reason
    if (
        effective_done == line.expected_quantity
        and effective_held <= 0
        and code in _CLEARED_CODES
    ):
        code = None
        reason = None

    values = _line_values(line, effective_done)
    overrides: dict[str, object] = {
        'done_quantity': effective_done,
        'held_quantity': effective_held,
        'discrepancy_code': code,
        'discrepancy_reason': reason,
        'line_status': _line_status(code, effective_done, line.expected_quantity),
        'line_value': values[0],
        'line_tax': values[1],
        'line_gross': values[2],
    }
    return overrides, values, moved


def _totals(
    values: list[tuple[Decimal | None, Decimal | None, Decimal | None]],
) -> tuple[Decimal | None, Decimal | None, Decimal | None]:
    if not any(value is not None for value, _tax, _gross in values):
        return None, None, None
    return (
        quantise(
            sum(
                (value for value, _tax, _gross in values if value is not None),
                Decimal('0'),
            )
        ),
        quantise(
            sum(
                (tax for _value, tax, _gross in values if tax is not None),
                Decimal('0'),
            )
        ),
        quantise(
            sum(
                (gross for _value, _tax, gross in values if gross is not None),
                Decimal('0'),
            )
        ),
    )


async def attach_current_figures_async(
    db: AsyncSession, org_id: UUID, doc: Document
) -> None:
    """Attach the current view of a completed original document.

    The stored lines and totals are left alone. Completed corrections
    restate their lines' done quantity and value; remaining quarantine
    reservations are the held quantity a receipt still has; and the
    write-offs that disposed of those held goods are named for a link.
    """
    if doc.status != DocumentStatus.COMPLETED.value or doc.type == dt.CORRECTION:
        return
    lines = list(doc.lines)
    if not lines:
        return
    line_ids = [line.id for line in lines]
    deltas, corrections = await _restatement_deltas_async(db, org_id, doc.id, line_ids)
    write_offs = await _write_offs_async(db, org_id, doc.id)
    disposed = await _write_off_disposals_async(db, org_id, write_offs)
    held_now = await _held_now_async(db, org_id, doc, lines)

    line_overrides: dict[UUID, dict[str, object]] = {}
    effective_values: list[tuple[Decimal | None, Decimal | None, Decimal | None]] = []
    changed = bool(deltas or write_offs)
    for line in lines:
        overrides, values, moved = await _line_current_async(
            db, org_id, doc, line, deltas, held_now, disposed
        )
        line_overrides[line.id] = overrides
        effective_values.append(values)
        changed = changed or moved
    if not changed:
        return

    total_net, total_tax, total_gross = _totals(effective_values)
    for line in lines:
        setattr(line, CURRENT_VALUES, line_overrides[line.id])
    setattr(
        doc,
        CURRENT_VALUES,
        {
            'total_net': total_net,
            'total_tax': total_tax,
            'total_gross': total_gross,
            'corrections': [_reference(c) for c in corrections.values()],
            'write_offs': [_reference(w) for w in write_offs],
        },
    )
