"""Closing a WMS session, one rule for both directions.

The frontend shows "completed" once the last line resolves and never calls the
complete endpoint, so resolving must close the session: an ``active`` one blocks
the document from being completed or cancelled.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any, Literal
from uuid import UUID

from sqlalchemy import delete, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction, AuditTargetType
from app.core.exceptions import ServiceRejectionError
from app.core.public_api import core_api

from ._lot_parts import forget_parts
from ._stock_executor_helpers import line_source_shelf
from ._wms_direction import PICKING
from ._wms_line_utils import (
    _line_template_id,
    document_lines_by_id_async,
    session_document_ids_async,
)
from .document_line_split import insert_sibling_lines_async
from .document_value_service import compute_line_values
from .models import (
    Document,
    DocumentLine,
    DocumentStatus,
    WmsPickLine,
    WmsPickLineLot,
    WmsPickSession,
)
from .packing_service import assert_pick_not_packed_async

RESOLVED_STATUSES = ('picked', 'short', 'skipped')

#: Session ``meta_data`` keys of a transfer confirming its destination by scan:
#: the target shelf, and the mark that its label was read.
DESTINATION_KEY = 'destination_shelf_id'
DESTINATION_SCANNED_KEY = 'destination_scanned'

#: Session ``meta_data`` key: per document line, what it held back before the
#: session counted anything.
STATED_HELD_KEY = 'stated_held'


def stated_held(lines: Iterable[DocumentLine]) -> dict[str, dict[str, str | None]]:
    """What each line says is held back, as a new session finds it."""
    return {
        str(line.id): {
            'quantity': str(line.held_quantity),
            'code': line.discrepancy_code,
            'reason': line.discrepancy_reason,
        }
        for line in lines
        if line.held_quantity
    }


def clear_line_answer(session: WmsPickSession, doc_line: DocumentLine) -> None:
    """Take the session's count and reason off a document line.

    The held quantity stated before the session comes back with its reason.
    """
    stated = (session.meta_data or {}).get(STATED_HELD_KEY, {}).get(str(doc_line.id))
    doc_line.done_quantity = Decimal('0')
    doc_line.unscanned_quantity = Decimal('0')
    doc_line.held_quantity = Decimal(stated['quantity']) if stated else Decimal('0')
    doc_line.discrepancy_code = stated['code'] if stated else None
    doc_line.discrepancy_reason = stated['reason'] if stated else None
    forget_parts(doc_line)


def destination_to_scan(session: WmsPickSession) -> UUID | None:
    """The destination shelf of a transfer whose label was not read yet."""
    meta = session.meta_data or {}
    raw = meta.get(DESTINATION_KEY)
    if not raw or meta.get(DESTINATION_SCANNED_KEY):
        return None
    return UUID(raw)


def destination_awaited(
    session: WmsPickSession, lines: Sequence[WmsPickLine]
) -> UUID | None:
    """The shelf whose label still has to be scanned before the session ends.

    Only once lines are answered and something was taken.
    """
    destination = destination_to_scan(session)
    if destination is None:
        return None
    if any(ln.status not in RESOLVED_STATUSES for ln in lines):
        return None
    if not any(ln.picked_quantity > 0 for ln in lines):
        return None
    return destination


async def lot_covers_async(
    db: AsyncSession,
    doc: Document,
    doc_line: DocumentLine,
    template_id: UUID,
    lot_id: UUID,
    quantity: Decimal,
) -> bool:
    """Whether *lot_id* alone can give *quantity* (line's unit) at the line's shelf.

    The document's own holds are available to it, others' are not, nor what its
    other lines already take from the batch.
    """
    stock_quantity = await core_api.uoms.to_stock_uom_async(
        db, doc.organization_id, template_id, quantity, doc_line.uom_id
    )
    stock_quantity += await _taken_by_other_lines_async(
        db, doc, doc_line, template_id, lot_id
    )
    shelf = line_source_shelf(
        doc_line,
        doc,
        None
        if doc_line.source_location_id is not None or doc.source_location_id is not None
        else doc_line.item,
    )
    draw = await core_api.stock.plan_draw_async(
        db,
        doc.organization_id,
        template_id,
        shelf,
        stock_quantity,
        lot_id=lot_id,
        any_owner=True,
        except_document_id=doc.id,
    )
    return sum((taken.consumed for taken in draw), Decimal('0')) >= stock_quantity


async def lot_tallies_async(
    db: AsyncSession, pick_line_id: UUID
) -> list[WmsPickLineLot]:
    """What the pick line took from each batch, in the order it was first scanned."""
    return list(
        (
            await db.scalars(
                select(WmsPickLineLot)
                .where(WmsPickLineLot.pick_line_id == pick_line_id)
                .order_by(WmsPickLineLot.position)
            )
        ).all()
    )


async def tally_lot_async(
    db: AsyncSession, line: WmsPickLine, lot_id: UUID, lot_name: str, quantity: Decimal
) -> None:
    """Add *quantity* to what the line took from *lot_id*."""
    tallies = await lot_tallies_async(db, line.id)
    for tally in tallies:
        if tally.lot_id == lot_id:
            tally.quantity += quantity
            return
    db.add(
        WmsPickLineLot(
            pick_line_id=line.id,
            lot_id=lot_id,
            lot_name=lot_name,
            quantity=quantity,
            position=len(tallies),
        )
    )


async def forget_lot_tallies_async(
    db: AsyncSession, pick_line_ids: Sequence[UUID]
) -> None:
    """Drop what the lines took from each batch, with the quantity they undo."""
    if pick_line_ids:
        await db.execute(
            delete(WmsPickLineLot).where(WmsPickLineLot.pick_line_id.in_(pick_line_ids))
        )


async def _taken_by_other_lines_async(
    db: AsyncSession,
    doc: Document,
    doc_line: DocumentLine,
    template_id: UUID,
    lot_id: UUID,
) -> Decimal:
    """What the open sessions' other lines of the document take from *lot_id*.

    A pending line takes what it expects (less other batches), a resolved one
    what it picked, so two lines cannot both be given stock that serves one.
    """
    await db.flush()
    rows = (
        await db.execute(
            select(WmsPickLine, DocumentLine.uom_id)
            .join(WmsPickSession, WmsPickSession.id == WmsPickLine.session_id)
            .join(DocumentLine, DocumentLine.id == WmsPickLine.document_line_id)
            .where(
                DocumentLine.document_id == doc.id,
                WmsPickSession.status.in_(('active', 'paused')),
                WmsPickLine.document_line_id != doc_line.id,
            )
        )
    ).all()
    taken = Decimal('0')
    for pick_line, uom_id in rows:
        tallies = await lot_tallies_async(db, pick_line.id)
        here = sum((t.quantity for t in tallies if t.lot_id == lot_id), Decimal('0'))
        elsewhere = sum(
            (t.quantity for t in tallies if t.lot_id != lot_id), Decimal('0')
        )
        quantity = here
        if pick_line.lot_id == lot_id:
            quantity = (
                pick_line.expected_quantity
                if pick_line.status == 'pending'
                else pick_line.picked_quantity
            ) - elsewhere
        if quantity <= 0:
            continue
        taken += await core_api.uoms.to_stock_uom_async(
            db, doc.organization_id, template_id, quantity, uom_id
        )
    return taken


async def _lots_picked_async(
    db: AsyncSession, line: WmsPickLine
) -> list[tuple[UUID, str, Decimal]]:
    """The batches the line took from, and how much from each.

    Scan tallies are made to add up to the line's final total (counts may differ):
    a surplus goes to the line's batch, a deficit comes off the last scanned. A
    line that never named a batch has none; the strategy serves it.
    """
    parts = [
        (t.lot_id, t.lot_name, t.quantity) for t in await lot_tallies_async(db, line.id)
    ]
    surplus = line.picked_quantity - sum((q for _, _, q in parts), Decimal('0'))
    if surplus > 0 and line.lot_id is not None and line.lot_name:
        for index, (lot_id, name, quantity) in enumerate(parts):
            if lot_id == line.lot_id:
                parts[index] = (lot_id, name, quantity + surplus)
                break
        else:
            parts.append((line.lot_id, line.lot_name, surplus))
    while surplus < 0 and parts:
        lot_id, name, quantity = parts[-1]
        cut = min(quantity, -surplus)
        parts[-1] = (lot_id, name, quantity - cut)
        surplus += cut
        if parts[-1][2] <= 0:
            parts.pop()
    return [part for part in parts if part[2] > 0]


async def _split_document_line_async(
    db: AsyncSession,
    doc: Document,
    doc_line: DocumentLine,
    parts: list[tuple[UUID, str, Decimal]],
) -> None:
    """Write the document line once per batch it was picked from.

    The line keeps the first batch and what is still to pick; each other batch
    becomes a sibling line picked in full, keeping line numbers in order.
    """
    first_quantity = parts[0][2]
    others = parts[1:]
    taken_elsewhere = sum((q for _, _, q in others), Decimal('0'))
    doc_line.batch_number = parts[0][1]
    doc_line.done_quantity = first_quantity
    doc_line.quantity -= taken_elsewhere
    doc_line.expected_quantity -= taken_elsewhere
    compute_line_values(doc_line)

    await insert_sibling_lines_async(
        db,
        doc,
        doc_line,
        [
            {
                'quantity': quantity,
                'expected_quantity': quantity,
                'done_quantity': quantity,
                'batch_number': name,
            }
            for _, name, quantity in others
        ],
    )


async def pin_picked_lots_async(db: AsyncSession, lines: Sequence[WmsPickLine]) -> None:
    """Make the document name the batches the picker took.

    Completion draws by the line's batch, else by the product's strategy over all
    active batches, whatever was picked. So a pick line's batch goes to the
    document line, split into one line per batch when there are several.

    A line the document pinned to a batch (or serial) keeps it. A batch short of
    what was picked (quarantined or drawn elsewhere since) refuses the closing
    rather than letting another batch be booked.
    """
    for line in lines:
        if line.status not in ('picked', 'short') or line.picked_quantity <= 0:
            continue
        parts = await _lots_picked_async(db, line)
        if not parts:
            continue
        doc_line = await db.get(DocumentLine, line.document_line_id)
        # The line's own document: a session may hold several dispatches.
        doc = await db.get(Document, doc_line.document_id) if doc_line else None
        # A scanned line names only its record; take that product.
        template_id = _line_template_id(doc_line) if doc_line else None
        if (
            doc is None
            or doc_line is None
            or template_id is None
            or doc_line.batch_number
            or doc_line.serial_number
        ):
            continue
        for lot_id, lot_name, quantity in parts:
            if not await lot_covers_async(
                db, doc, doc_line, template_id, lot_id, quantity
            ):
                raise ServiceRejectionError(
                    'picking_lot_no_longer_available',
                    lot=lot_name,
                    quantity=format(quantity.normalize(), 'f'),
                )
        if len(parts) == 1:
            doc_line.batch_number = parts[0][1]
        else:
            await _split_document_line_async(db, doc, doc_line, parts)


async def journal_session_async(
    db: AsyncSession,
    session: WmsPickSession,
    user_id: UUID | None,
    docs: list[Document] | None = None,
    extra: dict[str, Any] | None = None,
    per_document: dict[UUID, dict[str, Any]] | None = None,
) -> None:
    """One journal entry per document of the session, saying what it now is.

    Written on close, cancel, and opening over several dispatches (the only
    record they were picked together); single scans are not journaled.

    *docs* is the session's documents if at hand, else they are read. *extra* is
    added to every entry (a handover names both people), *per_document* to one
    document's only (a discard names the scans it lost).
    """
    if docs is not None:
        document_ids = [doc.id for doc in docs]
        numbers = {doc.id: doc.number for doc in docs}
    else:
        document_ids = await session_document_ids_async(db, session)
        rows = await db.execute(
            select(Document.id, Document.number).where(Document.id.in_(document_ids))
        )
        numbers = dict(rows.tuples().all())
    together = [numbers[doc_id] for doc_id in document_ids if doc_id in numbers]
    for doc_id in document_ids:
        if doc_id not in numbers:
            continue
        snapshot: dict[str, Any] = {
            'number': numbers[doc_id],
            'wms_session_id': str(session.id),
            'wms_session_status': session.status,
        }
        if len(together) > 1:
            snapshot['picked_together'] = together
        if extra:
            snapshot.update(extra)
        if per_document and doc_id in per_document:
            snapshot.update(per_document[doc_id])
        await core_api.audit_log.log_action_async(
            db,
            organization_id=session.organization_id,
            user_id=user_id,
            action=AuditAction.UPDATE,
            target_type=AuditTargetType.DOCUMENT,
            target_id=doc_id,
            snapshot=snapshot,
        )


async def document_lines_resolved_async(
    db: AsyncSession, session_id: UUID, document_id: UUID
) -> bool:
    """Whether every line the session holds for *document_id* is resolved.

    A resolved dispatch may be completed while the session goes on for others. A
    document with no lines in the session is not resolved.
    """
    statuses = (
        await db.scalars(
            select(WmsPickLine.status)
            .join(DocumentLine, DocumentLine.id == WmsPickLine.document_line_id)
            .where(
                WmsPickLine.session_id == session_id,
                DocumentLine.document_id == document_id,
            )
        )
    ).all()
    return bool(statuses) and all(st in RESOLVED_STATUSES for st in statuses)


async def close_session_if_complete_async(
    db: AsyncSession,
    session: WmsPickSession,
    *,
    short_status: Literal['short_pick', 'short_receive'],
) -> None:
    """Mark the session terminal once every line is resolved."""
    lines = (
        await db.scalars(
            select(WmsPickLine)
            .where(WmsPickLine.session_id == session.id)
            .with_for_update()
        )
    ).all()
    if not lines or not all(ln.status in RESOLVED_STATUSES for ln in lines):
        return
    # A transfer confirming its destination ends with that scan.
    if destination_awaited(session, lines) is not None:
        return
    has_short = any(ln.status == 'short' for ln in lines)
    if short_status == PICKING.short_status:
        # While still open: lines' claims on a batch are read from the session.
        await pin_picked_lots_async(db, lines)
    session.status = short_status if has_short else 'completed'
    session.completed_at = datetime.now(UTC)
    await db.flush()
    await journal_session_async(db, session, session.assigned_to)


async def lock_session_documents_async(db: AsyncSession, session_id: UUID) -> None:
    """Lock the rows of the documents a session holds lines of, until commit.

    In one order, after the session and before its lines, so a completion or
    cancel in flight finishes first. A closed document keeps its lines.
    """
    await db.execute(
        select(Document.id)
        .where(
            Document.id.in_(
                select(DocumentLine.document_id)
                .join(WmsPickLine, WmsPickLine.document_line_id == DocumentLine.id)
                .where(WmsPickLine.session_id == session_id)
            )
        )
        .order_by(Document.id)
        .with_for_update()
    )


async def rollback_session_lines_async(
    db: AsyncSession, session: WmsPickSession
) -> dict[UUID, list[str]]:
    """Undo everything a session wrote, so cancelling leaves no orphan quantity.

    Part-scanned ``pending`` lines and skipped ones count too, not only resolved
    ones; untouched lines may carry an earlier session's quantity. What
    the document held before stays (see :func:`clear_line_answer`). Documents
    completed or cancelled since release keep their lines; which are still open
    is read under row locks (:func:`lock_session_documents_async`).

    A package's goods cannot be taken back: every line is checked before any is
    reset, so a refusal leaves the session as it was.

    Returns the dropped ``"<product>: <quantity>"`` per document, for the journal.
    """
    await lock_session_documents_async(db, session.id)
    touched = (
        await db.scalars(
            select(WmsPickLine)
            .join(DocumentLine, DocumentLine.id == WmsPickLine.document_line_id)
            .join(Document, Document.id == DocumentLine.document_id)
            .where(
                WmsPickLine.session_id == session.id,
                Document.status == DocumentStatus.CONFIRMED.value,
                or_(
                    WmsPickLine.status != 'pending',
                    WmsPickLine.picked_quantity > 0,
                ),
            )
            .with_for_update(of=WmsPickLine)
        )
    ).all()

    # Read once, for the guard and the reset below.
    doc_lines = await document_lines_by_id_async(
        db, [line.document_line_id for line in touched]
    )
    pairs: list[tuple[WmsPickLine, DocumentLine | None]] = [
        (line, doc_lines.get(line.document_line_id)) for line in touched
    ]

    for _, doc_line in pairs:
        await assert_pick_not_packed_async(
            db, doc_line, refusal='wms_cancel_session_is_packed'
        )

    dropped: dict[UUID, list[str]] = {}
    for line, doc_line in pairs:
        if doc_line:
            if line.picked_quantity > 0:
                dropped.setdefault(doc_line.document_id, []).append(
                    f'{doc_line.name}: {line.picked_quantity.normalize():f}'
                )
            clear_line_answer(session, doc_line)

        line.status = 'pending'
        line.picked_quantity = Decimal('0')
        line.unscanned_quantity = Decimal('0')
    await forget_lot_tallies_async(db, [line.id for line in touched])
    return dropped
