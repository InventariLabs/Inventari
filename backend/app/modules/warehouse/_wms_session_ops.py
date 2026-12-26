"""One session machine for both WMS directions.

``_picking_session_ops`` and ``_receiving_session_ops`` bind it to their
direction's vocabulary (``_wms_direction``). Both write the same table, so the
stored line status is 'picked' in both; only the wire word differs
(``done_word``).
"""

from __future__ import annotations

import uuid
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any, cast
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.db_utils import acquire_advisory_lock
from app.core.exceptions import ServiceRejectionError
from app.core.public_api import core_api

from . import document_types as dt
from ._over_receipt import SURPLUS_CODE, is_surplus
from ._po_receipt_guard import assert_line_over_receipt_allowed_async
from ._status_words import status_word
from ._types import PickLineFields
from ._wms_direction import PICKING, RECEIVING, WmsDirection
from ._wms_line_utils import (
    _get_active_session_async,
    _resolve_lot_name,
    _resolve_product_name,
    _resolve_uom_symbol,
    mark_worked_on,
    session_holds_document,
)
from ._wms_session_close import (
    DESTINATION_KEY,
    RESOLVED_STATUSES,
    STATED_HELD_KEY,
    clear_line_answer,
    close_session_if_complete_async,
    destination_awaited,
    forget_lot_tallies_async,
    journal_session_async,
    lock_session_documents_async,
    pin_picked_lots_async,
    rollback_session_lines_async,
    stated_held,
)
from ._wms_session_release import session_released_async
from ._wms_shelf import CONFIRM_KEY
from .document_profile_service import get_profile
from .models import (
    QUARANTINE_CODES,
    Document,
    DocumentLine,
    DocumentStatus,
    WmsPickLine,
    WmsPickSession,
    WmsPickSessionDocument,
    WorkItemOverlay,
)
from .packing_service import (
    assert_packed_within_quantity_async,
    assert_pick_not_packed_async,
)
from .pre_post_checks import lift_a_stood_down_hold_async

#: A direction's gate for the document types a session may start on.
SupportsDocType = Callable[[str], bool]
#: The extra fields a direction fills on each session line as it is built.
LineFields = Callable[[AsyncSession, DocumentLine, Document], Awaitable[PickLineFields]]
#: A direction's re-ordering of the lines it just built, when it has one.
SortLines = Callable[[AsyncSession, UUID], Awaitable[None]]


class SessionHeldByOtherUserError(ServiceRejectionError):
    """A document's active session belongs to someone else.

    Carries the session id (for take-over and release) and the holder's name, so
    the reader knows whose scans a release discards. Routers map it to 409
    ``SESSION_HELD_BY_OTHER_USER`` with both in the detail.
    """

    def __init__(
        self,
        session_id: UUID,
        owner: str,
        key: str = 'wms_session_held_by_other_user',
        *,
        document_id: UUID | None = None,
        mine: bool = False,
        **params: Any,
    ) -> None:
        self.session_id = session_id
        self.owner = owner
        # A document of the session, for callers asking over several: the doors
        # address the session by one of its documents.
        self.document_id = document_id
        # The holder is the caller: same refusal, worded as theirs.
        self.mine = mine
        super().__init__(key, owner=owner, **params)


async def _line_document_async(
    db: AsyncSession, session_id: UUID, line_id: UUID
) -> Document | None:
    """The line's own document, its row locked for the transaction.

    A door rewriting the line decides on that status, so it waits for a
    completion or cancel in flight. Lock after the session and before the line,
    the order a scan uses.
    """
    return cast(
        Document | None,
        await db.scalar(
            select(Document)
            .join(DocumentLine, DocumentLine.document_id == Document.id)
            .join(WmsPickLine, WmsPickLine.document_line_id == DocumentLine.id)
            .where(WmsPickLine.id == line_id, WmsPickLine.session_id == session_id)
            .with_for_update(of=Document)
            .execution_options(populate_existing=True)
        ),
    )


