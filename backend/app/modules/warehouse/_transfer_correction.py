"""Correcting a completed transfer: another transfer, for the difference.

A transfer is goods moved between two shelves, so restating its quantity moves goods
again: back to the source for less (a return of the transfer), and once more from the
source for more. Both are ordinary transfers that carry the records and their movements
together. Each is linked ``corrects`` to the original, whose lines it restates.
"""

from __future__ import annotations

from decimal import Decimal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType
from app.core.exceptions import ServiceRejectionError
from app.core.public_api import core_api
from app.i18n.service import get_unit_label, stated_quantity

from ._document_status_history import record_status_change
from ._stock_executor_helpers import same_goods_on_async
from ._types import CorrectionDelta
from .document_numbering_service import temporary_number
from .document_return_service import create_return
from .document_value_service import recompute_document_values
from .models import Document, DocumentLine, DocumentRelation, DocumentStatus


async def create_transfer_correction(
    db: AsyncSession,
    original: Document,
    changes: list[CorrectionDelta],
    org_id: UUID,
    user_id: UUID,
    notes: str | None,
    reason_code: str | None,
    created_by_module: str | None,
) -> Document:
    """The draft transfer that moves the difference, for the caller to read back.

    One transfer goes one way, so lines going up and lines going down are corrected
    separately.
    """
    lines_by_number = {line.line_number: line for line in original.lines}
    stated = [
        (
            lines_by_number[int(change['original_line_number'])],
            Decimal(str(change['quantity_delta'])),
            change.get('notes'),
        )
        for change in changes
        if Decimal(str(change['quantity_delta']))
    ]
    if not stated:
        raise ServiceRejectionError('document_correction_no_lines')
    more = [change for change in stated if change[1] > 0]
    if more and len(more) < len(stated):
        raise ServiceRejectionError('document_correction_both_directions')

    if more:
        correction = await _move_more(
            db, original, more, org_id, user_id, notes, reason_code
        )
    else:
        correction = await create_return(
            db,
            original.id,
            [
                {
                    'original_line_number': line.line_number,
                    'return_quantity': -delta,
                    'reason': note,
                }
                for line, delta, note in stated
            ],
            org_id,
            user_id,
            notes=notes,
            reason_code=reason_code,
        )
    correction.corrects_document_id = original.id
    correction.external_reference = original.number
    correction.created_by_module = created_by_module
    db.add(
        DocumentRelation(
            source_document_id=correction.id,
            target_document_id=original.id,
            relation_type='corrects',
        )
    )
    await db.flush()
    return correction


async def _move_more(
    db: AsyncSession,
    original: Document,
    stated: list[tuple[DocumentLine, Decimal, str | None]],
    org_id: UUID,
    user_id: UUID,
    notes: str | None,
    reason_code: str | None,
) -> Document:
    """A further transfer, the same way, of what the lines gained."""
    correction = Document(
        organization_id=org_id,
        type=original.type,
        number=temporary_number(),
        status=DocumentStatus.DRAFT.value,
        partner_id=original.partner_id,
        source_location_id=original.source_location_id,
        target_location_id=original.target_location_id,
        notes=notes,
        reason_code=reason_code,
        meta_data=original.meta_data,
        created_by=user_id,
        currency=original.currency,
    )
    claimed: dict[UUID, Decimal] = {}
    for line, delta, note in stated:
        for record_id, quantity in await _taken_from_the_source(
            db, org_id, original, line, delta, claimed
        ):
            correction.lines.append(
                DocumentLine(
                    line_number=len(correction.lines) + 1,
                    item_id=record_id,
                    product_template_id=line.product_template_id,
                    name=line.name,
                    brand=line.brand,
                    barcode=line.barcode,
                    quantity=quantity,
                    expected_quantity=quantity,
                    done_quantity=Decimal('0'),
                    uom_id=line.uom_id,
                    batch_number=line.batch_number,
                    expiry_date=line.expiry_date,
                    unit_price=line.unit_price,
                    tax_rate=line.tax_rate,
                    corrects_line_id=line.id,
                    source_location_id=line.source_location_id,
                    target_location_id=line.target_location_id,
                    currency=line.currency,
                    notes=note,
                    meta_data=line.meta_data,
                )
            )
    db.add(correction)
    await db.flush()
    record_status_change(
        db,
        correction,
        DocumentStatus.DRAFT.value,
        changed_by=user_id,
        changed_at=correction.created_at,
    )
    await db.refresh(correction, ['lines'])
    recompute_document_values(correction)
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.CREATE,
        target_type=AuditTargetType.DOCUMENT,
        target_id=correction.id,
        snapshot={
            'number': correction.number,
            'type': correction.type,
            'corrects_number': original.number,
            'reason_code': reason_code,
        },
    )
    return correction


async def _taken_from_the_source(
    db: AsyncSession,
    org_id: UUID,
    original: Document,
    line: DocumentLine,
    quantity: Decimal,
    claimed: dict[UUID, Decimal],
) -> list[tuple[UUID, Decimal]]:
    """The records on the source shelf that give *quantity* more of the line's goods.

    A transfer line takes from one record, so the quantity (in the line's unit) is
    shared over as many as it needs. *claimed* carries what earlier lines took, in the
    stock unit. Refused when the source does not hold it.
    """
    shelf_id = line.source_location_id or original.source_location_id
    moved = (
        await core_api.items.get_async(db, org_id, line.item_id)
        if line.item_id is not None
        else None
    )
    records = []
    if moved is not None and moved.template_id is not None and shelf_id is not None:
        if moved.location_id == shelf_id:
            records.append(moved)
        records += await same_goods_on_async(db, org_id, shelf_id, moved, moved.lot_id)
    needed = await core_api.uoms.to_stock_uom_async(
        db,
        org_id,
        line.product_template_id or (moved.template_id if moved else None),
        quantity,
        line.uom_id,
    )
    taken: list[tuple[UUID, Decimal]] = []
    left, unshared = needed, quantity
    for record in records:
        free = (record.quantity or Decimal('0')) - claimed.get(record.id, Decimal('0'))
        part = min(free, left)
        if part <= 0:
            continue
        claimed[record.id] = claimed.get(record.id, Decimal('0')) + part
        left -= part
        share = unshared if not left else quantity * part / needed
        unshared -= share
        taken.append((record.id, share))
        if not left:
            return taken

    place = (
        await core_api.locations.get_async(db, org_id, shelf_id) if shelf_id else None
    )
    uom = (
        await core_api.uoms.get_async(db, line.uom_id, org_id) if line.uom_id else None
    )
    unit = f' {get_unit_label(uom.symbol)}' if uom else ''
    held = quantity * (needed - left) / needed
    raise ServiceRejectionError(
        'document_correction_source_lacks',
        place=place.name if place else '',
        item=line.name or line.barcode or f'#{line.line_number}',
        held=f'{stated_quantity(held)}{unit}',
        quantity=f'{stated_quantity(quantity)}{unit}',
    )
