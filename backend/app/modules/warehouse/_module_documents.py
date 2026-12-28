"""A module changes, cancels, completes or corrects a document it created
(``created_by_module``).

A change or a cancellation goes through only where the warehouse has not
started on what would change: an open scanning session or packages refuse
everything; a line with anything picked (``done_quantity``) keeps its quantity
and place, and its document cannot be cancelled.

A refusal is a ``DocumentChangeRefusedError``. Each call runs in a savepoint, so
a refusal leaves the document, its holds and the caller's transaction as they
were.

Lowering a line releases that much of its hold, raising it holds the extra where
the line takes from or refuses, an added line is held as on confirmation. Then
the pre-post checks run again, and one that holds the document parks it in
PENDING_APPROVAL. Changes and cancellations are journaled with module and user.
"""

from __future__ import annotations

from collections.abc import AsyncIterator, Iterable, Mapping, Sequence
from contextlib import asynccontextmanager
from datetime import date
from decimal import Decimal
from typing import TYPE_CHECKING, Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.contracts import AuditAction, AuditTargetType
from app.core.exceptions import (
    PeriodClosedError,
    ServiceRejectionError,
    StockUnavailableError,
)
from app.core.module_sdk import InterceptorError
from app.core.public_api import core_api

from . import document_types as dt
from ._document_day import document_day_async
from ._document_status_history import record_status_change
from ._document_workflow_crud import (
    _apply_line_tax_rates,
    _check_document_period_open,
    _get_doc_for_update,
    _hold_line_on_shelf,
    _reserve_lines_async,
    is_dated_as_planned,
)
from ._document_workflow_transitions import (
    CANCELLABLE_STATUSES,
    WmsSessionActiveError,
    _check_no_active_wms_sessions,
    _require_stock_rows_on_lines,
    cancel_document,
    complete_document,
    confirm_document,
)
from ._over_receipt import OverReceiptRefusedError
from ._stock_executor_helpers import lock_document_stock_async
from ._types import CorrectionDelta
from .document_correction_service import create_correction
from .document_line_resolver import build_document_line
from .document_profile_service import get_or_create_profile
from .document_validation_service import (
    validate_lines_data_async,
    validate_unit_prices_async,
)
from .document_value_service import recompute_document_values
from .inventory_period_service import period_label
from .models import CorrectionReasonCode, Document, DocumentLine, DocumentStatus
from .packing_service import list_packages_async
from .pre_post_checks import run_pre_post_checks_async
from .schemas import DocumentComplete

if TYPE_CHECKING:
    from .schemas import DocumentLineCreate

_ZERO = Decimal('0')


class DocumentChangeRefusedError(ServiceRejectionError):
    """A module's call on a document it created, refused; nothing changed.

    Raised as ``DocumentChangeRefusedError('<key>', why=..., on_line=...,
    **values)``. The message is for the module's screen, ``line_id`` names the
    line when there is one, and the module branches on ``reason``: ``not_found``,
    ``not_yours`` (a person or another module created the document), ``status``,
    ``approval`` (waiting for a decision), ``picking`` (a scanning session is
    open), ``packing``, ``picked``, ``unknown_line``, ``quantity``, ``short``
    (the extra could not be held) or ``invalid`` (a rule every document keeps: a
    product the organization does not have, a closed month, a pre-post check
    that refuses the change).
    """

    @property
    def reason(self) -> str:
        return str(self.kwargs.get('why', 'invalid'))

    @property
    def line_id(self) -> UUID | None:
        line_id = self.kwargs.get('on_line')
        return line_id if isinstance(line_id, UUID) else None