async def _refuse_unless_line_document_open_async(
    db: AsyncSession, session_id: UUID, line_id: UUID
) -> None:
    """Refuse to rewrite a line whose document has been closed.

    A session over several dispatches releases each as its lines resolve, and a
    released one may be completed or cancelled while the session goes on.
    """
    doc = await _line_document_async(db, session_id, line_id)
    if doc is not None and doc.status != DocumentStatus.CONFIRMED.value:
        raise ServiceRejectionError(
            'wms_line_document_closed',
            number=doc.number,
            status=status_word(doc.status),
        )


async def _reopen_for_skipped_line_async(
    db: AsyncSession,
    direction: WmsDirection,
    session_id: UUID,
    org_id: UUID,
    line_id: UUID,
) -> WmsPickSession | None:
    """Reopen a finished session to answer a skipped line from its summary.

    A skip recorded nothing, so nothing is lost by offering it back or a short
    pick of nothing. Only the confirmed document's latest session from the
    current confirmation reopens, and only for its skipped line; anything else is
    left to the active-session guard. Returns the reopened session, or ``None``.
    """
    session = await db.scalar(
        select(WmsPickSession)
        .where(
            WmsPickSession.id == session_id,
            WmsPickSession.organization_id == org_id,
            WmsPickSession.status.in_(('completed', direction.short_status)),
        )
        .with_for_update()
    )
    if session is None:
        return None
    line = await db.scalar(
        select(WmsPickLine).where(
            WmsPickLine.id == line_id,
            WmsPickLine.session_id == session_id,
            WmsPickLine.status == 'skipped',
        )
    )
    doc = (
        await _line_document_async(db, session_id, line_id)
        if line is not None
        else None
    )
    if doc is None or doc.status != DocumentStatus.CONFIRMED.value:
        return None
    latest = await _finished_session_of_async(db, direction, org_id, doc)
    if latest is None or latest.id != session.id:
        return None
    session.status = 'active'
    session.completed_at = None
    return session


def _refuse_a_shortfall_nobody_chose(
    direction: WmsDirection,
    line: WmsPickLine,
    quantity: Decimal,
    discrepancy_code: str | None,
) -> None:
    """A short pick must name its outcome.

    ``SHORTAGE`` owes the rest on a backorder; any other code closes the gap.
    Receiving defaults to shortage (the goods never came); picking has no
    default.
    """
    if (
        direction.kind == PICKING.kind
        and quantity < line.expected_quantity
        and not discrepancy_code
    ):
        raise ServiceRejectionError('wms_short_pick_needs_outcome')


def _mark_unscanned(
    direction: WmsDirection, line: WmsPickLine, quantity: Decimal
) -> None:
    """Note how much of *quantity* nobody scanned, before it replaces the count.

    Picks only: a receipt is counted by hand as a matter of course.
    """
    if direction.kind == PICKING.kind:
        scanned = line.picked_quantity - line.unscanned_quantity
        line.unscanned_quantity = max(quantity - scanned, Decimal('0'))


def _held_answer(
    direction: WmsDirection,
    doc_line: DocumentLine | None,
    quantity: Decimal,
    held_quantity: Decimal | None,
    discrepancy_code: str | None,
    discrepancy_reason: str | None,
) -> tuple[Decimal, str | None, str | None]:
    """How much of a count is held back, and under which reason.

    Saying nothing about held goods keeps what the line holds, up to the count,
    with its reason; saying something is checked by a completion's rules.
    """
    if held_quantity is None:
        if direction.kind != RECEIVING.kind or doc_line is None:
            return Decimal('0'), discrepancy_code, discrepancy_reason
        held_quantity = min(doc_line.held_quantity or Decimal('0'), quantity)
        if held_quantity and discrepancy_code not in QUARANTINE_CODES:
            discrepancy_code = doc_line.discrepancy_code
            discrepancy_reason = doc_line.discrepancy_reason
    if held_quantity < 0:
        raise ServiceRejectionError(
            'document_held_quantity_negative', quantity=held_quantity
        )
    if held_quantity > quantity:
        raise ServiceRejectionError(
            'document_held_quantity_above_received',
            quantity=held_quantity,
            received=quantity,
        )
    if held_quantity:
        if direction.kind != RECEIVING.kind:
            raise ServiceRejectionError('document_held_quantity_needs_receipt')
        if discrepancy_code not in QUARANTINE_CODES:
            raise ServiceRejectionError('document_held_quantity_needs_code')
    return held_quantity, discrepancy_code, discrepancy_reason


