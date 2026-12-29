"""To do: the floor's work, derived at request time from the records that ask for it.

Confirmed documents, orders without a receipt, production runs, approvals, due
counts, put-aways and custom tasks, each a ``WorkItemSchema``. A task keeps no
state: a session makes its document ``in_progress``, posting or cancelling the
source removes it, and only custom tasks are ticked off. A typed, unfinished
draft is listed only for its author. Assignees and custom tasks live in
``WorkItemOverlay``.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from datetime import UTC, date, datetime, timedelta, tzinfo
from typing import Any
from uuid import UUID

from sqlalchemy import ColumnElement, and_, or_, select, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import (
    AuditAction,
    AuditTargetType,
    UserContextDTO,
    WorkItemDTO,
    WorkItemQueryDTO,
)
from app.core.exceptions import ConflictException, NotFoundException
from app.core.logging import get_logger
from app.core.public_api import core_api
from app.i18n.service import get_current_lang, get_error_message

from . import document_types as dt
from ._document_day import local_day
from ._schemas_work_items import (
    WorkItemSchema,
    WorkItemsSection,
    WorkItemState,
    WorkItemView,
)
from ._types import WorkStage
from ._wms_session_ops import cancel_empty_session_holding_async
from .backorder_cover_service import StockCover, backorder_cover_async
from .document_query_service import LocationEpochs
from .document_todo_service import completed_documents_async, line_tallies_async
from .models import CUSTOM_SOURCE_KIND, Document, WorkItemOverlay
from .putaway_work_service import putaway_items_async
from .work_item_providers import work_item_providers

logger = get_logger(__name__)

#: A custom task ticked off less than this long ago still counts as done today.
_DONE_WINDOW = timedelta(hours=24)

#: The ``assignee`` filter value for tasks that are for nobody.
UNASSIGNED = 'none'


def _partner_name(doc: Document) -> str | None:
    snapshot: dict[str, Any] = doc.partner_snapshot or {}
    return snapshot.get('name')


def _document_item(
    doc: Document,
    *,
    kind: str,
    date_to: date,
    stage: WorkStage | None = None,
    next_action: str | None = None,
    origin_number: str | None = None,
    scheduled: bool = True,
    done: bool = False,
    tally: tuple[int, int] | None = None,
    stock_cover: StockCover | None = None,
    zone: tzinfo = UTC,
) -> WorkItemSchema:
    """A task made of one document, with the queue's stage for it.

    A ``done`` one asks for nothing more. ``tally`` is (lines, lines done in
    full), passed by callers that did not load lines. ``zone`` is the
    organization's clock, which dates an undated document.
    """
    if tally is None:
        tally = (
            len(doc.lines),
            sum(
                1
                for line in doc.lines
                if (line.done_quantity or 0) >= line.expected_quantity
            ),
        )
    # An undated document is due the day it was written, as the period guard and
    # register file it.
    due = (doc.scheduled_date or local_day(doc.created_at, zone)) if scheduled else None
    inbound = dt.is_receipt(doc.type)
    place = doc.target_location if inbound else doc.source_location
    return WorkItemSchema(
        key=f'document:{doc.id}:{kind}',
        kind=kind,
        state='done'
        if done
        else 'todo'
        if stage is None or stage['work_stage'] == 'to_start'
        else 'in_progress',
        source_kind='document',
        source_id=doc.id,
        due_date=due,
        overdue=not done and due is not None and due < date_to,
        next_action=None if done else stage['next_action'] if stage else next_action,
        # An issue somebody asked for goes to them, having no partner.
        subject=_partner_name(doc) or doc.requested_by_name,
        number=doc.number,
        count=tally[0],
        place=place.name if place else None,
        place_id=place.id if place else None,
        document_type=doc.type,
        document_status=doc.status,
        stage_holder_name=stage['stage_holder_name'] if stage else None,
        origin_number=origin_number,
        stock_cover=stock_cover,
        lines_done=tally[1],
        done_at=doc.completed_at if done else None,
    )


def _provided_item(row: WorkItemDTO, date_to: date) -> WorkItemSchema:
    """A task a module contributed, as the list shows it."""
    return WorkItemSchema(
        key=f'{row.source_kind}:{row.source_id}',
        kind=row.kind,
        state=row.state,
        source_kind=row.source_kind,
        source_id=row.source_id,
        due_date=row.due_date,
        overdue=row.state != 'done'
        and row.due_date is not None
        and row.due_date < date_to,
        next_action=row.next_action,
        subject=row.subject,
        number=row.number,
        count=row.count,
        unit=row.unit,
        place=row.place,
        place_id=row.place_id,
        sentence=row.sentence,
        action_label=row.action_label,
        action_href=row.action_href,
        done_at=row.done_at,
    )


def _custom_item(row: WorkItemOverlay, date_to: date) -> WorkItemSchema:
    return WorkItemSchema(
        key=f'{CUSTOM_SOURCE_KIND}:{row.id}',
        kind='custom',
        state='done' if row.done_at else 'todo',
        source_kind='custom',
        source_id=row.id,
        due_date=row.due_date,
        overdue=row.done_at is None
        and row.due_date is not None
        and row.due_date < date_to,
        assignee_id=row.assignee_id,
        subject=row.title,
        done_at=row.done_at,
    )


async def _provided_items_async(
    db: AsyncSession,
    org_id: UUID,
    user: UserContextDTO,
    *,
    date_to: date,
    limit: int,
    done_since: datetime | None,
) -> tuple[list[WorkItemSchema], int]:
    """The tasks other modules contribute: orders, production, counts, ...

    Only enabled modules are asked. A failing provider is logged and skipped in a
    savepoint, so the rest arrives and the transaction stays usable.
    """
    query = WorkItemQueryDTO(
        date_to=date_to, limit=limit, user_id=user.id, done_since=done_since
    )
    items: list[WorkItemSchema] = []
    total = 0
    for module, provider in work_item_providers().items():
        # Not a membership test: an empty list means every default module.
        if not await core_api.organizations.is_module_enabled_async(db, org_id, module):
            continue
        try:
            async with db.begin_nested():
                rows, count = await provider(db, org_id, query)
        except Exception:  # a module's bug must not empty To do
            logger.warning('[work-items] provider of %s failed', module, exc_info=True)
            continue
        items += [_provided_item(row, date_to) for row in rows]
        total += count
    return items, total


async def _overlays_async(
    db: AsyncSession,
    org_id: UUID,
    items: Iterable[WorkItemSchema],
    *,
    done_since: datetime | None,
) -> tuple[dict[tuple[str, UUID], WorkItemOverlay], list[WorkItemOverlay]]:
    """The assignees of the derived tasks, and the custom tasks to show."""
    keys = [(item.source_kind, item.source_id) for item in items]
    custom_open: ColumnElement[bool] = WorkItemOverlay.done_at.is_(None)
    if done_since is not None:
        custom_open = or_(custom_open, WorkItemOverlay.done_at >= done_since)
    conditions = [
        and_(
            WorkItemOverlay.source_kind == CUSTOM_SOURCE_KIND,
            custom_open,
        )
    ]
    if keys:
        conditions.append(
            and_(
                WorkItemOverlay.source_kind != CUSTOM_SOURCE_KIND,
                WorkItemOverlay.source_id.in_([source_id for _, source_id in keys]),
            )
        )
    rows = (
        (
            await db.execute(
                select(WorkItemOverlay)
                .where(WorkItemOverlay.organization_id == org_id, or_(*conditions))
                .order_by(WorkItemOverlay.created_at)
            )
        )
        .scalars()
        .all()
    )
    derived = {
        (row.source_kind, row.source_id): row
        for row in rows
        if row.source_kind != CUSTOM_SOURCE_KIND and row.source_id is not None
    }
    return derived, [row for row in rows if row.source_kind == CUSTOM_SOURCE_KIND]


def _in_view(
    item: WorkItemSchema,
    view: WorkItemView,
    user_id: UUID,
    state: WorkItemState | None,
    assignee: str | None,
    holder_id: UUID | None,
) -> bool:
    """Whether a filter shows the task.

    A task is a person's when assigned to them or when they hold its working
    session (``holder_id``). ``UNASSIGNED`` asks only about assignment.
    """
    if state is not None and item.state != state:
        return False
    if assignee == UNASSIGNED and item.assignee_id is not None:
        return False
    people = (item.assignee_id, holder_id)
    if assignee not in (None, UNASSIGNED) and assignee not in map(str, people):
        return False
    if view == 'mine':
        return user_id in people
    return view == 'all' or item.overdue


#: Kinds that lead without a day: decisions waiting on a person and their drafts.
_LEADING_KINDS = frozenset({'approve', 'backorder', 'draft', 'request'})


def _order(item: WorkItemSchema) -> tuple[Any, ...]:
    """Decisions and drafts, then overdue, then by day, then undated.

    Among decisions, a backorder whose stock has arrived goes first, being
    issuable now.
    """
    if item.state == 'done':
        # Latest first; the sources' lists are merged here.
        done_at = item.done_at.timestamp() if item.done_at else 0.0
        return (True, -done_at, item.key)
    return (
        False,
        item.kind not in _LEADING_KINDS,
        item.stock_cover != 'full',
        item.due_date is None,
        item.due_date or date.min,
        item.key,
    )


async def assemble_work_items_async(
    db: AsyncSession,
    org_id: UUID,
    user: UserContextDTO,
    *,
    date_to: date,
    limit: int,
    reach: int | None = None,
    include_done: bool = False,
    done_since: datetime | None = None,
    view: WorkItemView = 'all',
    state: WorkItemState | None = None,
    assignee: str | None = None,
    inbound: list[Document],
    outbound: list[Document],
    stage_updates: dict[UUID, WorkStage],
    backorders: list[Document],
    approvals: list[Document],
    drafts: list[Document],
    requests: list[Document],
    documents_total: int,
    location_ids: list[UUID] | None = None,
    location_epochs: LocationEpochs | None = None,
) -> WorkItemsSection:
    """Every task the reader can see, soonest first.

    The caller has read the documents; other sources are read here. ``limit``
    caps the merged list, ``reach`` (default ``limit``) each source, and
    ``total`` counts all tasks. ``documents_total`` is how many tasks the read
    documents stand for.

    ``view``, ``state`` and ``assignee`` (a user id or ``UNASSIGNED``) filter
    before the cut to ``limit``; ``total`` then counts what passed.
    ``include_done`` lists work of the last day as ``done`` after the open tasks;
    ``done_since`` narrows that to the reader's day. ``location_ids`` (a
    warehouse and its places) narrows putaway and posted tasks, as the caller's
    reads were narrowed. ``location_epochs`` files a posted document where its
    shelf was when done.
    """
    window_start = datetime.now(UTC) - _DONE_WINDOW
    if done_since is not None:
        done_since = max(done_since, window_start)
    elif include_done:
        done_since = window_start
    cover = await backorder_cover_async(db, org_id, backorders)
    tz = await core_api.organizations.timezone_async(db, org_id)
    draft_items = [
        _document_item(
            doc,
            kind='draft',
            date_to=date_to,
            zone=tz,
            next_action='continue_draft',
            scheduled=False,
        )
        for doc in drafts
    ]
    for item in draft_items:
        # The author's: puts it in their *Mine* view without assignment.
        item.assignee_id = user.id
    items = [
        *draft_items,
        *(
            _document_item(
                doc,
                kind='request',
                date_to=date_to,
                zone=tz,
                next_action='open_draft',
                # The day it is needed by, when the asker named one.
                scheduled=doc.scheduled_date is not None,
            )
            for doc in requests
        ),
        *(
            _document_item(
                doc,
                kind='receive',
                date_to=date_to,
                zone=tz,
                stage=stage_updates.get(doc.id),
            )
            for doc in inbound
        ),
        *(
            _document_item(
                doc,
                kind='ship',
                date_to=date_to,
                zone=tz,
                stage=stage_updates.get(doc.id),
            )
            for doc in outbound
        ),
        *(
            _document_item(
                doc,
                kind='backorder',
                date_to=date_to,
                zone=tz,
                next_action='open_draft',
                origin_number=getattr(doc, 'backorder_of_number', None),
                scheduled=False,
                stock_cover=cover.get(doc.id),
            )
            for doc in backorders
        ),
        *(
            _document_item(
                doc,
                kind='approve',
                date_to=date_to,
                zone=tz,
                next_action='review_approval',
                scheduled=False,
            )
            for doc in approvals
        ),
    ]
    provided, provided_total = await _provided_items_async(
        db, org_id, user, date_to=date_to, limit=reach or limit, done_since=done_since
    )
    items += provided
    putaway, putaway_total = await putaway_items_async(
        db, org_id, date_to=date_to, limit=reach or limit, warehouse_ids=location_ids
    )
    items += putaway
    documents_total += putaway_total
    if done_since is not None:
        posted, posted_total = await completed_documents_async(
            db,
            org_id,
            since=done_since,
            limit=reach or limit,
            location_ids=location_ids,
            location_epochs=location_epochs,
        )
        tallies = await line_tallies_async(db, [doc.id for doc in posted])
        items += [
            _document_item(
                doc,
                kind='receive' if dt.is_receipt(doc.type) else 'ship',
                date_to=date_to,
                zone=tz,
                done=True,
                tally=tallies.get(doc.id, (0, 0)),
            )
            for doc in posted
        ]
        documents_total += posted_total

    derived, custom = await _overlays_async(db, org_id, items, done_since=done_since)
    items += [_custom_item(row, date_to) for row in custom]

    member_names = {
        member.id: member.full_name or member.email
        for member in await core_api.users.list_org_members_async(
            db, org_id, include_assistants=True
        )
    }
    for item in items:
        overlay = derived.get((item.source_kind, item.source_id))
        assignee_id = overlay.assignee_id if overlay else item.assignee_id
        item.assignee_id = assignee_id
        item.assignee_name = member_names.get(assignee_id) if assignee_id else None

    items.sort(key=_order)
    if view == 'all' and state is None and assignee is None:
        return WorkItemsSection(
            items=items[:limit],
            total=documents_total + provided_total + len(custom),
        )
    holders = {
        doc_id: stage['stage_holder_id'] for doc_id, stage in stage_updates.items()
    }
    narrowed = [
        item
        for item in items
        if _in_view(item, view, user.id, state, assignee, holders.get(item.source_id))
    ]
    return WorkItemsSection(items=narrowed[:limit], total=len(narrowed))


async def _journal_async(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID,
    action: AuditAction,
    target_id: UUID,
    snapshot: Mapping[str, object],
) -> None:
    """One organization log row: who did what to which task."""
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=action,
        target_type=AuditTargetType.WORK_ITEM,
        target_id=target_id,
        snapshot=dict(snapshot),
    )


async def _assignment_snapshot_async(
    db: AsyncSession,
    org_id: UUID,
    *,
    source_kind: str,
    source_id: UUID,
    assignee_id: UUID | None,
    assignee_name: str | None,
) -> dict[str, object]:
    """What the log keeps of an assignment: the task in words, and the person.

    A document's number or a custom task's title; other modules' tasks keep no
    name. The person's name sits beside the id as its label.
    """
    snapshot: dict[str, Any] = {
        'assignee_id': str(assignee_id or ''),
        'assignee_name': assignee_name or '',
    }
    if source_kind == 'document':
        number = await db.scalar(
            select(Document.number).where(
                Document.id == source_id, Document.organization_id == org_id
            )
        )
        if number:
            snapshot['number'] = number
    elif source_kind == CUSTOM_SOURCE_KIND:
        title = await db.scalar(
            select(WorkItemOverlay.title).where(
                WorkItemOverlay.id == source_id,
                WorkItemOverlay.organization_id == org_id,
            )
        )
        if title:
            snapshot['title'] = title
    return snapshot


def _already_taken_error() -> ConflictException:
    """Refusal of a claim: somebody else took the task first."""
    return ConflictException(
        'WORK_ITEM_TAKEN',
        get_error_message('work_item_taken', get_current_lang()),
    )


async def _claim_unassigned_async(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID,
    *,
    source_kind: str,
    source_id: UUID,
    assignee_id: UUID | None,
) -> None:
    """Give a task to ``assignee_id`` only while nobody else holds it.

    One upsert statement, so two people cannot both win: a conflict its
    condition refuses returns no row, meaning taken. Re-claiming one's own task
    succeeds.
    """
    table = WorkItemOverlay.__table__
    claimed = (
        await db.execute(
            pg_insert(WorkItemOverlay)
            .values(
                organization_id=org_id,
                source_kind=source_kind,
                source_id=source_id,
                assignee_id=assignee_id,
                created_by=user_id,
            )
            .on_conflict_do_update(
                index_elements=['organization_id', 'source_kind', 'source_id'],
                index_where=table.c.source_id.isnot(None),
                set_={'assignee_id': assignee_id},
                where=or_(
                    table.c.assignee_id.is_(None),
                    table.c.assignee_id == assignee_id,
                ),
            )
            .returning(WorkItemOverlay.id)
        )
    ).scalar_one_or_none()
    if claimed is None:
        raise _already_taken_error()


#: Grants a task's next action can need: the warehouse's, the module a count, run
#: or replenishment writes to, or the approver's.
WORK_ITEM_ACTION_GRANTS = (
    'warehouse:write',
    'stock_takes:write',
    'maker:write',
    'purchase_orders:write',
    'approvals:approve',
)


async def assignable_user_ids_async(
    db: AsyncSession, org_id: UUID
) -> dict[str, list[UUID]]:
    """The members holding each grant a task can need, by grant."""
    return {
        permission: sorted(
            await core_api.roles.holders_of_permission_async(
                db, organization_id=org_id, permission=permission
            ),
            key=str,
        )
        for permission in WORK_ITEM_ACTION_GRANTS
    }


async def assign_work_item_async(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID,
    *,
    source_kind: str,
    source_id: UUID,
    assignee_id: UUID | None,
    only_if_unassigned: bool = False,
) -> None:
    """Give a task to a person, or take it back to nobody.

    Custom tasks carry their assignee; others get an overlay row on first use. The
    person must belong to the organization. ``only_if_unassigned`` makes it a
    claim, refused with a conflict if somebody else took it; otherwise
    reassignment is deliberate.
    """
    lang = get_current_lang()
    assignee = (
        await core_api.users.get_async(db, org_id, assignee_id)
        if assignee_id is not None
        else None
    )
    if assignee_id is not None and assignee is None:
        raise NotFoundException('user', lang)
    snapshot = await _assignment_snapshot_async(
        db,
        org_id,
        source_kind=source_kind,
        source_id=source_id,
        assignee_id=assignee_id,
        assignee_name=(assignee.full_name or assignee.email) if assignee else None,
    )
    if source_kind == CUSTOM_SOURCE_KIND:
        if only_if_unassigned:
            # One conditional UPDATE, so the row decides between two claimers.
            claimed = (
                await db.execute(
                    update(WorkItemOverlay)
                    .where(
                        WorkItemOverlay.id == source_id,
                        WorkItemOverlay.organization_id == org_id,
                        WorkItemOverlay.source_kind == CUSTOM_SOURCE_KIND,
                        or_(
                            WorkItemOverlay.assignee_id.is_(None),
                            WorkItemOverlay.assignee_id == assignee_id,
                        ),
                    )
                    .values(assignee_id=assignee_id)
                    .returning(WorkItemOverlay.id)
                )
            ).scalar_one_or_none()
            if claimed is None:
                # Which refusal: no such task, or taken meanwhile.
                await get_custom_item_async(db, org_id, source_id)
                raise _already_taken_error()
        else:
            row = await get_custom_item_async(db, org_id, source_id)
            row.assignee_id = assignee_id
            await db.flush()
        await _journal_async(
            db,
            org_id,
            user_id,
            AuditAction.UPDATE,
            source_id,
            snapshot,
        )
        return
    if only_if_unassigned:
        await _claim_unassigned_async(
            db,
            org_id,
            user_id,
            source_kind=source_kind,
            source_id=source_id,
            assignee_id=assignee_id,
        )
        await _journal_async(
            db,
            org_id,
            user_id,
            AuditAction.UPDATE,
            source_id,
            snapshot,
        )
        return
    existing = (
        await db.execute(
            select(WorkItemOverlay)
            .where(
                WorkItemOverlay.organization_id == org_id,
                WorkItemOverlay.source_kind == source_kind,
                WorkItemOverlay.source_id == source_id,
            )
            .with_for_update()
        )
    ).scalar_one_or_none()
    if existing is not None:
        existing.assignee_id = assignee_id
    else:
        db.add(
            WorkItemOverlay(
                organization_id=org_id,
                source_kind=source_kind,
                source_id=source_id,
                assignee_id=assignee_id,
                created_by=user_id,
            )
        )
    await db.flush()
    if assignee_id is None and source_kind == 'document':
        # An empty sheet's session is in the reader's name; end it, or the card
        # still says they are picking.
        await cancel_empty_session_holding_async(db, org_id, source_id, user_id)
    await _journal_async(
        db,
        org_id,
        user_id,
        AuditAction.UPDATE,
        source_id,
        snapshot,
    )


async def get_custom_item_async(
    db: AsyncSession, org_id: UUID, item_id: UUID
) -> WorkItemOverlay:
    row = (
        await db.execute(
            select(WorkItemOverlay).where(
                WorkItemOverlay.id == item_id,
                WorkItemOverlay.organization_id == org_id,
                WorkItemOverlay.source_kind == CUSTOM_SOURCE_KIND,
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise NotFoundException('work_item', get_current_lang())
    return row


async def create_custom_item_async(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID,
    *,
    title: str,
    assignee_id: UUID | None,
    due_date: date | None,
) -> WorkItemOverlay:
    if (
        assignee_id is not None
        and await core_api.users.get_async(db, org_id, assignee_id) is None
    ):
        raise NotFoundException('user', get_current_lang())
    row = WorkItemOverlay(
        organization_id=org_id,
        source_kind=CUSTOM_SOURCE_KIND,
        title=title,
        assignee_id=assignee_id,
        due_date=due_date,
        created_by=user_id,
    )
    db.add(row)
    await db.flush()
    await _journal_async(
        db,
        org_id,
        user_id,
        AuditAction.CREATE,
        row.id,
        {
            'title': title,
            'assignee_id': str(assignee_id or ''),
            'due_date': due_date.isoformat() if due_date else '',
        },
    )
    return row


async def set_custom_item_done_async(
    db: AsyncSession, org_id: UUID, user_id: UUID, item_id: UUID, *, done: bool
) -> WorkItemOverlay:
    row = await get_custom_item_async(db, org_id, item_id)
    row.done_at = datetime.now(UTC) if done else None
    await db.flush()
    await _journal_async(
        db,
        org_id,
        user_id,
        AuditAction.UPDATE,
        row.id,
        {'title': row.title, 'done': done},
    )
    return row


async def delete_custom_item_async(
    db: AsyncSession, org_id: UUID, user_id: UUID, item_id: UUID
) -> None:
    row = await get_custom_item_async(db, org_id, item_id)
    snapshot = {'title': row.title, 'done': row.done_at is not None}
    await db.delete(row)
    await db.flush()
    await _journal_async(
        db, org_id, user_id, AuditAction.HARD_DELETE, item_id, snapshot
    )
