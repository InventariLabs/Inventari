from collections.abc import Sequence
from decimal import Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.contracts import AuditAction, AuditTargetType
from app.core.contracts.events import DocumentReturnedPayload
from app.core.db_utils import acquire_advisory_lock
from app.core.events import emit_transactional_safe
from app.core.exceptions import ServiceRejectionError
from app.core.logging import get_logger
from app.core.public_api import core_api
from app.i18n.service import get_unit_label, stated_quantity

from . import document_types as dt
from ._document_status_history import record_status_change
from ._line_reversals import reversible_quantities_async, reversible_quantity_async
from ._types import ReturnedLine
from .document_numbering_service import temporary_number
from .document_query_service import get_document
from .events import DocumentEvent
from .models import Document, DocumentLine, DocumentRelation, DocumentStatus

logger = get_logger(__name__)


async def _beyond_left(
    db: AsyncSession,
    org_id: UUID,
    original_line: DocumentLine,
    quantity: Decimal,
    left: Decimal,
) -> ServiceRejectionError:
    """The refusal of a return taking *quantity* of a line that has *left* to give."""
    unit = ''
    if original_line.uom_id is not None:
        uom = await core_api.uoms.get_async(db, original_line.uom_id, org_id)
        unit = f' {get_unit_label(uom.symbol)}' if uom else ''
    return ServiceRejectionError(
        'document_return_quantity_exceeds_left',
        quantity=f'{stated_quantity(quantity)}{unit}',
        line=original_line.line_number,
        left=f'{stated_quantity(left)}{unit}',
        done=f'{stated_quantity(original_line.done_quantity)}{unit}',
    )


async def _record_the_goods_stand_in(
    db: AsyncSession,
    org_id: UUID,
    original: Document,
    orig_line: DocumentLine,
    quantity: Decimal,
) -> UUID | None:
    """The record a return line takes from: the line's, or the one holding the rest.

    A transfer moves the line's record to the target shelf, and a part returned leaves
    the rest there under another record. When the line's record has left the shelf the
    return takes from, the same goods are looked for there (card, batch, owner, expiry,
    holding enough), so a second return or an undo is not refused as taking from the
    wrong shelf.
    """
    if not dt.is_transfer(original.type) or orig_line.item_id is None:
        return orig_line.item_id
    shelf = original.target_location_id
    item = await core_api.items.get_async(db, org_id, orig_line.item_id)
    if item is None or item.template_id is None or item.location_id == shelf:
        return orig_line.item_id
    on_shelf = await core_api.items.list_async(
        db, org_id, storage_location_id=shelf, template_id=item.template_id
    )
    holding = [
        candidate
        for candidate in on_shelf
        if candidate.lot_id == item.lot_id
        and candidate.owner_id == item.owner_id
        and candidate.expiry_date == item.expiry_date
        and not candidate.serial_number
        and (candidate.quantity or Decimal('0')) >= quantity
    ]
    if not holding:
        return orig_line.item_id
    return min(holding, key=lambda c: (c.quantity or Decimal('0'), str(c.id))).id


async def _announce_return(
    db: AsyncSession, org_id: UUID, return_doc: Document, original_id: UUID
) -> None:
    """Tell whoever keeps the original's order that goods are coming back."""
    await emit_transactional_safe(
        db,
        DocumentEvent.RETURNED,
        DocumentReturnedPayload(
            organization_id=str(org_id),
            document_id=str(return_doc.id),
            document_type=return_doc.type,
            original_document_id=str(original_id),
        ),
    )


