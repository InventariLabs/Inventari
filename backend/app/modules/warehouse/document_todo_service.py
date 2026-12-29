"""The floor's queue: what each document waits for, derived from its own rows.

No new document status; the stage is read from what the work left behind:

* an open session: ``in_progress``, naming its holder; resume it;
* a finished session (or quantities recorded without one) with packages covering the
  picked quantity: ``packed``, ready to complete;
* packages carrying part of the pick: ``picked``; finish packing;
* nothing in a package: ``picked``; complete. An empty box is not packing, so a
  warehouse that does not pack never sees ``packed``;
* every line done in full and nothing left to pack: ``ready``; complete (the hand-over
  for a fully packed dispatch). A dispatch gets here only packed; a receipt has no
  packing, so it is ``ready`` in full and ``picked`` short;
* nothing recorded: ``to_start``; open its session.

Receipts and internal receipts are inbound; dispatches, internal issues and transfers
are outbound.

Besides the two lists, To do names what waits on someone's answer (backorder drafts,
documents this person can approve, goods in quarantine) and the reader's own unfinished
drafts. A batch hold names itself; a batchless one is a reservation owned by the
receipt. These reads are read-only.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable
from datetime import date, datetime, time
from decimal import Decimal
from typing import Any, Literal, cast
from uuid import UUID

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import LotStatus, UserContextDTO
from app.core.public_api import core_api

from . import document_types as dt
from ._document_day import zone_name
from ._document_status_history import REJECTED
from ._types import WorkStage
from .document_query_service import (
    LocationEpochs,
    list_documents,
    not_undone_conditions,
)
from .document_register_service import document_date_column
from .models import (
    Document,
    DocumentLine,
    DocumentPackage,
    DocumentPackageLine,
    DocumentStatus,
    DocumentStatusChange,
    WmsPickSession,
    WmsPickSessionDocument,
)
from .schemas import QuarantineHoldSchema

#: Every action the queue puts on a row; the response declares the same set.
NextAction = Literal[
    'receive', 'pick', 'resume', 'pack', 'complete', 'request_approval'
]

INBOUND_TYPES: tuple[str, ...] = (dt.IN, dt.INTERNAL_IN)
OUTBOUND_TYPES: tuple[str, ...] = (dt.OUT, dt.INT, dt.INTERNAL_OUT)

#: A session in one of these is over. ``cancelled`` is not here: its scans were thrown
#: away, so the document is back at the start.
_FINISHED_SESSION_STATUSES = frozenset({'completed', 'short_pick', 'short_receive'})

#: A session still being scanned in, running or with its sheet closed; both block a new
#: start.
_OPEN_SESSION_STATUSES = frozenset({'active', 'paused'})

_ZERO = Decimal('0')


def _next_action(doc: Document) -> NextAction:
    return 'receive' if dt.is_receipt(doc.type) else 'pick'


async def _holder_names_async(
    db: AsyncSession, org_id: UUID, sessions: Iterable[WmsPickSession]
) -> dict[UUID, str | None]:
    """Display names of the people holding these sessions, as a colleague reads them."""
    holders = {s.assigned_to for s in sessions if s.assigned_to is not None}
    return {
        holder.id: holder.full_name or holder.email or None
        for holder in await core_api.users.get_by_ids_async(db, org_id, list(holders))
    }


async def _sessions_by_document_async(
    db: AsyncSession, org_id: UUID, doc_ids: list[UUID]
) -> dict[UUID, list[WmsPickSession]]:
    """Every live or finished session touching one of these documents.

    A picking session may cover several dispatches, not only the one stored as its
    first; each sees it.
    """
    if not doc_ids:
        return {}
    rows = (
        await db.execute(
            select(WmsPickSession, WmsPickSessionDocument.document_id)
            .outerjoin(
                WmsPickSessionDocument,
                WmsPickSessionDocument.session_id == WmsPickSession.id,
            )
            .where(
                WmsPickSession.organization_id == org_id,
                WmsPickSession.status != 'cancelled',
                or_(
                    WmsPickSession.document_id.in_(doc_ids),
                    WmsPickSessionDocument.document_id.in_(doc_ids),
                ),
            )
            .order_by(WmsPickSession.started_at.asc())
        )
    ).all()
    wanted = set(doc_ids)
    by_document: dict[UUID, dict[UUID, WmsPickSession]] = defaultdict(dict)
    for session, linked_document_id in rows:
        targets = {session.document_id}
        if linked_document_id is not None:
            targets.add(linked_document_id)
        for document_id in targets & wanted:
            by_document[document_id][session.id] = session
    return {
        document_id: list(sessions.values())
        for document_id, sessions in by_document.items()
    }


async def _packing_by_document_async(
    db: AsyncSession, org_id: UUID, doc_ids: list[UUID]
) -> dict[UUID, dict[UUID, Decimal]]:
    """How much of each line stands in a package on these documents.

    Empty packages and zero quantities contribute nothing.
    """
    if not doc_ids:
        return {}
    rows = (
        await db.execute(
            select(
                DocumentPackage.document_id,
                DocumentPackageLine.document_line_id,
                func.sum(DocumentPackageLine.quantity),
            )
            .join(
                DocumentPackageLine,
                DocumentPackageLine.document_package_id == DocumentPackage.id,
            )
            .where(
                DocumentPackage.organization_id == org_id,
                DocumentPackage.document_id.in_(doc_ids),
            )
            .group_by(DocumentPackage.document_id, DocumentPackageLine.document_line_id)
        )
    ).all()
    packed: dict[UUID, dict[UUID, Decimal]] = defaultdict(dict)
    for document_id, line_id, quantity in rows:
        if quantity is None or quantity <= _ZERO:
            continue
        packed[document_id][line_id] = quantity
    return packed


def _packed_covers_pick(doc: Document, packed: dict[UUID, Decimal]) -> bool:
    """Whether every picked line stands in a package in full.

    With nothing picked, packages cover nothing.
    """
    picked = [line for line in doc.lines if (line.done_quantity or _ZERO) > 0]
    if not picked:
        return False
    return all(
        packed.get(line.id, _ZERO) >= (line.done_quantity or _ZERO) for line in picked
    )


def _done_in_full(doc: Document) -> bool:
    """Whether no line is short: every line has at least what was planned."""
    return all(
        (line.done_quantity or _ZERO) >= line.expected_quantity for line in doc.lines
    )


async def work_stage_updates_async(
    db: AsyncSession,
    org_id: UUID,
    documents: list[Document],
    *,
    approvals_enabled: bool = False,
) -> dict[UUID, WorkStage]:
    """The stage, next action and holder each document's row should carry.

    Returned as schema field updates, not written onto the ORM rows: the fields are
    transient (``DocumentSchema`` defaults them to ``None``).

    With ``approvals_enabled``, a row about to be started that needs an approval and has
    none carries ``request_approval``, since the session gate would refuse it.
    """
    if not documents:
        return {}
    doc_ids = [doc.id for doc in documents]
    sessions_by_document = await _sessions_by_document_async(db, org_id, doc_ids)
    packed_by_document = await _packing_by_document_async(db, org_id, doc_ids)

    updates: dict[UUID, WorkStage] = {}
    holder_names = await _holder_names_async(
        db,
        org_id,
        (
            session
            for sessions in sessions_by_document.values()
            for session in sessions
            if session.status in _OPEN_SESSION_STATUSES
        ),
    )
    for doc in documents:
        sessions = sessions_by_document.get(doc.id, [])
        open_sessions = [
            session for session in sessions if session.status in _OPEN_SESSION_STATUSES
        ]
        if open_sessions:
            holder_id = open_sessions[-1].assigned_to
            updates[doc.id] = {
                'work_stage': 'in_progress',
                'next_action': 'resume',
                'stage_holder_name': (
                    holder_names.get(holder_id) if holder_id is not None else None
                ),
                'stage_holder_id': holder_id,
            }
            continue

        recorded = any(
            session.status in _FINISHED_SESSION_STATUSES for session in sessions
        ) or any((line.done_quantity or _ZERO) > 0 for line in doc.lines)
        if not recorded:
            updates[doc.id] = {
                'work_stage': 'to_start',
                'next_action': _next_action(doc),
                'stage_holder_name': None,
                'stage_holder_id': None,
            }
            continue

        packed = packed_by_document.get(doc.id, {})
        covered = _packed_covers_pick(doc, packed)
        # Nothing in a package (no box, or one without lines) means this document is not
        # packed: only completing is left.
        stage = 'packed' if covered else 'picked'
        if _done_in_full(doc) and (covered or dt.is_receipt(doc.type)):
            stage = 'ready'
        updates[doc.id] = {
            'work_stage': stage,
            'next_action': 'pack' if packed and not covered else 'complete',
            'stage_holder_name': None,
            'stage_holder_id': None,
        }

    # A document confirmed before the rule reached it would be refused by the session,
    # so its next action is the approval request. Only rows about to start are asked;
    # one under way passed the gate.
    starting = [
        doc
        for doc in documents
        if doc.id in updates and updates[doc.id]['next_action'] in ('receive', 'pick')
    ]
    if starting and approvals_enabled:
        needs_approval = await _documents_needing_approval_async(db, org_id, starting)
        for doc in starting:
            if doc.id in needs_approval:
                updates[doc.id] = {
                    **updates[doc.id],
                    'next_action': 'request_approval',
                }
    return updates


async def _documents_needing_approval_async(
    db: AsyncSession, org_id: UUID, documents: list[Document]
) -> set[UUID]:
    """Which of these documents the approval rule covers.

    The approvals module owns the rule; each document is named with the person who
    confirmed it. Without the package nothing needs a signature.
    """
    try:
        from app.modules.approvals.approvals_api import approvals_api
    except ModuleNotFoundError:
        return set()
    return await approvals_api.documents_needing_approval_async(
        db, org_id, [(doc.id, doc.confirmed_by) for doc in documents]
    )


async def todo_documents_async(
    db: AsyncSession,
    org_id: UUID,
    *,
    date_to: date,
    limit: int,
    inbound_offset: int = 0,
    outbound_offset: int = 0,
    approvals_enabled: bool = False,
    location_ids: list[UUID] | None = None,
) -> tuple[list[Document], int, list[Document], int, dict[UUID, WorkStage]]:
    """The two lists of the floor's queue, each with its own server total and offset.

    ``location_ids`` keeps the documents that go to or come from one of those places, as
    the document list does.

    Each list holds what is planned up to ``date_to``. A confirmed request is
    outbound work whatever its day: that is the day it is needed by.
    """
    end_of_day = datetime.combine(date_to, time(23, 59, 59))
    tz = await core_api.organizations.timezone_async(db, org_id)
    planned = document_date_column(zone_name(tz)) <= end_of_day
    inbound, inbound_total = await list_documents(
        db,
        org_id,
        doc_type=','.join(INBOUND_TYPES),
        status=DocumentStatus.CONFIRMED.value,
        date_to=end_of_day,
        limit=limit,
        offset=inbound_offset,
        location_ids=location_ids,
        sort_by='document_date',
        sort_order='asc',
    )
    outbound, outbound_total = await list_documents(
        db,
        org_id,
        doc_type=','.join(OUTBOUND_TYPES),
        status=DocumentStatus.CONFIRMED.value,
        extra_conditions=[or_(planned, Document.requested_by.is_not(None))],
        limit=limit,
        offset=outbound_offset,
        location_ids=location_ids,
        sort_by='document_date',
        sort_order='asc',
    )
    stage_updates = await work_stage_updates_async(
        db,
        org_id,
        [*inbound, *outbound],
        approvals_enabled=approvals_enabled,
    )
    return inbound, inbound_total, outbound, outbound_total, stage_updates


async def completed_documents_async(
    db: AsyncSession,
    org_id: UUID,
    *,
    since: datetime,
    limit: int,
    location_ids: list[UUID] | None = None,
    location_epochs: LocationEpochs | None = None,
) -> tuple[list[Document], int]:
    """Receipts and dispatches posted since ``since``, newest first.

    For the part of To do showing work done. With ``location_epochs`` a document stands
    in the place its shelf was in when it was done.
    """
    return await list_documents(
        db,
        org_id,
        doc_type=','.join((*INBOUND_TYPES, *OUTBOUND_TYPES)),
        status=DocumentStatus.COMPLETED.value,
        completed_from=since,
        location_ids=location_ids,
        location_epochs=location_epochs,
        limit=limit,
        # By posting time, which the card prints: by creation, an old order dispatched
        # just now would drop off a short column.
        sort_by='completed_at',
        sort_order='desc',
        # A done task names its document and counts its lines
        # (``line_tallies_async``); no line is read for it.
        lines='none',
        # An undone document and the reversal that undid it are one piece of
        # work that came to nothing, not two things done.
        extra_conditions=not_undone_conditions(),
    )


async def line_tallies_async(
    db: AsyncSession, document_ids: list[UUID]
) -> dict[UUID, tuple[int, int]]:
    """Per document: how many lines it has, and how many were done in full.

    Counted in the database, not by loading a day's lines.
    """
    if not document_ids:
        return {}
    rows = await db.execute(
        select(
            DocumentLine.document_id,
            func.count(DocumentLine.id),
            func.count(DocumentLine.id).filter(
                func.coalesce(DocumentLine.done_quantity, 0)
                >= DocumentLine.expected_quantity
            ),
        )
        .where(DocumentLine.document_id.in_(document_ids))
        .group_by(DocumentLine.document_id)
    )
    return {document_id: (lines, done) for document_id, lines, done in rows.all()}


async def own_drafts_async(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID,
    *,
    limit: int,
    location_ids: list[UUID] | None = None,
) -> tuple[list[Document], int]:
    """The unfinished drafts this person typed, newest first.

    Until confirmed or discarded, only its author sees it here. Excluded: the
    application's drafts (``backorder_id``), module-written ones (``created_by_module``)
    and records of stock already moved (``stock_already_applied``).
    """
    return await list_documents(
        db,
        org_id,
        status=DocumentStatus.DRAFT.value,
        extra_conditions=[
            Document.created_by == user_id,
            Document.backorder_id.is_(None),
            Document.created_by_module.is_(None),
            Document.stock_already_applied.is_(False),
            # A request is everybody's in the warehouse (``requested_drafts_async``).
            Document.requested_by.is_(None),
        ],
        location_ids=location_ids,
        limit=limit,
        sort_by='created_at',
        sort_order='desc',
    )


async def requested_drafts_async(
    db: AsyncSession,
    org_id: UUID,
    *,
    limit: int,
    location_ids: list[UUID] | None = None,
) -> tuple[list[Document], int]:
    """The requests waiting for the warehouse to take them up, oldest first.

    A refused one is not waiting: it stays a draft its asker reads.
    """
    last_step = (
        select(DocumentStatusChange.status)
        .where(DocumentStatusChange.document_id == Document.id)
        .order_by(DocumentStatusChange.position.desc())
        .limit(1)
        .correlate(Document)
        .scalar_subquery()
    )
    return await list_documents(
        db,
        org_id,
        status=DocumentStatus.DRAFT.value,
        extra_conditions=[
            Document.requested_by.is_not(None),
            last_step != REJECTED,
        ],
        location_ids=location_ids,
        limit=limit,
        sort_by='created_at',
        sort_order='asc',
    )


async def backorder_drafts_async(
    db: AsyncSession,
    org_id: UUID,
    *,
    limit: int,
    location_ids: list[UUID] | None = None,
) -> tuple[list[Document], int]:
    """The drafts a short completion raised (``backorder_id``), oldest first.

    Each waits to be confirmed (the goods are still owed) or cancelled, and carries the
    number of the document it continues.
    """
    drafts, total = await list_documents(
        db,
        org_id,
        status=DocumentStatus.DRAFT.value,
        backorder_only=True,
        location_ids=location_ids,
        limit=limit,
        sort_by='created_at',
        sort_order='asc',
    )
    origin_ids = [draft.backorder_id for draft in drafts if draft.backorder_id]
    if origin_ids:
        rows = (
            await db.execute(
                select(Document.id, Document.number).where(
                    Document.organization_id == org_id,
                    Document.id.in_(origin_ids),
                )
            )
        ).all()
        numbers: dict[UUID, str] = {row[0]: row[1] for row in rows}
        for draft in drafts:
            if draft.backorder_id is not None:
                cast(Any, draft).backorder_of_number = numbers.get(draft.backorder_id)
    return drafts, total


async def awaiting_approval_documents_async(
    db: AsyncSession,
    org_id: UUID,
    user: UserContextDTO,
    *,
    limit: int,
    offset: int = 0,
    location_ids: list[UUID] | None = None,
) -> tuple[list[Document], int]:
    """The documents this person can approve or reject, newest first.

    The approvals queue's rule: module on, reader holds ``approvals:approve`` and is
    named by the request's open stage. A module switched off is answered before the
    lookup; errors from the lookup propagate, as an empty list would say there is
    nothing to decide.
    """
    if not await core_api.organizations.is_module_enabled_async(
        db, org_id, 'approvals'
    ):
        return [], 0
    if not user.has_permission('approvals:approve'):
        return [], 0
    # Imported only once the module is known to be on: the warehouse loads
    # without the approvals package.
    from app.modules.approvals.approvals_api import approvals_api

    requests = await approvals_api.list_requests(
        db,
        org_id,
        target_type='document',
        pending_for_user_id=user.id,
    )

    target_ids = [request.target_id for request in requests]
    if not target_ids:
        return [], 0
    return await list_documents(
        db,
        org_id,
        target_ids=target_ids,
        location_ids=location_ids,
        limit=limit,
        offset=offset,
        sort_by='created_at',
        sort_order='desc',
    )


async def _receipt_quarantine_holds_async(
    db: AsyncSession, org_id: UUID, *, limit: int
) -> tuple[list[QuarantineHoldSchema], int]:
    """The goods a completed receipt holds on the quarantine shelf.

    A line held back without a batch has no lot, so the receipt keeps a reservation.
    What no transfer or scrap has released is summed per receipt and product.
    """
    held_receipt_ids = list(
        (
            await db.scalars(
                select(Document.id)
                .join(DocumentLine, DocumentLine.document_id == Document.id)
                .where(
                    Document.organization_id == org_id,
                    Document.status == DocumentStatus.COMPLETED.value,
                    DocumentLine.held_quantity > 0,
                )
                .distinct()
            )
        ).all()
    )
    if not held_receipt_ids:
        return [], 0
    # Stock figures come through the contract; document number and date are the module's
    # own table.
    holds = await core_api.queries.get_reservations_held_by_documents_async(
        db, org_id, held_receipt_ids
    )
    total = len(holds)
    if not holds:
        return [], 0

    receipt_rows = (
        await db.execute(
            select(Document.id, Document.number, Document.created_at).where(
                Document.id.in_({hold.document_id for hold in holds})
            )
        )
    ).all()
    receipts = {row.id: row for row in receipt_rows}
    holds.sort(
        key=lambda hold: (
            receipts[hold.document_id].created_at,
            receipts[hold.document_id].number,
            hold.product_name or '',
        )
    )
    rows = holds[:limit]
    if not rows:
        return [], total

    receipt_ids = {row.document_id for row in rows}
    reasons: dict[tuple[UUID, UUID], str | None] = {}
    reason_rows = (
        await db.execute(
            select(
                DocumentLine.document_id,
                DocumentLine.product_template_id,
                DocumentLine.discrepancy_reason,
                DocumentLine.discrepancy_code,
            ).where(
                DocumentLine.document_id.in_(receipt_ids),
                DocumentLine.held_quantity > 0,
            )
        )
    ).all()
    for document_id, template_id, reason, code in reason_rows:
        if template_id is None:
            continue
        reasons.setdefault((document_id, template_id), reason or code)

    # The held record, so the release form opens on the goods: stock search hides a
    # fully reserved shelf, and this receipt reserves them.
    item_by_group: dict[tuple[UUID, UUID], UUID] = {}
    grouped_items = await core_api.items.list_with_template_async(
        db,
        org_id,
        sorted({row.product_template_id for row in rows}),
    )
    shelf_ids = {row.location_id for row in rows}
    records = [
        item
        for items in grouped_items.values()
        for item in items
        if item.lot_id is None and item.location_id in shelf_ids
    ]
    records.sort(key=lambda item: (-(item.quantity or _ZERO), item.created_at))
    for item in records:
        if item.template_id is None:
            continue
        item_by_group.setdefault((item.template_id, item.location_id), item.id)

    return [
        QuarantineHoldSchema(
            document_id=row.document_id,
            document_number=receipts[row.document_id].number,
            name=receipts[row.document_id].number,
            product_template_id=row.product_template_id,
            item_id=item_by_group.get((row.product_template_id, row.location_id)),
            product_name=row.product_name,
            quantity=row.quantity or _ZERO,
            uom_symbol=row.uom_symbol,
            reason=reasons.get((row.document_id, row.product_template_id)),
            location_id=row.location_id,
            location_name=row.location_name,
        )
        for row in rows
    ], total


async def quarantine_holds_async(
    db: AsyncSession, org_id: UUID, *, limit: int
) -> tuple[list[QuarantineHoldSchema], int]:
    """The goods held back, with what is left of each and why it is held.

    A named batch is released on its own screen; goods held without one by a transfer or
    scrap off the quarantine shelf. Same reads as those screens, so numbers agree.
    """
    lots, lots_total = await core_api.stock.list_lot_rows_async(
        db,
        org_id,
        status=LotStatus.QUARANTINED.value,
        limit=limit,
    )
    receipt_holds, receipt_total = await _receipt_quarantine_holds_async(
        db, org_id, limit=limit
    )
    return [
        QuarantineHoldSchema(
            lot_id=lot.id,
            name=lot.name,
            product_name=lot.product_name,
            quantity=lot.on_hand,
            uom_symbol=lot.uom_symbol,
            reason=lot.status_reason,
        )
        for lot in lots
    ] + receipt_holds, lots_total + receipt_total