async def change_document_lines_async(
    db: AsyncSession,
    org_id: UUID,
    doc_id: UUID,
    module: str,
    user_id: UUID,
    *,
    quantities: Mapping[UUID, Decimal],
    remove: Iterable[UUID],
    add: Sequence[DocumentLineCreate],
) -> Document:
    """Change the lines of a confirmed document *module* created.

    *quantities* sets a line's quantity in its own unit, *remove* takes lines
    off, *add* appends them. Any other status, waiting for approval included, is
    refused. A change the confirmation's checks hold leaves the document waiting
    for the module that holds it.
    """
    removed_ids = set(remove)
    async with _savepoint(db):
        doc = await _owned_document_async(db, org_id, doc_id, module)
        if doc.status == DocumentStatus.PENDING_APPROVAL.value:
            raise DocumentChangeRefusedError(
                'document_change_awaiting_approval',
                why='approval',
                number=doc.number,
            )
        if doc.status != DocumentStatus.CONFIRMED.value:
            raise DocumentChangeRefusedError(
                'document_change_not_confirmed', why='status', number=doc.number
            )
        await _refuse_while_in_the_warehouse_async(db, org_id, doc, user_id)
        touched = _touched_lines(doc, [*quantities, *removed_ids])
        _refuse_picked(doc, touched)
        _refuse_non_positive(doc, quantities)
        await validate_lines_data_async(db, org_id, list(add), doc.type)
        await validate_unit_prices_async(db, org_id, list(add), doc.type)

        journal = await _apply_async(db, org_id, doc, quantities, removed_ids, add)
        if not journal:
            return doc

        recompute_document_values(doc)
        # What this leaves is what will post, so the confirmation's checks are
        # asked again: a raise past an approval threshold waits for sign-off.
        try:
            holder = await run_pre_post_checks_async(
                db, org_id, doc, 'confirm', confirmed_by=doc.confirmed_by
            )
        except InterceptorError as exc:
            raise DocumentChangeRefusedError(
                'document_change_refused_by_check',
                why='invalid',
                number=doc.number,
                detail=exc.message,
            ) from exc
        if holder is not None:
            doc.status = DocumentStatus.PENDING_APPROVAL.value
            doc.held_by = holder
            record_status_change(
                db,
                doc,
                DocumentStatus.PENDING_APPROVAL.value,
                old_status=DocumentStatus.CONFIRMED.value,
                changed_by=user_id,
            )
        await core_api.audit_log.log_action_async(
            db,
            organization_id=org_id,
            user_id=user_id,
            action=AuditAction.UPDATE,
            target_type=AuditTargetType.DOCUMENT,
            target_id=doc.id,
            snapshot={
                'number': doc.number,
                'type': doc.type,
                'module': module,
                'lines': journal,
            },
            reason='document_lines_changed',
        )
        await db.flush()
    await db.refresh(doc, attribute_names=['lines'])
    return doc


async def cancel_document_async(
    db: AsyncSession, org_id: UUID, doc_id: UUID, module: str, user_id: UUID
) -> Document:
    """Cancel a document *module* created that is not completed, releasing its hold."""
    async with _savepoint(db):
        doc = await _owned_document_async(db, org_id, doc_id, module)
        if doc.status not in CANCELLABLE_STATUSES:
            raise DocumentChangeRefusedError(
                'document_cancel_invalid_status', why='status'
            )
        await _refuse_while_in_the_warehouse_async(db, org_id, doc, user_id)
        _refuse_picked(doc, list(doc.lines))
        try:
            return await cancel_document(db, org_id, doc_id, user_id, module=module)
        except PeriodClosedError as exc:
            raise _period_closed_refusal(
                doc, await document_day_async(db, org_id, doc)
            ) from exc


async def complete_document_async(
    db: AsyncSession, org_id: UUID, doc_id: UUID, module: str, user_id: UUID
) -> Document:
    """Complete a confirmed document *module* created, as planned.

    Every line posts its confirmed quantity through the usual stock posting: a
    dispatch ships what it holds, a receipt books what it expects. Refused for a
    document not created by *module*, not confirmed, or with a scanning session or
    packages. Runs in a savepoint; the caller commits.
    """
    async with _savepoint(db):
        doc = await _owned_document_async(db, org_id, doc_id, module, completing=True)
        if doc.status != DocumentStatus.CONFIRMED.value:
            raise DocumentChangeRefusedError(
                'document_change_not_confirmed', why='status', number=doc.number
            )
        await _refuse_while_in_the_warehouse_async(db, org_id, doc, user_id)
        return await complete_document(
            db,
            org_id,
            doc_id,
            user_id,
            DocumentComplete(complete_as_planned=True),
        )