async def create_return(
    db: AsyncSession,
    original_id: UUID,
    lines: list[ReturnedLine],
    org_id: UUID,
    user_id: UUID,
    notes: str | None = None,
    reason_code: str | None = None,
) -> Document:
    # Serialise returns of one original: two concurrent ones would each read "still
    # there" and both pass the bound.
    await acquire_advisory_lock(db, f'document_return:{original_id}')
    original = await get_document(db, org_id, original_id)
    if not original:
        raise ServiceRejectionError('document_not_found')

    if original.status != DocumentStatus.COMPLETED.value:
        raise ServiceRejectionError('document_return_requires_completed')

    if not dt.is_return_eligible(original.type):
        raise ServiceRejectionError('document_return_type_not_eligible')

    # A document that only records a movement another step made posted
    # nothing itself; its return would move goods the original never did.
    if original.stock_already_applied:
        raise ServiceRejectionError('document_return_posts_nothing')

    if not lines:
        raise ServiceRejectionError('document_return_no_lines')

    orig_line_map: dict[int, DocumentLine] = {
        line.line_number: line for line in original.lines
    }

    doc_return_type = dt.return_type(original.type)
    # A return is a draft like any other: it carries an identifier until
    # confirmation draws its number (see document_numbering_service).
    number = temporary_number()

    # The goods go back the way they came, so the places swap; a delivery's return is a
    # receipt, whose place is its target.
    source_loc = original.target_location_id
    target_loc = original.source_location_id

    return_doc = Document(
        organization_id=org_id,
        type=doc_return_type,
        number=number,
        status=DocumentStatus.DRAFT.value,
        partner_id=original.partner_id,
        source_location_id=source_loc,
        target_location_id=target_loc,
        notes=notes,
        reason_code=reason_code,
        # Other modules' fields go back with the goods, as on a correction.
        meta_data=original.meta_data,
        created_by=user_id,
        currency=original.currency,
    )

    for i, return_line in enumerate(lines, 1):
        orig_line_num = return_line['original_line_number']
        return_qty = Decimal(str(return_line['return_quantity']))
        reason = return_line.get('reason')

        if orig_line_num not in orig_line_map:
            raise ServiceRejectionError(
                'document_original_line_missing',
                line=orig_line_num,
                number=original.number,
            )

        orig_line = orig_line_map[orig_line_num]

        if return_qty <= Decimal('0'):
            raise ServiceRejectionError(
                'document_return_quantity_not_positive', line=orig_line_num
            )

        # What is still there, not what once arrived: a line already
        # returned in full, or corrected away, has nothing left to send back.
        left = await reversible_quantity_async(db, org_id, orig_line)

        # The form's precision rule, asked here because these lines are built by hand.
        # Returning all that is left is exempt: it may be a posted figure such as an
        # opened package's 0.8.
        if orig_line.uom_id is not None and return_qty != left:
            await core_api.uoms.validate_quantity_precision_async(
                db, orig_line.uom_id, return_qty, org_id
            )

        if return_qty > left:
            raise await _beyond_left(db, org_id, orig_line, return_qty, left)

        new_line = DocumentLine(
            line_number=i,
            item_id=await _record_the_goods_stand_in(
                db, org_id, original, orig_line, return_qty
            ),
            product_template_id=orig_line.product_template_id,
            name=orig_line.name,
            brand=orig_line.brand,
            barcode=orig_line.barcode,
            quantity=return_qty,
            expected_quantity=return_qty,
            done_quantity=Decimal('0'),
            uom_id=orig_line.uom_id,
            batch_number=orig_line.batch_number,
            serial_number=orig_line.serial_number,
            expiry_date=orig_line.expiry_date,
            unit_price=orig_line.unit_price,
            tax_rate=orig_line.tax_rate,
            corrects_line_id=orig_line.id,
            currency=orig_line.currency,
            notes=reason,
            meta_data=orig_line.meta_data,
        )
        return_doc.lines.append(new_line)

    db.add(return_doc)
    await db.flush()
    record_status_change(
        db,
        return_doc,
        DocumentStatus.DRAFT.value,
        changed_by=user_id,
        changed_at=return_doc.created_at,
    )

    # Screens and printout name the original from this link in the reader's language, so
    # the return stores no note.
    relation = DocumentRelation(
        source_document_id=original.id,
        target_document_id=return_doc.id,
        relation_type='returns',
    )
    db.add(relation)

    # The return names the delivery it reverses, so the log answers "who sent
    # the goods back" without joining anything.
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.CREATE,
        target_type=AuditTargetType.DOCUMENT,
        target_id=return_doc.id,
        snapshot={
            'number': return_doc.number,
            'type': return_doc.type,
            'original_number': original.number,
            'reason_code': reason_code,
        },
    )

    await db.flush()
    # Read back as a GET would: the built object's lines have no unit loaded, and a lazy
    # load fails in an async session.
    return_doc = (
        (
            await db.execute(
                select(Document)
                .options(selectinload(Document.lines))
                .where(Document.id == return_doc.id)
                .execution_options(populate_existing=True)
            )
        )
        .scalars()
        .one()
    )
    await _announce_return(db, org_id, return_doc, original.id)
    # The same pointer the read path attaches.
    return_doc.return_of_id = original.id  # type: ignore[attr-defined]
    return_doc.return_of_number = original.number  # type: ignore[attr-defined]

    logger.info(
        'Created return %s (type=%s) for %s (%d lines)',
        return_doc.number,
        doc_return_type,
        original.number,
        len(lines),
    )
    return return_doc