async def confirm_short_async(
    db: AsyncSession,
    direction: WmsDirection,
    session_id: UUID,
    org_id: UUID,
    line_id: UUID,
    quantity: Decimal,
    discrepancy_code: str | None = None,
    discrepancy_reason: str | None = None,
    may_exceed_over_receipt: bool | None = None,
    *,
    replace_scans: bool = False,
    held_quantity: Decimal | None = None,
) -> WmsPickLine:
    """Confirm a line with the quantity actually handled.

    *quantity* is the line's total after the count, not what the last scan added.

    *may_exceed_over_receipt* is receiving's policy switch, as in
    ``_wms_scan_ops.execute_scan_async``: ``None`` refuses a quantity over the
    expected figure, a boolean allows the tolerance and says whether the caller
    may go past it.

    *replace_scans* lets a count below the scanned total supersede the scans;
    without it such a count is refused.

    *held_quantity* is receiving's part of the total that is damaged or on
    quality hold. It goes on the document line, and the stock executor keeps it
    off the shelf and out of the order's received figure.
    """
    await _reopen_for_skipped_line_async(db, direction, session_id, org_id, line_id)
    session = await _get_active_session_async(db, session_id, org_id)
    await _refuse_unless_line_document_open_async(db, session_id, line_id)

    line = await db.scalar(
        select(WmsPickLine)
        .where(
            WmsPickLine.id == line_id,
            WmsPickLine.session_id == session_id,
        )
        .with_for_update()
        # A scan committed while waiting for the lock would leave an identity-map
        # copy stale, and the guard below compares against the scanned total.
        .execution_options(populate_existing=True)
    )
    if not line:
        raise ServiceRejectionError('wms_line_not_found')

    # Zero is an answer (nothing arrived); negative cannot be.
    if quantity < 0:
        raise ServiceRejectionError('wms_quantity_cannot_be_negative')

    # Never silently below the scans, or goods already handled would be lost.
    if quantity < line.picked_quantity and not replace_scans:
        raise ServiceRejectionError(
            'wms_short_below_scanned', scanned=line.picked_quantity
        )

    doc_line = await db.scalar(
        select(DocumentLine).where(
            DocumentLine.id == line.document_line_id,
        )
    )

    held_quantity, discrepancy_code, discrepancy_reason = _held_answer(
        direction,
        doc_line,
        quantity,
        held_quantity,
        discrepancy_code,
        discrepancy_reason,
    )

    _refuse_a_shortfall_nobody_chose(direction, line, quantity, discrepancy_code)

    over_expected = is_surplus(
        doc_line,
        quantity,
        line.expected_quantity,
        receiving=direction.kind == RECEIVING.kind,
    )
    if over_expected:
        if may_exceed_over_receipt is None:
            raise ServiceRejectionError('wms_quantity_above_expected')
        await assert_line_over_receipt_allowed_async(
            db,
            org_id,
            doc_line,
            exclude_doc_id=doc_line.document_id if doc_line else None,
            quantity=quantity,
            expected=line.expected_quantity,
            may_exceed=may_exceed_over_receipt,
        )

    # Not below what a package already holds, or the box would say more left than
    # the dispatch ships. Receipts have no packages.
    await assert_packed_within_quantity_async(db, doc_line, quantity)

    _mark_unscanned(direction, line, quantity)
    line.picked_quantity = quantity
    line.status = 'short' if quantity < line.expected_quantity else 'picked'

    if doc_line:
        doc_line.done_quantity = quantity
        doc_line.unscanned_quantity = line.unscanned_quantity
        if line.status == 'short':
            # A short line always says why, or completion reads it as
            # unanswered; the default is the shortage code, not a sentence.
            doc_line.discrepancy_code = discrepancy_code or 'SHORTAGE'
            doc_line.discrepancy_reason = discrepancy_reason
        elif over_expected:
            # A surplus says why too, and completion keeps the code (see
            # ``_default_execution_quantities``).
            doc_line.discrepancy_code = discrepancy_code or SURPLUS_CODE
            doc_line.discrepancy_reason = discrepancy_reason
        elif held_quantity:
            # A full delivery can still hold goods back.
            doc_line.discrepancy_code = discrepancy_code
            doc_line.discrepancy_reason = discrepancy_reason
        doc_line.held_quantity = (
            held_quantity if direction.kind == RECEIVING.kind else Decimal('0')
        )

    # A short line resolving the last pending one ends the session.
    await close_session_if_complete_async(
        db, session, short_status=direction.short_status
    )

    await db.flush()
    await db.refresh(line)
    return line