async def correct_receipt_async(
    db: AsyncSession,
    org_id: UUID,
    doc_id: UUID,
    module: str,
    user_id: UUID,
    *,
    deltas: Mapping[UUID, Decimal],
) -> Document:
    """Correct a completed receipt *module* created, and post the correction.

    The correction is *module*'s document too, so it may cancel one an approval
    holds. The receipt's own month may be closed: a correction is dated today.
    """
    async with _savepoint(db):
        # Read afresh but not under its row lock: a person's correction takes the
        # advisory lock first and needs the row after it.
        receipt = await db.scalar(
            select(Document)
            .options(selectinload(Document.lines))
            .where(Document.id == doc_id, Document.organization_id == org_id)
            .execution_options(populate_existing=True)
        )
        if receipt is None:
            raise DocumentChangeRefusedError('document_not_found', why='not_found')
        _refuse_unless_created_by(receipt, module)
        if not dt.is_receipt(receipt.type):
            raise DocumentChangeRefusedError('document_correction_type_not_correctable')
        if receipt.status != DocumentStatus.COMPLETED.value:
            raise DocumentChangeRefusedError(
                'document_correction_requires_completed', why='status'
            )
        lines = _touched_lines(receipt, deltas)
        try:
            correction = await create_correction(
                db,
                receipt.id,
                [
                    CorrectionDelta(
                        original_line_number=line.line_number,
                        quantity_delta=deltas[line.id],
                    )
                    for line in lines
                    if deltas[line.id]
                ],
                org_id,
                user_id,
                reason_code=CorrectionReasonCode.DATA_ENTRY_ERROR.value,
                created_by_module=module,
            )
            correction = await confirm_document(
                db, org_id, correction.id, user_id, complete_on_approval=True
            )
            if correction.status == DocumentStatus.CONFIRMED.value:
                correction = await complete_document(
                    db,
                    org_id,
                    correction.id,
                    user_id,
                    DocumentComplete(complete_as_planned=True),
                )
        except PeriodClosedError as exc:
            today = await core_api.organizations.today_async(db, org_id)
            raise DocumentChangeRefusedError(
                'period_closed_for_correction',
                period=period_label(today.year, today.month),
            ) from exc
        except (
            InterceptorError,
            OverReceiptRefusedError,
            StockUnavailableError,
        ) as exc:
            raise DocumentChangeRefusedError(
                'document_change_refused_by_check',
                number=receipt.number,
                detail=str(exc),
            ) from exc
        await db.flush()
    await db.refresh(correction, attribute_names=['lines'])
    return correction


@asynccontextmanager
async def _savepoint(db: AsyncSession) -> AsyncIterator[None]:
    """Run the call in a savepoint; every refusal inside becomes the module's.

    So the module catches one exception and finds the document as it was.
    """
    try:
        async with db.begin_nested():
            yield
    except DocumentChangeRefusedError:
        raise
    except ServiceRejectionError as exc:
        raise DocumentChangeRefusedError(
            exc.key, plural=exc.plural, **{**exc.kwargs, 'why': 'invalid'}
        ) from exc


async def _owned_document_async(
    db: AsyncSession,
    org_id: UUID,
    doc_id: UUID,
    module: str,
    *,
    completing: bool = False,
) -> Document:
    """The document under its row lock, refused unless *module* created it.

    Completing replaces a planned date, so the month of that one may be closed.
    """
    try:
        doc = await _get_doc_for_update(db, org_id, doc_id)
    except ServiceRejectionError as exc:
        raise DocumentChangeRefusedError(exc.key, why='not_found') from exc
    _refuse_unless_created_by(doc, module)
    if completing and is_dated_as_planned(doc):
        return doc
    on = await document_day_async(db, org_id, doc)
    try:
        await _check_document_period_open(db, org_id, doc, on=on)
    except PeriodClosedError as exc:
        raise _period_closed_refusal(doc, on) from exc
    return doc