def _goods(line: DocumentLine) -> tuple[object, ...]:
    """What a return line gives back, as the edit form sends it again."""
    return (
        line.item_id,
        line.product_template_id,
        line.batch_number,
        line.serial_number,
    )


def return_links(
    lines: Sequence[DocumentLine],
) -> list[tuple[tuple[object, ...], UUID]]:
    """The original line each line of a return gives back, read before the lines are
    rewritten.

    The edit form writes a draft's lines anew and does not carry this link, without
    which a saved return stops counting against its original.
    """
    return [
        (_goods(line), line.corrects_line_id)
        for line in sorted(lines, key=lambda line: line.line_number)
        if line.corrects_line_id is not None
    ]


def relink_return_lines(
    links: list[tuple[tuple[object, ...], UUID]], lines: Sequence[DocumentLine]
) -> None:
    """Give each rewritten line the link of the old line that carried the same goods.

    A line whose goods no old line carried stays without one, like an added line.
    """
    free = list(links)
    for line in lines:
        match = next(
            (i for i, (goods, _) in enumerate(free) if goods == _goods(line)), None
        )
        if match is not None:
            line.corrects_line_id = free.pop(match)[1]


async def keep_return_within_left_async(
    db: AsyncSession, org_id: UUID, return_doc: Document
) -> None:
    """Refuse a return draft whose lines give back more than their original has left.

    For returns made by copying or changed in the edit form (``create_return`` asks line
    by line). Call after the draft's lines are flushed, so they count like every return
    not cancelled. Takes ``create_return``'s lock, so two cannot each read "still
    there".
    """
    taken: dict[UUID, Decimal] = {}
    for line in return_doc.lines:
        if line.corrects_line_id is not None:
            taken[line.corrects_line_id] = (
                taken.get(line.corrects_line_id, Decimal('0')) + line.quantity
            )
    if not taken:
        return
    originals = (
        (
            await db.execute(
                select(DocumentLine)
                .join(Document, Document.id == DocumentLine.document_id)
                .where(
                    DocumentLine.id.in_(taken),
                    Document.organization_id == org_id,
                )
                .order_by(DocumentLine.line_number)
            )
        )
        .scalars()
        .all()
    )
    if not originals:
        return
    await acquire_advisory_lock(db, f'document_return:{originals[0].document_id}')
    left = await reversible_quantities_async(db, org_id, originals)
    for original in originals:
        if left[original.id] < 0:
            raise await _beyond_left(
                db,
                org_id,
                original,
                taken[original.id],
                left[original.id] + taken[original.id],
            )


async def keep_the_copy_a_return_async(
    db: AsyncSession, org_id: UUID, copy: Document, source: Document
) -> None:
    """Make *copy* a return of the document *source* returns, line for line.

    Otherwise returns could add up past what the receipt brought in. The copy names the
    same original, its lines give back the source's lines, and it is refused when those
    have too little left. A *source* that returns nothing is left alone.
    """
    returned_id = getattr(source, 'return_of_id', None)
    if returned_id is None:
        return
    for copied, line in zip(copy.lines, source.lines, strict=True):
        copied.corrects_line_id = line.corrects_line_id
    db.add(
        DocumentRelation(
            source_document_id=returned_id,
            target_document_id=copy.id,
            relation_type='returns',
        )
    )
    await db.flush()
    await keep_return_within_left_async(db, org_id, copy)
    await _announce_return(db, org_id, copy, returned_id)
    # The answer is a read of the copy, so it carries the pointer a GET does.
    copy.return_of_id = returned_id  # type: ignore[attr-defined]
    copy.return_of_number = getattr(source, 'return_of_number', None)  # type: ignore[attr-defined]
