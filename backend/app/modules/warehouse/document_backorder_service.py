from decimal import Decimal
from typing import Literal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType
from app.core.logging import get_logger
from app.core.public_api import core_api

from . import document_types as dt
from ._document_status_history import record_status_change
from .document_numbering_service import temporary_number
from .document_value_service import recompute_document_values
from .line_remainder_owners import remainder_owner
from .models import BACKORDER_CODES, Document, DocumentLine, DocumentStatus

logger = get_logger(__name__)

#: Where the unpicked rest of a short line goes.
ShortfallRemainder = Literal['backorder', 'order', 'closed']


async def maybe_create_backorder(
    db: AsyncSession,
    completed_doc: Document,
    org_id: UUID,
    user_id: UUID,
) -> Document | None:
    if not dt.is_backorder_eligible(completed_doc.type):
        return None

    shortage_lines = _find_shortage_lines(completed_doc)
    if not shortage_lines:
        return None

    backorder = await _create_backorder_document(
        db, completed_doc, shortage_lines, org_id, user_id
    )
    logger.info(
        'Created backorder %s for %s (%d lines)',
        backorder.number,
        completed_doc.number,
        len(shortage_lines),
    )
    return backorder


def shortfall_remainder(doc_type: str, line: DocumentLine) -> ShortfallRemainder:
    """What becomes of the part of a short *line* that was not picked.

    The rule ``maybe_create_backorder`` applies at completion, said ahead of
    it: a module's order keeps its own rest, a shortage code is owed on a
    backorder where the type takes one, and anything else closes the gap.
    """
    if remainder_owner(line) is not None:
        return 'order'
    if dt.is_backorder_eligible(doc_type) and line.discrepancy_code in BACKORDER_CODES:
        return 'backorder'
    return 'closed'


def _owed_on_backorder(line: DocumentLine) -> Decimal:
    # A line whose rest a module's order owns is never backordered: the order
    # is the expectation and still owes what did not arrive (see
    # ``line_remainder_owners``; a purchase order's line is one). What a
    # receipt held back did arrive — it is part of the done quantity and waits
    # for a decision under To do — so a backorder asks only for the goods that
    # never came, on any line.
    if remainder_owner(line) is not None:
        return Decimal('0')
    return line.expected_quantity - line.done_quantity


def _find_shortage_lines(doc: Document) -> list[DocumentLine]:
    return [
        line
        for line in doc.lines
        if _owed_on_backorder(line) > Decimal('0')
        and line.discrepancy_code in BACKORDER_CODES
    ]


async def _create_backorder_document(
    db: AsyncSession,
    original: Document,
    shortage_lines: list[DocumentLine],
    org_id: UUID,
    user_id: UUID,
) -> Document:
    # The backorder is the same business paper as the receipt it came from,
    # so it is numbered by the receipt's own rule: a type with a numbering
    # format of its own numbers the backorder by that format too, which puts
    # the two pieces of one receipt's paper in one series. The number itself
    # is drawn when this draft is confirmed — the format read there is the
    # one this document's own type carries, which is the receipt's type.
    number = temporary_number()

    backorder = Document(
        organization_id=org_id,
        type=original.type,
        number=number,
        status=DocumentStatus.DRAFT.value,
        partner_id=original.partner_id,
        source_location_id=original.source_location_id,
        target_location_id=original.target_location_id,
        # No note: the backorder names the document it came from through
        # ``backorder_id``, and the screens read that link in the reader's
        # language. A stored English sentence ("Backorder for IN/…") reached
        # every language and printed.
        external_reference=original.external_reference,
        created_by=user_id,
        backorder_id=original.id,
        currency=original.currency,
        # The rest of the same paper: what a module required on it still holds.
        meta_data=original.meta_data,
    )

    for i, orig_line in enumerate(shortage_lines, 1):
        remaining = _owed_on_backorder(orig_line)
        new_line = DocumentLine(
            line_number=i,
            item_id=orig_line.item_id,
            product_template_id=orig_line.product_template_id,
            name=orig_line.name,
            brand=orig_line.brand,
            barcode=orig_line.barcode,
            quantity=remaining,
            expected_quantity=remaining,
            done_quantity=Decimal('0'),
            uom_id=orig_line.uom_id,
            batch_number=orig_line.batch_number,
            serial_number=orig_line.serial_number,
            expiry_date=orig_line.expiry_date,
            unit_price=orig_line.unit_price,
            tax_rate=orig_line.tax_rate,
            currency=orig_line.currency,
            source_po_line_id=None,
            meta_data=orig_line.meta_data,
        )
        backorder.lines.append(new_line)

    # The lines carry a price, so the document has a value — and it had none:
    # nothing computed one for a document the application creates itself, so
    # a backorder sat in the register priced and worth nothing, and a value
    # threshold on approvals read it as zero. It is a plan, so its value is
    # what it plans.
    recompute_document_values(backorder)

    db.add(backorder)
    await db.flush()
    record_status_change(
        db,
        backorder,
        DocumentStatus.DRAFT.value,
        changed_by=user_id,
        changed_at=backorder.created_at,
    )
    # The application writes this draft, not a person, but it is a document
    # like any other: the log names it, its partner in words, and the receipt
    # it continues, which the log screen links to.
    partner = (original.partner_snapshot or {}).get('name')
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.CREATE,
        target_type=AuditTargetType.DOCUMENT,
        target_id=backorder.id,
        snapshot={
            'number': backorder.number,
            'type': backorder.type,
            'partner_id': str(backorder.partner_id) if backorder.partner_id else None,
            'partner_name': partner,
        },
        meta_data={
            'document_number': original.number,
            'source_document_id': str(original.id),
        },
    )
    return backorder