def _refuse_unless_created_by(doc: Document, module: str) -> None:
    if doc.created_by_module != module:
        raise DocumentChangeRefusedError(
            'document_change_not_created_by_module',
            why='not_yours',
            number=doc.number,
            module=module,
        )


def _period_closed_refusal(doc: Document, on: date) -> DocumentChangeRefusedError:
    return DocumentChangeRefusedError(
        'period_closed_for_correction'
        if doc.type == dt.CORRECTION
        else 'period_closed_for_stock_change',
        why='invalid',
        number=doc.number,
        period=period_label(on.year, on.month),
    )


async def _refuse_while_in_the_warehouse_async(
    db: AsyncSession, org_id: UUID, doc: Document, user_id: UUID
) -> None:
    """Refuse a document being scanned or packed: the warehouse has it in hand."""
    try:
        await _check_no_active_wms_sessions(db, org_id, doc.id, user_id)
    except WmsSessionActiveError as exc:
        raise DocumentChangeRefusedError(
            'document_change_in_session', why='picking', number=doc.number
        ) from exc
    if await list_packages_async(db, org_id, doc.id):
        raise DocumentChangeRefusedError(
            'document_change_packed', why='packing', number=doc.number
        )


def _touched_lines(doc: Document, line_ids: Iterable[UUID]) -> list[DocumentLine]:
    by_id = {line.id: line for line in doc.lines}
    wanted = set(line_ids)
    unknown = wanted - by_id.keys()
    if unknown:
        raise DocumentChangeRefusedError(
            'document_change_unknown_line',
            why='unknown_line',
            on_line=next(iter(unknown)),
            number=doc.number,
        )
    return sorted((by_id[i] for i in wanted), key=lambda line: line.line_number)


def _refuse_picked(doc: Document, lines: Sequence[DocumentLine]) -> None:
    for line in sorted(lines, key=lambda line: line.line_number):
        if (line.done_quantity or _ZERO) > 0:
            raise DocumentChangeRefusedError(
                'document_change_line_picked',
                why='picked',
                on_line=line.id,
                number=doc.number,
                line=line.line_number,
                name=line.name or '',
            )


def _refuse_non_positive(doc: Document, quantities: Mapping[UUID, Decimal]) -> None:
    by_id = {line.id: line for line in doc.lines}
    wrong = sorted(by_id[i].line_number for i, q in quantities.items() if q <= 0)
    if wrong:
        raise DocumentChangeRefusedError(
            'document_lines_quantity_not_positive',
            why='quantity',
            on_line=next(i for i, q in quantities.items() if q <= 0),
            lines=', '.join(str(n) for n in wrong),
        )


async def _apply_async(
    db: AsyncSession,
    org_id: UUID,
    doc: Document,
    quantities: Mapping[UUID, Decimal],
    removed_ids: set[UUID],
    add: Sequence[DocumentLineCreate],
) -> list[dict[str, str | None]]:
    """Write the change and move the holds with it; the journal's lines."""
    holds = dt.needs_quant_reservation(doc.type) and not doc.stock_already_applied
    by_id = {line.id: line for line in doc.lines}
    pins = {by_id[i].item_id: by_id[i].source_location_id for i in removed_ids}
    added = await _append_lines_async(db, org_id, doc, add)
    for line in added:
        # A line put back for the record it was taken off keeps that shelf.
        line.source_location_id = pins.get(line.item_id)
    _require_stock_rows_on_lines(doc)
    if holds:
        # Every product the document names, the added lines' too, before the
        # first hold moves: the order every confirmation and release keeps.
        await lock_document_stock_async(db, doc)

    journal: list[dict[str, str | None]] = []
    for line_id in sorted(removed_ids, key=lambda i: by_id[i].line_number):
        line = by_id[line_id]
        if holds:
            await core_api.stock.release_for_document_line_async(
                db, org_id, doc.id, line.id
            )
        journal.append({'name': line.name, 'quantity': '0'})
        doc.lines.remove(line)

    raised: list[tuple[DocumentLine, Decimal]] = []
    for line_id, quantity in quantities.items():
        if line_id in removed_ids:
            continue
        line = by_id[line_id]
        before = line.expected_quantity
        if quantity == before:
            continue
        line.quantity = line.expected_quantity = quantity
        journal.append({'name': line.name, 'quantity': str(quantity)})
        if not holds:
            continue
        if quantity < before:
            await core_api.stock.release_for_document_line_async(
                db,
                org_id,
                doc.id,
                line.id,
                keep=await _in_stock_unit_async(db, doc, line, quantity),
            )
        else:
            raised.append((line, quantity - before))

    for line, extra in raised:
        await _hold_more_async(db, doc, line, extra)
    for line in added:
        journal.append({'name': line.name, 'quantity': str(line.expected_quantity)})
        if holds:
            await _held_or_refused_async(
                db, doc, line, _reserve_lines_async(db, doc, [line])
            )

    for number, line in enumerate(
        sorted(doc.lines, key=lambda line: line.line_number), 1
    ):
        line.line_number = number
    return journal