async def complete_session_async(
    db: AsyncSession,
    direction: WmsDirection,
    session_id: UUID,
    org_id: UUID,
) -> WmsPickSession:
    # Scans, shorts and skips close the session themselves, so completing a
    # closed one answers it again. Lock order as in a scan (session, documents,
    # lines), so completion waits for a scan or cancel in flight.
    session = await db.scalar(
        select(WmsPickSession)
        .where(
            WmsPickSession.id == session_id,
            WmsPickSession.organization_id == org_id,
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if not session:
        raise ServiceRejectionError('wms_session_not_found')
    if session.status in ('completed', direction.short_status):
        await db.refresh(session, ['lines'])
        return session
    if session.status not in ('active', 'paused'):
        raise ServiceRejectionError('wms_session_not_found')

    await lock_session_documents_async(db, session_id)
    lines = (
        await db.scalars(
            select(WmsPickLine)
            .where(WmsPickLine.session_id == session_id)
            .with_for_update()
        )
    ).all()

    # `all([])` is True: an empty session must not complete a document whose
    # lines are all pending.
    if not lines:
        raise ServiceRejectionError('wms_cannot_complete_no_lines')

    all_resolved = all(ln.status in RESOLVED_STATUSES for ln in lines)
    if not all_resolved:
        pending = sum(1 for ln in lines if ln.status == 'pending')
        raise ServiceRejectionError('wms_cannot_complete_lines_pending', count=pending)
    if destination_awaited(session, lines) is not None:
        raise ServiceRejectionError('wms_cannot_complete_destination_not_scanned')

    # Only documents still open: a released dispatch may be completed already.
    open_doc_lines = {
        row.id: row
        for row in (
            await db.scalars(
                select(DocumentLine)
                .join(Document, Document.id == DocumentLine.document_id)
                .where(
                    DocumentLine.id.in_([ln.document_line_id for ln in lines]),
                    Document.status == DocumentStatus.CONFIRMED.value,
                )
            )
        ).all()
    }
    for line in lines:
        doc_line = open_doc_lines.get(line.document_line_id)
        if (
            doc_line is not None
            and line.status in ('picked', 'short')
            and line.picked_quantity > 0
        ):
            doc_line.done_quantity = line.picked_quantity
            doc_line.unscanned_quantity = line.unscanned_quantity

    has_short = any(ln.status == 'short' for ln in lines)
    if direction.kind == PICKING.kind:
        await pin_picked_lots_async(db, lines)
    session.status = direction.short_status if has_short else 'completed'
    session.completed_at = datetime.now(UTC)
    await db.flush()
    await journal_session_async(db, session, session.assigned_to)
    await db.refresh(session, ['lines'])
    return session


async def undo_line_async(
    db: AsyncSession,
    direction: WmsDirection,
    session_id: UUID,
    org_id: UUID,
    line_id: UUID,
    user_id: UUID | None = None,
) -> WmsPickLine:
    """Undo a line the session has anything recorded on.

    A recorded quantity (a pending line has one after a partial scan) or a
    resolved status (a short receipt of zero) counts, the rule
    ``rollback_session_lines_async`` follows.

    Undo in an open session writes no journal entry, like a scan: the close
    records the tally. Undoing the skip that closed the session reopens it, and
    that is journalled.
    """
    reopened = await _reopen_for_skipped_line_async(
        db, direction, session_id, org_id, line_id
    )
    if reopened is not None:
        # The close was journalled on each document, so journal the reopening.
        await journal_session_async(db, reopened, user_id)
    session = await _get_active_session_async(db, session_id, org_id)
    await _refuse_unless_line_document_open_async(db, session_id, line_id)

    line = await db.scalar(
        select(WmsPickLine)
        .where(
            WmsPickLine.id == line_id,
            WmsPickLine.session_id == session_id,
            or_(
                WmsPickLine.picked_quantity > 0,
                WmsPickLine.status != 'pending',
            ),
        )
        .with_for_update()
    )
    if not line:
        raise ServiceRejectionError('wms_nothing_to_undo')

    doc_line = await db.scalar(
        select(DocumentLine).where(
            DocumentLine.id == line.document_line_id,
        )
    )
    if doc_line:
        await assert_pick_not_packed_async(db, doc_line)

    line.status = 'pending'
    line.picked_quantity = Decimal('0')
    line.unscanned_quantity = Decimal('0')
    await forget_lot_tallies_async(db, [line.id])

    if doc_line:
        clear_line_answer(session, doc_line)

    await db.flush()
    await db.refresh(line)
    return line


async def skip_line_async(
    db: AsyncSession,
    direction: WmsDirection,
    session_id: UUID,
    org_id: UUID,
    line_id: UUID,
) -> WmsPickLine:
    session = await _get_active_session_async(db, session_id, org_id)
    await _refuse_unless_line_document_open_async(db, session_id, line_id)

    line = await db.scalar(
        select(WmsPickLine).where(
            WmsPickLine.id == line_id,
            WmsPickLine.session_id == session_id,
            WmsPickLine.status == 'pending',
        )
    )
    if not line:
        raise ServiceRejectionError('wms_line_not_pending')

    # Checked before any write: a skip empties the tally, which a package may
    # already hold. Receipts have no packages.
    doc_line = await db.scalar(
        select(DocumentLine).where(
            DocumentLine.id == line.document_line_id,
        )
    )
    await assert_pick_not_packed_async(db, doc_line, refusal='wms_skip_line_is_packed')

    line.status = 'skipped'
    line.picked_quantity = Decimal('0')
    line.unscanned_quantity = Decimal('0')
    await forget_lot_tallies_async(db, [line.id])

    if doc_line:
        # A skip is put off, not declared short: the summary asks what it
        # becomes, so nothing is written yet.
        clear_line_answer(session, doc_line)

    # Skipping the last pending line ends the session; its summary can still take
    # the skip back (``_reopen_for_skipped_line_async``).
    await close_session_if_complete_async(
        db, session, short_status=direction.short_status
    )

    await db.flush()
    await db.refresh(line)
    return line


async def cancel_session_async(
    db: AsyncSession,
    direction: WmsDirection,
    session_id: UUID,
    org_id: UUID,
    user_id: UUID | None = None,
) -> None:
    """Cancel the session, releasing every document it holds.

    *user_id* (the holder, or whoever releases it) is journalled with the scans
    dropped per document. Refused while a package holds what a line picked, since
    rollback would drop ``done_quantity`` under goods in the box (see
    ``rollback_session_lines_async``).
    """
    session = await _get_active_session_async(db, session_id, org_id)
    dropped = await rollback_session_lines_async(db, session)
    session.status = 'cancelled'
    await db.flush()
    await journal_session_async(
        db,
        session,
        user_id,
        per_document={
            doc_id: {'wms_session_discarded': scans}
            for doc_id, scans in dropped.items()
        },
    )


async def cancel_empty_session_holding_async(
    db: AsyncSession,
    org_id: UUID,
    document_id: UUID,
    user_id: UUID | None = None,
) -> bool:
    """Cancel the open session holding *document_id* if nothing is in it.

    Opening a sheet starts a session; a task given back with nothing scanned ends
    it. A session with scans or another document stays, and so does an ``active``
    one (a sheet is open: see
    :func:`cancel_empty_session_of_given_back_task_async`). Returns whether one
    was cancelled.
    """
    session = await open_session_holding_async(db, org_id, document_id)
    if session is None or session.status == 'active':
        return False
    other_document = await db.scalar(
        select(WmsPickSessionDocument.document_id).where(
            WmsPickSessionDocument.session_id == session.id,
            WmsPickSessionDocument.document_id != document_id,
        )
    )
    if other_document is not None or session.document_id != document_id:
        return False
    scanned = await db.scalar(
        select(WmsPickLine.id)
        .where(
            WmsPickLine.session_id == session.id,
            or_(WmsPickLine.status != 'pending', WmsPickLine.picked_quantity > 0),
        )
        .limit(1)
    )
    if scanned is not None:
        return False
    inbound = (session.meta_data or {}).get('direction') == 'inbound'
    await cancel_session_async(
        db, RECEIVING if inbound else PICKING, session.id, org_id, user_id
    )
    return True


async def cancel_empty_session_of_given_back_task_async(
    db: AsyncSession,
    org_id: UUID,
    document_id: UUID,
    user_id: UUID | None = None,
) -> bool:
    """End the empty session a closing sheet leaves on a task given back to nobody.

    Giving back a task while its sheet is open leaves the session; closing the
    sheet pauses it.
    """
    given_back = await db.scalar(
        select(WorkItemOverlay.id).where(
            WorkItemOverlay.organization_id == org_id,
            WorkItemOverlay.source_kind == 'document',
            WorkItemOverlay.source_id == document_id,
            WorkItemOverlay.assignee_id.is_(None),
        )
    )
    if given_back is None:
        return False
    return await cancel_empty_session_holding_async(db, org_id, document_id, user_id)


async def get_session_async(
    db: AsyncSession,
    session_id: UUID,
    org_id: UUID,
) -> WmsPickSession | None:
    return cast(
        WmsPickSession | None,
        await db.scalar(
            select(WmsPickSession)
            .where(
                WmsPickSession.id == session_id,
                WmsPickSession.organization_id == org_id,
            )
            .options(selectinload(WmsPickSession.lines))
        ),
    )


async def list_sessions_for_document_async(
    db: AsyncSession,
    document_id: UUID,
    org_id: UUID,
    *,
    inbound_only: bool,
) -> list[WmsPickSession]:
    """Sessions of one document, newest first.

    Only receiving marks its sessions ``direction: inbound`` and filters on it;
    a document has one type, so picking does not need to.
    """
    query = select(WmsPickSession).where(
        session_holds_document(document_id),
        WmsPickSession.organization_id == org_id,
    )
    if inbound_only:
        query = query.where(
            WmsPickSession.meta_data['direction'].as_string() == 'inbound'
        )
    query = query.options(selectinload(WmsPickSession.lines)).order_by(
        WmsPickSession.started_at.desc()
    )
    return list((await db.scalars(query)).all())


async def load_document_async(
    db: AsyncSession,
    org_id: UUID,
    document_id: UUID,
    *,
    confirmed_only: bool,
    for_update: bool = False,
) -> Document | None:
    """The organization's document with what a session line is built from.

    *for_update* locks the row and re-reads it, for a start that decides on the
    status: it waits for a confirm, completion or cancel in flight.
    """
    query = (
        select(Document)
        .where(
            Document.id == document_id,
            Document.organization_id == org_id,
        )
        .options(
            selectinload(Document.lines).selectinload(DocumentLine.product_template),
            selectinload(Document.lines).selectinload(DocumentLine.item),
            selectinload(Document.lines).selectinload(DocumentLine.uom),
        )
    )
    if confirmed_only:
        query = query.where(Document.status == DocumentStatus.CONFIRMED.value)
    if for_update:
        query = query.with_for_update(of=Document).execution_options(
            populate_existing=True
        )
    return cast(Document | None, await db.scalar(query))


async def open_session_holding_async(
    db: AsyncSession, org_id: UUID, document_id: UUID
) -> WmsPickSession | None:
    """The active or paused session that holds the document, first or listed."""
    return cast(
        WmsPickSession | None,
        await db.scalar(
            select(WmsPickSession).where(
                session_holds_document(document_id),
                WmsPickSession.organization_id == org_id,
                WmsPickSession.status.in_(['active', 'paused']),
            )
        ),
    )


async def _finished_session_of_async(
    db: AsyncSession, direction: WmsDirection, org_id: UUID, doc: Document
) -> WmsPickSession | None:
    """The latest session over *doc*, when it ended without being cancelled."""
    latest = await db.scalar(
        select(WmsPickSession)
        .where(
            session_holds_document(doc.id),
            WmsPickSession.organization_id == org_id,
        )
        .order_by(WmsPickSession.started_at.desc())
        .limit(1)
    )
    if latest is None or latest.status not in ('completed', direction.short_status):
        return None
    if doc.confirmed_at is not None and latest.started_at < doc.confirmed_at:
        return None
    await db.refresh(latest, ['lines'])
    return cast(WmsPickSession, latest)


async def _session_meta_async(
    db: AsyncSession, direction: WmsDirection, org_id: UUID, docs: list[Document]
) -> dict[str, Any] | None:
    """The direction's marker and the shelf setting as it stands now.

    A session keeps the rule it started under (see ``_wms_shelf``), and a
    transfer picked under it also its destination shelf. A receipt's stated held
    goods are kept beside the session, so undoing a count restores them.
    """
    held = stated_held(line for doc in docs for line in doc.lines)
    own = {
        **(direction.session_meta or {}),
        **({STATED_HELD_KEY: held} if held else {}),
    }
    profile = await get_profile(db, org_id)
    if profile is None or not profile.confirm_shelf_by_scan:
        return own or None
    meta = {**own, CONFIRM_KEY: True}
    if (
        direction.kind == PICKING.kind
        and len(docs) == 1
        and dt.is_transfer(docs[0].type)
        and docs[0].target_location_id
    ):
        meta[DESTINATION_KEY] = str(docs[0].target_location_id)
    return meta


async def start_session_async(
    db: AsyncSession,
    direction: WmsDirection,
    document_id: UUID,
    org_id: UUID,
    user_id: UUID,
    *,
    is_supported: SupportsDocType,
    line_fields: LineFields,
    sort_lines: SortLines | None = None,
) -> WmsPickSession:
    """Open a session for a CONFIRMED document, or hand back the caller's own.

    The direction supplies the accepted document types and what it plans on each
    line. A document awaiting approval is not CONFIRMED, so it is refused unless
    its hold's module was switched off, when the start lifts the hold.
    """
    await acquire_advisory_lock(db, f'{direction.lock_prefix}:{document_id}')
    doc = await load_document_async(
        db, org_id, document_id, confirmed_only=False, for_update=True
    )
    if doc is not None:
        # Parked for a module since switched off: worked as confirmed.
        await lift_a_stood_down_hold_async(db, org_id, doc, user_id)
    if doc is None or doc.status != DocumentStatus.CONFIRMED.value:
        raise ServiceRejectionError('wms_document_not_confirmed')

    if not is_supported(doc.type):
        raise ServiceRejectionError(
            'wms_document_type_not_supported', document_type=doc.type
        )

    # The session may hold other documents too; it comes back whole.
    existing = await open_session_holding_async(db, org_id, document_id)
    # The caller's own session comes back (e.g. a closed tab) with the lines
    # already counted. A released one (sheet closed or idle) moves to the caller
    # with its scans. Somebody else's refuses, naming the holder and session id.
    if existing:
        if existing.assigned_to != user_id and await session_released_async(
            db, existing
        ):
            # Imported here: the access module imports this module's refusal.
            from ._wms_session_access import take_over_session_async

            await take_over_session_async(db, existing, user_id)
        if existing.assigned_to == user_id:
            mark_worked_on(existing)
            await db.refresh(existing, ['lines'])
            return existing
        holder = (
            await core_api.users.get_async(db, org_id, existing.assigned_to)
            if existing.assigned_to is not None
            else None
        )
        owner = (
            (holder.full_name if holder else None)
            or (holder.email if holder else None)
            or 'unknown'
        )
        raise SessionHeldByOtherUserError(existing.id, owner)

    # A confirmed document may sit on a finished session (summary left open).
    # Return it so the sheet lands on its summary rather than a new session
    # reading 0 of N. Only from the current confirmation: a redrafted document
    # may have changed.
    finished = await _finished_session_of_async(db, direction, org_id, doc)
    if finished is not None:
        if finished.assigned_to != user_id:
            # Imported here, as above.
            from ._wms_session_access import take_over_session_async

            await take_over_session_async(db, finished, user_id, finished=True)
        return finished

    return await open_session_async(
        db,
        direction,
        [doc],
        org_id,
        user_id,
        line_fields=line_fields,
        sort_lines=sort_lines,
    )


async def open_session_async(
    db: AsyncSession,
    direction: WmsDirection,
    docs: list[Document],
    org_id: UUID,
    user_id: UUID,
    *,
    line_fields: LineFields,
    sort_lines: SortLines | None = None,
) -> WmsPickSession:
    """Write a new session over *docs*, the first being its ``document_id``.

    The caller has decided they may be picked and holds their locks. Lines are
    ordered across all documents.
    """
    session = WmsPickSession(
        id=uuid.uuid4(),
        organization_id=org_id,
        document_id=docs[0].id,
        assigned_to=user_id,
        status='active',
        started_at=datetime.now(UTC),
        last_activity_at=datetime.now(UTC),
        meta_data=await _session_meta_async(db, direction, org_id, docs),
    )
    db.add(session)
    await db.flush()

    idx = 0
    for position, doc in enumerate(docs):
        if len(docs) > 1:
            db.add(
                WmsPickSessionDocument(
                    session_id=session.id, document_id=doc.id, position=position
                )
            )
        for line in doc.lines:
            fields = await line_fields(db, line, doc)
            planned_lot_name = fields.pop('planned_lot_name', None)
            session_line = WmsPickLine(
                id=uuid.uuid4(),
                session_id=session.id,
                document_line_id=line.id,
                pick_order=idx,
                status='pending',
                picked_quantity=Decimal('0'),
                product_name=_resolve_product_name(line),
                lot_name=_resolve_lot_name(line) or planned_lot_name,
                expected_quantity=line.expected_quantity,
                uom_symbol=_resolve_uom_symbol(line),
                **fields,
            )
            db.add(session_line)
            idx += 1

    await db.flush()
    if sort_lines is not None:
        await sort_lines(db, session.id)

    # The caller commits.
    return session