async def _append_lines_async(
    db: AsyncSession,
    org_id: UUID,
    doc: Document,
    add: Sequence[DocumentLineCreate],
) -> list[DocumentLine]:
    if not add:
        return []
    start = max((line.line_number for line in doc.lines), default=0)
    added = [
        await build_document_line(
            line_data,
            start + offset,
            document_id=doc.id,
            currency=doc.currency,
            db=db,
            org_id=org_id,
            document_type=doc.type,
        )
        for offset, line_data in enumerate(add, 1)
    ]
    doc.lines.extend(added)
    await _apply_line_tax_rates(
        db, org_id, await get_or_create_profile(db, org_id), added
    )
    # The holds name the lines they are for, so the lines exist first.
    await db.flush()
    return added


async def _in_stock_unit_async(
    db: AsyncSession, doc: Document, line: DocumentLine, quantity: Decimal
) -> Decimal:
    template_id = await _template_of_async(db, doc, line)
    if template_id is None:
        return quantity
    return await core_api.uoms.to_stock_uom_async(
        db, doc.organization_id, template_id, quantity, line.uom_id
    )


async def _template_of_async(
    db: AsyncSession, doc: Document, line: DocumentLine
) -> UUID | None:
    if line.product_template_id is not None:
        return line.product_template_id
    if line.item_id is None:
        return None
    item = await core_api.items.get_async(db, doc.organization_id, line.item_id)
    return item.template_id if item is not None else None


async def _hold_more_async(
    db: AsyncSession, doc: Document, line: DocumentLine, extra: Decimal
) -> None:
    """Hold *extra* (the line's unit) more for a raised line, where the line takes from."""
    template_id = await _template_of_async(db, doc, line)
    if template_id is None:
        return
    item = (
        await core_api.items.get_async(db, doc.organization_id, line.item_id)
        if line.item_id
        else None
    )
    await _held_or_refused_async(
        db,
        doc,
        line,
        _hold_line_on_shelf(
            db,
            doc,
            line,
            item,
            template_id=template_id,
            needed=await _in_stock_unit_async(db, doc, line, extra),
            receipt_hold_left={},
        ),
    )


async def _held_or_refused_async(
    db: AsyncSession, doc: Document, line: DocumentLine, holding: Any
) -> None:
    """Await *holding*; a stock refusal becomes the module's, naming the record."""
    try:
        await holding
    except DocumentChangeRefusedError:
        raise
    except ServiceRejectionError as exc:
        item = (
            await core_api.items.get_async(db, doc.organization_id, line.item_id)
            if line.item_id
            else None
        )
        raise DocumentChangeRefusedError(
            'document_change_cannot_hold',
            why='short',
            on_line=line.id,
            number=doc.number,
            name=(item.name if item is not None else None) or line.name or '',
            detail=str(exc),
        ) from exc
