"""CRUD and query helpers for the stock take router's handlers.

The writers flush and leave the commit to the request, those named
``_and_commit`` too. Core tables are reached through ``core_api`` only.
"""

from datetime import UTC, datetime
from decimal import Decimal
from typing import Any, Final
from uuid import UUID

from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.contracts import (
    AuditAction,
    AuditTargetType,
    ItemCreateDTO,
    ItemDTO,
    UserContextDTO,
)
from app.core.db_utils import acquire_advisory_lock, escape_ilike, paginate_async
from app.core.exceptions import (
    ConflictException,
    NotFoundException,
    ServiceRejectionError,
)
from app.core.module_scope import get_claimed_modules
from app.core.module_sdk import is_open_remainder
from app.core.public_api import core_api
from app.i18n.service import get_current_lang, get_error_message

from ._away import (
    Answer,
    is_new_count,
    out_record_ids_async,
    out_uncounted_async,
    refuse_unanswered,
    settle_async,
    unanswered,
)
from .models import (
    StockTake,
    StockTakeClosedLocation,
    StockTakeCount,
    StockTakeItem,
    StockTakeStatus,
)
from .schemas import (
    COUNTED_QUANTITY_MAX,
    ClosedLocation,
    ShelfClosed,
    StockTakeItemCountUpdate,
    StockTakeStatusUpdate,
    StockTakeUpdate,
)
from .storage_lookup_service import get_storage_tree


class _Unset:
    """A key the payload did not send, as opposed to a ``None`` that clears it.

    The column of such a key is left alone (backend/AGENTS.md §2b).
    """

    __slots__ = ()

    def __repr__(self) -> str:
        return 'UNSET'


UNSET: Final = _Unset()


def sent_or_unset(dto: Any, field: str) -> Any:
    """*dto*'s ``field``, or ``UNSET`` when the payload did not carry the key."""
    return getattr(dto, field) if field in dto.model_fields_set else UNSET


def progress_percent(counted: int, to_count: int) -> float:
    """How far a count of *to_count* rows is, in percent."""
    return counted / to_count * 100 if to_count > 0 else 0.0


def record_counting_pass(
    stock_take_item: StockTakeItem,
    quantity: Decimal | None,
    user_id: UUID | None,
) -> None:
    """Record *quantity* as a new counting pass, or as a correction of the last.

    Only a first count or a requested recount is a new pass. Saving the row
    again fixes a typed number; as a pass of its own it would make every
    double-tapped row read as counted twice and agreed.
    """
    if quantity is None:
        return
    passes = list(stock_take_item.counts)
    if stock_take_item.recount_requested or not passes:
        stock_take_item.counts.append(
            StockTakeCount(
                sequence=len(passes) + 1,
                quantity=quantity,
                counted_by=user_id,
            )
        )
        stock_take_item.recount_requested = False
        return
    latest = passes[-1]
    latest.quantity = quantity
    latest.counted_by = user_id
    latest.counted_at = datetime.now(UTC)


def apply_item_count(
    stock_take_item: StockTakeItem,
    counted_quantity: Decimal | None,
    location_in_storage: str | None | _Unset = UNSET,
    notes: str | None | _Unset = UNSET,
    discrepancy_reason: str | None | _Unset = UNSET,
    tolerance_percent: Decimal | None = None,
    discrepancy_reason_code: str | None | _Unset = UNSET,
    assignee_id: UUID | None | _Unset = UNSET,
    lot_id: UUID | None | _Unset = UNSET,
) -> None:
    """Update counted quantity and derive discrepancy flag. Does NOT commit.

    *tolerance_percent* is a percentage of system_quantity: a difference within
    it is not flagged. The column's ceiling is checked by the writers that own
    the column, not here: ``count_item_and_commit``, its bulk twin and
    ``add_surplus_item``.
    """
    # An absent key is not a decision: the shelf, note and reason already on
    # the row survive a save that did not mention them.
    stock_take_item.counted_quantity = counted_quantity
    if not isinstance(location_in_storage, _Unset):
        stock_take_item.location_in_storage = location_in_storage
    if not isinstance(notes, _Unset):
        stock_take_item.notes = notes
    if not isinstance(discrepancy_reason, _Unset):
        stock_take_item.discrepancy_reason = discrepancy_reason
    if not isinstance(discrepancy_reason_code, _Unset):
        stock_take_item.discrepancy_reason_code = discrepancy_reason_code
    if not isinstance(assignee_id, _Unset):
        stock_take_item.assignee_id = assignee_id
    if not isinstance(lot_id, _Unset):
        stock_take_item.lot_id = lot_id

    stock_take_item.flag_discrepancy(tolerance_percent)


async def get_stock_take_item_or_404(
    db: AsyncSession,
    stock_take_id: UUID,
    item_id: UUID,
    org_id: UUID | None = None,
) -> StockTakeItem:
    """Fetch a StockTakeItem or raise 404; scoped to *org_id* only when given."""
    lang = get_current_lang()
    stmt = (
        select(StockTakeItem)
        .join(StockTake, StockTakeItem.stock_take_id == StockTake.id)
        .where(
            StockTakeItem.id == item_id,
            StockTakeItem.stock_take_id == stock_take_id,
        )
    )
    if org_id is not None:
        stmt = stmt.where(StockTake.organization_id == org_id)
    result = await db.execute(stmt)
    item = result.scalars().first()
    if not item:
        raise NotFoundException('stock_take_item', lang)
    return item


async def list_stock_takes_filtered(
    db: AsyncSession,
    org_id: UUID,
    storage_location_id: UUID | None,
    status_filter: StockTakeStatus | None,
    offset: int,
    limit: int,
) -> tuple[list[dict[str, Any]], int]:
    """One page of stock takes as dicts, with item counts, and the total.

    The counts come from one aggregate over the page, so no lazy relationship
    is touched in async context.
    """
    conditions = [StockTake.organization_id == org_id]
    if storage_location_id:
        conditions.append(StockTake.storage_location_id == storage_location_id)
    if status_filter:
        conditions.append(StockTake.status == status_filter)

    stmt = (
        select(StockTake)
        .options(
            selectinload(StockTake.storage_location),
            # The list names whose count each one is.
            selectinload(StockTake.user),
        )
        .where(*conditions)
        .order_by(StockTake.created_at.desc())
    )
    stock_takes, total = await paginate_async(db, stmt, limit=limit, offset=offset)

    counts: dict[UUID, tuple[int, int, int]] = {}
    if stock_takes:
        agg_rows = await db.execute(
            select(
                StockTakeItem.stock_take_id,
                func.count(StockTakeItem.id),
                func.count(StockTakeItem.counted_quantity),
                func.sum(case((StockTakeItem.is_discrepancy == 1, 1), else_=0)),
            )
            .where(StockTakeItem.stock_take_id.in_([st.id for st in stock_takes]))
            .group_by(StockTakeItem.stock_take_id)
        )
        counts = {
            row[0]: (row[1] or 0, row[2] or 0, row[3] or 0) for row in agg_rows.all()
        }
    out = await out_uncounted_async(db, org_id, stock_takes)

    rows: list[dict[str, Any]] = []
    for st in stock_takes:
        d: dict[str, Any] = {c.key: getattr(st, c.key) for c in st.__table__.columns}
        d['items_count'], d['counted_items_count'], d['discrepancies_count'] = (
            counts.get(st.id, (0, 0, 0))
        )
        # The API says location_id; the column keeps its storage_location name.
        d['location_id'] = d.pop('storage_location_id')
        d['location_name'] = st.storage_location.name if st.storage_location else None
        d['started_by_name'] = st.user.full_name or st.user.email if st.user else None
        d['out_items_count'] = out[st.id]
        d['progress_percent'] = progress_percent(
            d['counted_items_count'], d['items_count'] - out[st.id]
        )
        rows.append(d)
    return rows, total


async def get_stock_take_items_simple(
    db: AsyncSession, stock_take_id: UUID
) -> list[StockTakeItem]:
    """Return all items for a stock take ordered by item name (no filters)."""
    result = await db.execute(
        select(StockTakeItem)
        .where(StockTakeItem.stock_take_id == stock_take_id)
        .order_by(StockTakeItem.item_name.asc())
    )
    return list(result.scalars().all())


async def get_stock_take_items_filtered(
    db: AsyncSession,
    stock_take_id: UUID,
    include_counted: bool | None,
    include_discrepancies: bool | None,
    search: str | None,
    *,
    limit: int,
    offset: int = 0,
) -> tuple[list[StockTakeItem], int]:
    """Return one page of a stock take's items, with the filtered total."""
    conditions = [StockTakeItem.stock_take_id == stock_take_id]
    if include_counted is True:
        conditions.append(StockTakeItem.counted_quantity.isnot(None))
    elif include_counted is False:
        conditions.append(StockTakeItem.counted_quantity.is_(None))
    if include_discrepancies is True:
        conditions.append(StockTakeItem.is_discrepancy == 1)
    if search:
        conditions.append(StockTakeItem.item_name.ilike(f'%{escape_ilike(search)}%'))

    return await paginate_async(
        db,
        select(StockTakeItem)
        .where(*conditions)
        .order_by(StockTakeItem.item_name.asc(), StockTakeItem.id),
        limit=limit,
        offset=offset,
    )


# Read by backend/scripts/export_audit_snapshot_keys.py: every key in the
# journal's `fields` list is one the update schema and the model share.
AUDIT_PAYLOAD_SCHEMA = ('StockTakeUpdate', 'StockTake')


async def update_stock_take_fields(
    db: AsyncSession,
    stock_take: StockTake,
    data: StockTakeUpdate,
    user_id: UUID | None = None,
) -> StockTake:
    """Apply the sent fields, journal their names and flush."""
    changed = sorted(data.model_dump(exclude_unset=True))
    for field, value in data.model_dump(exclude_unset=True).items():
        setattr(stock_take, field, value)
    await core_api.audit_log.log_action_async(
        db,
        organization_id=stock_take.organization_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.STOCK_TAKE,
        target_id=stock_take.id,
        snapshot={
            'name': stock_take.name,
            'fields': changed,
        },
    )
    await db.flush()
    await db.refresh(stock_take)
    return stock_take


async def update_stock_take_status_service(
    db: AsyncSession,
    stock_take: StockTake,
    status_update: StockTakeStatusUpdate,
    *,
    user_id: UUID,
) -> StockTake:
    """Start or abandon a count, refusing any other transition.

    COMPLETED is refused on purpose: only ``finalize_stock_take`` locks the
    row, checks for uncounted rows and the period, and posts the differences.
    Set here, it would close a count with no adjustment written.
    """
    valid_transitions: dict[StockTakeStatus, list[StockTakeStatus]] = {
        StockTakeStatus.DRAFT: [StockTakeStatus.IN_PROGRESS, StockTakeStatus.CANCELLED],
        StockTakeStatus.IN_PROGRESS: [StockTakeStatus.CANCELLED],
        StockTakeStatus.COMPLETED: [],
        StockTakeStatus.CANCELLED: [],
    }
    if status_update.status == StockTakeStatus.COMPLETED:
        raise ServiceRejectionError('stock_take_close_requires_finalize')
    if status_update.status not in valid_transitions.get(stock_take.status, []):
        raise ServiceRejectionError(
            'stock_take_status_unchangeable',
            current=stock_take.status.value,
            new=status_update.status.value,
        )
    old_status = stock_take.status
    stock_take.status = status_update.status
    if status_update.status == StockTakeStatus.CANCELLED:
        stock_take.completed_at = datetime.now(UTC)
        await archive_empty_opened_records(db, stock_take, user_id)
    await core_api.audit_log.log_action_async(
        db,
        organization_id=stock_take.organization_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.STOCK_TAKE,
        target_id=stock_take.id,
        snapshot={
            'name': stock_take.name,
            'old_status': old_status.value,
            'new_status': stock_take.status.value,
        },
    )
    await db.flush()
    await db.refresh(stock_take)
    return stock_take


async def archive_empty_opened_records(
    db: AsyncSession, stock_take: StockTake, user_id: UUID
) -> None:
    """Archive each record this count opened for a find and put nothing on.

    Every way a count ends calls this, so that one which posts no stock leaves
    the counted places as it found them. A record holding stock by then stays,
    whoever put it there.
    """
    org_id = stock_take.organization_id
    marked = await db.scalars(
        select(StockTakeItem.item_id).where(
            StockTakeItem.stock_take_id == stock_take.id,
            StockTakeItem.opened_record.is_(True),
        )
    )
    # A purged record leaves its row without an id.
    opened = [item_id for item_id in marked if item_id is not None]
    if not opened:
        return
    records = await core_api.items.get_many_async(db, org_id, opened)
    # The stock groups first, then the records: the order every writer of more
    # than one group takes.
    await core_api.stock.lock_async(
        db,
        org_id,
        keys=sorted(
            (record.template_id, record.location_id)
            for record in records.values()
            if record.template_id is not None and record.location_id is not None
        ),
    )
    await core_api.items.lock_records_async(db, org_id, list(records))
    user = UserContextDTO(id=user_id, organization_id=org_id)
    for record in (await core_api.items.get_many_async(db, org_id, opened)).values():
        if not record.quantity:
            await core_api.items.soft_delete_async(
                db, org_id, record.id, user, reason='ARCHIVED'
            )


async def delete_stock_take_entity(
    db: AsyncSession, stock_take: StockTake, user_id: UUID
) -> None:
    """Soft-delete stock take — preserves audit trail."""
    stock_take.status = StockTakeStatus.CANCELLED
    stock_take.deleted_at = datetime.now(UTC)
    await archive_empty_opened_records(db, stock_take, user_id)
    # Hidden from the list from here on; the log still says who removed it.
    await core_api.audit_log.log_action_async(
        db,
        organization_id=stock_take.organization_id,
        user_id=user_id,
        action=AuditAction.SOFT_DELETE,
        target_type=AuditTargetType.STOCK_TAKE,
        target_id=stock_take.id,
        snapshot={
            'name': stock_take.name,
            'status': stock_take.status.value,
        },
    )
    await db.flush()


async def refuse_a_count_the_unit_cannot_hold(
    db: AsyncSession,
    stock_take_item: StockTakeItem,
    quantity: Decimal | None,
    organization_id: UUID,
) -> None:
    """Refuse a count finer than its unit's step, such as 2.5 pieces.

    Unchecked, finalization would write it to the shelf as whatever the column
    rounds it to. A record already holding a fraction below one is an opened
    package, and what is left of it may be counted as a fraction; 1.5 pieces
    may not, being an opened record beside a sealed one. A row without a unit
    is legitimate and not checked.
    """
    if quantity is None or stock_take_item.uom_id is None:
        return
    from app.core.public_api import core_api

    await core_api.uoms.validate_quantity_precision_async(
        db,
        stock_take_item.uom_id,
        quantity,
        organization_id,
        allow_open_remainder=is_open_remainder(stock_take_item.system_quantity),
    )


def refuse_a_count_the_column_cannot_hold(quantity: Decimal | None) -> None:
    """Refuse a count above COUNTED_QUANTITY_MAX before the driver overflows.

    The writers that take a caller's count call it (``count_item_and_commit``,
    its bulk twin, ``add_surplus_item``), so a count passed in by code is
    covered as well as one from a request; ``apply_item_count`` does not.
    """
    if quantity is None or quantity <= COUNTED_QUANTITY_MAX:
        return
    raise ServiceRejectionError(
        'counted_quantity_above_ceiling',
        quantity=quantity,
        ceiling=COUNTED_QUANTITY_MAX,
    )


async def refuse_references_of_another_organization(
    db: AsyncSession,
    count_data: StockTakeItemCountUpdate,
    organization_id: UUID,
) -> None:
    """Refuse an assignee or a batch that is not the organization's.

    Both ids come from the request body, and the batch travels on to records
    and movements when the count closes. A foreign id is refused exactly as an
    unknown one.
    """
    if (
        count_data.assignee_id is not None
        and await core_api.users.get_by_id_in_org_async(
            db, count_data.assignee_id, organization_id
        )
        is None
    ):
        raise ServiceRejectionError('user_not_found')
    if (
        count_data.lot_id is not None
        and await core_api.stock.get_lot_detail_async(
            db, organization_id, count_data.lot_id
        )
        is None
    ):
        raise ServiceRejectionError('stock_lot_not_found')


#: Snapshot key -> the row's column, for what a count explains besides the number.
_REMARK_COLUMNS = {
    'discrepancy_code': 'discrepancy_reason_code',
    'discrepancy_reason': 'discrepancy_reason',
    'notes': 'notes',
}


def _remarks_of(stock_take_item: StockTakeItem) -> dict[str, str | None]:
    """The reason, its note and the row's notes, as the journal writes them."""
    remarks: dict[str, str | None] = {}
    for key, column in _REMARK_COLUMNS.items():
        value = getattr(stock_take_item, column)
        remarks[key] = None if value is None else str(value)
    return remarks


def _changed_remarks(
    before: dict[str, str | None], after: dict[str, str | None]
) -> dict[str, str | None]:
    """What a save left different from before, under the journal's keys."""
    return {key: value for key, value in after.items() if value != before[key]}


async def count_item_and_commit(
    db: AsyncSession,
    stock_take_item: StockTakeItem,
    count_data: StockTakeItemCountUpdate,
    tolerance_percent: Decimal | None = None,
    user_id: UUID | None = None,
    *,
    organization_id: UUID,
    stock_take_name: str | None = None,
) -> StockTakeItem:
    """Count one row, journal what the save changed and flush."""
    refuse_a_count_the_column_cannot_hold(count_data.counted_quantity)
    await refuse_a_count_the_unit_cannot_hold(
        db, stock_take_item, count_data.counted_quantity, organization_id
    )
    await refuse_references_of_another_organization(db, count_data, organization_id)
    new_count = is_new_count(stock_take_item, count_data.counted_quantity)
    record_counting_pass(stock_take_item, count_data.counted_quantity, user_id)
    # Read before the count overwrites them: the entry shows what it replaced.
    old_counted = stock_take_item.counted_quantity
    old_remarks = _remarks_of(stock_take_item)
    apply_item_count(
        stock_take_item,
        count_data.counted_quantity,
        location_in_storage=sent_or_unset(count_data, 'shelf_location'),
        notes=sent_or_unset(count_data, 'notes'),
        discrepancy_reason=sent_or_unset(count_data, 'discrepancy_reason'),
        tolerance_percent=tolerance_percent,
        discrepancy_reason_code=sent_or_unset(count_data, 'discrepancy_reason_code'),
        assignee_id=sent_or_unset(count_data, 'assignee_id'),
        lot_id=sent_or_unset(count_data, 'lot_id'),
    )
    await settle_async(
        db,
        organization_id,
        stock_take_item.stock_take_id,
        {stock_take_item.id: Answer(new_count, count_data.held_counted)},
        tolerance_percent,
    )
    # The row and its count are always named; the replaced number, the reason and
    # the notes only when they changed, so a save of a reason alone does not read
    # as a count that went from 3 to 3.
    snapshot: dict[str, Any] = {
        'name': stock_take_name,
        'item_name': stock_take_item.item_name,
        'item_id': str(stock_take_item.item_id) if stock_take_item.item_id else None,
        'counted_quantity': (
            str(count_data.counted_quantity)
            if count_data.counted_quantity is not None
            else None
        ),
    }
    if old_counted != stock_take_item.counted_quantity:
        snapshot['old_counted_quantity'] = (
            str(old_counted) if old_counted is not None else None
        )
    snapshot.update(_changed_remarks(old_remarks, _remarks_of(stock_take_item)))
    await core_api.audit_log.log_action_async(
        db,
        organization_id=organization_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.STOCK_TAKE,
        target_id=stock_take_item.stock_take_id,
        snapshot=snapshot,
    )
    await db.flush()
    await db.refresh(stock_take_item)
    return stock_take_item


async def bulk_count_items_and_commit(
    db: AsyncSession,
    stock_take_id: UUID,
    items_update: list[StockTakeItemCountUpdate],
    tolerance_percent: Decimal | None = None,
    user_id: UUID | None = None,
    *,
    organization_id: UUID,
    stock_take_name: str | None = None,
) -> list[StockTakeItem]:
    """Apply counted quantities to many rows and flush.

    Updates are matched by StockTakeItem.id (their ``item_id`` field), never by
    position: the payload's order need not be the database's.
    """
    result = await db.execute(
        select(StockTakeItem)
        .where(StockTakeItem.stock_take_id == stock_take_id)
        .order_by(StockTakeItem.id)
    )
    by_id = {sti.id: sti for sti in result.scalars().all()}
    updated: list[StockTakeItem] = []
    answers: dict[UUID, Answer] = {}
    for update_data in items_update:
        if update_data.item_id is None:
            raise ServiceRejectionError('stock_take_bulk_item_id_required')
        target = by_id.get(update_data.item_id)
        if target is None:
            raise ServiceRejectionError('stock_take_item_not_found')
        refuse_a_count_the_column_cannot_hold(update_data.counted_quantity)
        await refuse_a_count_the_unit_cannot_hold(
            db, target, update_data.counted_quantity, organization_id
        )
        await refuse_references_of_another_organization(
            db, update_data, organization_id
        )
        answers[target.id] = Answer(
            is_new_count(target, update_data.counted_quantity),
            update_data.held_counted,
        )
        record_counting_pass(target, update_data.counted_quantity, user_id)
        apply_item_count(
            target,
            update_data.counted_quantity,
            location_in_storage=sent_or_unset(update_data, 'shelf_location'),
            notes=sent_or_unset(update_data, 'notes'),
            discrepancy_reason=sent_or_unset(update_data, 'discrepancy_reason'),
            tolerance_percent=tolerance_percent,
            discrepancy_reason_code=sent_or_unset(
                update_data, 'discrepancy_reason_code'
            ),
            assignee_id=sent_or_unset(update_data, 'assignee_id'),
            lot_id=sent_or_unset(update_data, 'lot_id'),
        )
        updated.append(target)
    await settle_async(db, organization_id, stock_take_id, answers, tolerance_percent)
    await core_api.audit_log.log_action_async(
        db,
        organization_id=organization_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.STOCK_TAKE,
        target_id=stock_take_id,
        snapshot={
            'name': stock_take_name,
            'counted_rows': len(updated),
            'bulk': True,
        },
    )
    await db.flush()
    return updated


async def close_location(
    db: AsyncSession,
    stock_take: StockTake,
    location_id: UUID,
    user_id: UUID,
    *,
    held_counted: bool | None = None,
) -> ShelfClosed:
    """Close *location_id*: every row still uncounted there is counted as zero.

    Except an asset that is out: nobody expects to find it here, so its row is
    left as it is. The zero is the closer's own count, so the report shows a
    shortage and finalization posts it. Goods held for a document are part of
    that shortage only if *held_counted* says so: with a row waiting for that
    answer and none given, the close is refused and nothing is written.

    With no row, or every row at zero, the shelf is confirmed empty. The
    closure is kept so the report can say who looked at which shelf; a shelf
    counted further after being closed is closed by the later look. Shelves
    below are not included: each is closed on its own.
    """
    lang = get_current_lang()
    _tree_ids, _family_ids, paths = await get_storage_tree(
        db, stock_take.organization_id, stock_take.storage_location_id
    )
    if location_id not in paths:
        raise ConflictException(
            code='STOCK_TAKE_SHELF_OUTSIDE_LOCATION',
            message=get_error_message(
                'stock_take_shelf_outside_location',
                lang,
                location=paths.get(stock_take.storage_location_id, ''),
            ),
        )
    await acquire_advisory_lock(db, f'stock_take:close:{stock_take.id}:{location_id}')
    rows = (
        (
            await db.execute(
                select(StockTakeItem).where(
                    StockTakeItem.stock_take_id == stock_take.id,
                    StockTakeItem.storage_location_id == location_id,
                )
            )
        )
        .scalars()
        .all()
    )
    uncounted = [row for row in rows if row.counted_quantity is None]
    out = await out_record_ids_async(
        db, stock_take.organization_id, [row.item_id for row in uncounted]
    )
    missing = {row.id for row in uncounted if row.item_id not in out}
    for row in rows:
        if row.id in missing:
            record_counting_pass(row, Decimal('0'), user_id)
            apply_item_count(
                row, Decimal('0'), tolerance_percent=stock_take.tolerance_percent
            )

    async def settle(answers: dict[UUID, Answer]) -> list[StockTakeItem]:
        return await settle_async(
            db,
            stock_take.organization_id,
            stock_take.id,
            answers,
            stock_take.tolerance_percent,
        )

    counted = await settle(
        {
            row.id: Answer(new_count=row.id in missing)
            for row in rows
            if row.counted_quantity is not None
        }
    )
    waiting = unanswered(counted)
    if held_counted is None:
        refuse_unanswered(waiting, 'stock_take_close_held_unanswered')
    else:
        await settle({row.id: Answer(held_counted=held_counted) for row, _ in waiting})
    counted_as_zero = len(missing)

    closure = (
        (
            await db.execute(
                select(StockTakeClosedLocation).where(
                    StockTakeClosedLocation.stock_take_id == stock_take.id,
                    StockTakeClosedLocation.storage_location_id == location_id,
                )
            )
        )
        .scalars()
        .first()
    )
    if closure is None:
        closure = StockTakeClosedLocation(
            stock_take_id=stock_take.id, storage_location_id=location_id
        )
        db.add(closure)
    closure.path = paths[location_id]
    closure.empty = all(
        row.counted_quantity == 0 for row in rows if row.item_id not in out
    )
    closure.closed_by = user_id
    closure.closed_at = datetime.now(UTC)
    # A shelf found empty leaves no number behind; this entry is the trace that
    # somebody looked.
    await core_api.audit_log.log_action_async(
        db,
        organization_id=stock_take.organization_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.STOCK_TAKE,
        target_id=stock_take.id,
        snapshot={
            'name': stock_take.name,
            'location': closure.path,
            'counted_rows': counted_as_zero,
            'closed': True,
        },
    )
    await db.flush()
    await db.refresh(closure)
    return ShelfClosed(
        **ClosedLocation.model_validate(closure).model_dump(),
        counted_as_zero=counted_as_zero,
    )


async def list_closed_locations(
    db: AsyncSession, stock_take_id: UUID
) -> list[ClosedLocation]:
    """The shelves closed in a count, by path, with who closed them."""
    result = await db.execute(
        select(StockTakeClosedLocation)
        .where(StockTakeClosedLocation.stock_take_id == stock_take_id)
        .order_by(StockTakeClosedLocation.path)
    )
    return [ClosedLocation.model_validate(row) for row in result.scalars().all()]


async def add_surplus_item(
    db: AsyncSession,
    stock_take_id: UUID,
    org_id: UUID,
    item_id: UUID,
    counted_quantity: Decimal | None,
    notes: str | None = None,
    *,
    user_id: UUID,
    storage_location_id: UUID | None = None,
) -> StockTakeItem:
    """Add a row for a record the snapshot did not expect here.

    The system may still hold some of it, so the row carries the record's
    quantity: finalization writes the count as an absolute one, and the growth
    cap skips rows whose system quantity is falsy. Without *counted_quantity*
    the row waits for the counter.

    *storage_location_id* is the shelf the counter found the goods on; when the
    record stands elsewhere, the find is recorded where it was made (see
    ``_the_record_on_the_shelf``). A record outside the tree this count covers
    is never counted itself, which would overwrite the quantity it has there:
    its goods are found on the shelf named, else on the counted location. One
    that cannot have a second record is refused until it is moved into the tree.
    """
    if counted_quantity is not None:
        refuse_a_count_the_column_cannot_hold(counted_quantity)
    await acquire_advisory_lock(db, f'stock_take:surplus:{stock_take_id}:{item_id}')
    lang = get_current_lang()

    item = await core_api.items.get_async(db, org_id, item_id)
    if item is None:
        raise NotFoundException('item', lang)
    # An opened package may be counted at the fraction it already holds.
    if item.uom_id is not None and counted_quantity is not None:
        await core_api.uoms.validate_quantity_precision_async(
            db,
            item.uom_id,
            counted_quantity,
            org_id,
            allow_open_remainder=is_open_remainder(item.quantity),
        )

    stock_take = await db.get(StockTake, stock_take_id)
    if stock_take is None or stock_take.organization_id != org_id:
        raise NotFoundException('stock_take', lang)

    tree_ids, _family_ids, paths = await get_storage_tree(
        db, org_id, stock_take.storage_location_id
    )
    # A registered asset is one thing its register keeps, not stock of its card.
    is_an_asset = bool(get_claimed_modules() & set(item.meta_data or {}))
    owns_its_identity = (
        item.template_id is None or bool(item.serial_number) or is_an_asset
    )
    kept_outside = item.location_id not in set(tree_ids)
    if kept_outside and owns_its_identity:
        raise ConflictException(
            code='STOCK_TAKE_ITEM_OUTSIDE_LOCATION',
            message=get_error_message('stock_take_item_outside_location', lang),
        )
    if storage_location_id is not None and storage_location_id not in paths:
        raise ConflictException(
            code='STOCK_TAKE_SHELF_OUTSIDE_LOCATION',
            message=get_error_message(
                'stock_take_shelf_outside_location',
                lang,
                location=paths[stock_take.storage_location_id],
            ),
        )
    if kept_outside and storage_location_id is None:
        storage_location_id = stock_take.storage_location_id
    # The find is counted on the record's own shelf unless the counter stands at
    # another. Then goods with a card are counted onto a record of them there; a
    # unit that owns its identity has no second record, so its row is counted
    # where the counter stands.
    counted_on = item.location_id
    opened_record = False
    if storage_location_id is not None:
        if owns_its_identity:
            counted_on = storage_location_id
        else:
            item, opened_record = await _the_record_on_the_shelf(
                db, stock_take, item, storage_location_id, user_id, paths
            )
            counted_on = item.location_id

    existing = (
        (
            await db.execute(
                select(StockTakeItem).where(
                    StockTakeItem.stock_take_id == stock_take_id,
                    StockTakeItem.item_id == item.id,
                )
            )
        )
        .scalars()
        .first()
    )
    if (
        existing is not None
        and owns_its_identity
        and counted_on is not None
        and existing.storage_location_id != counted_on
    ):
        return await _the_row_counted_where_found(
            db, stock_take, existing, item, counted_on, counted_quantity, paths, user_id
        )
    if existing is not None:
        # Names the existing row, so the counting screen can add this find to it.
        raise ConflictException(
            code='STOCK_TAKE_ITEM_ALREADY_EXISTS',
            message=get_error_message('stock_take_item_already_exists', lang),
            details={'stock_take_item_id': str(existing.id), 'item_id': str(item.id)},
        )

    surplus = StockTakeItem(
        stock_take_id=stock_take_id,
        item_id=item.id,
        item_name=item.name,
        item_brand=getattr(item, 'brand', None),
        uom_id=getattr(item, 'uom_id', None),
        # The batch tells this row from others of the same goods on the shelf.
        lot_id=item.lot_id,
        system_quantity=item.quantity or Decimal('0'),
        notes=notes,
        opened_record=opened_record,
    )
    _count_on(surplus, item, counted_on, counted_quantity, paths)
    db.add(surplus)
    await db.flush()
    await settle_async(
        db,
        org_id,
        stock_take_id,
        {surplus.id: Answer(new_count=True)},
        stock_take.tolerance_percent,
    )
    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.CREATE,
        target_type=AuditTargetType.STOCK_TAKE,
        target_id=stock_take_id,
        snapshot={
            'name': stock_take.name,
            'item_name': surplus.item_name,
            'item_id': str(item.id),
            'counted_quantity': (
                str(counted_quantity) if counted_quantity is not None else None
            ),
            'system_quantity': str(surplus.system_quantity),
            'surplus': True,
        },
    )
    await db.flush()
    await db.refresh(surplus)
    return surplus


def _count_on(
    row: StockTakeItem,
    record: ItemDTO,
    shelf_id: UUID | None,
    counted_quantity: Decimal | None,
    paths: dict[UUID, str],
) -> None:
    """Place *row* on *shelf_id*, and count it there when a number is given.

    A unit counted away from its record's shelf is a discrepancy even when the
    quantity agrees, and the counter explains it as any other difference; back on
    its own shelf it is an ordinary row again. Without a number the row waits for
    the counter, which is not a count of zero.
    """
    at_home = shelf_id == record.location_id
    row.storage_location_id = shelf_id
    row.expected_location_id = None if at_home else record.location_id
    row.location_in_storage = (
        record.shelf_location
        if at_home and record.shelf_location
        else paths.get(shelf_id)
        if shelf_id is not None
        else None
    )
    row.counted_quantity = counted_quantity
    row.is_discrepancy = (
        1
        if counted_quantity is not None
        and (not at_home or counted_quantity != row.system_quantity)
        else 0
    )


async def _the_row_counted_where_found(
    db: AsyncSession,
    stock_take: StockTake,
    row: StockTakeItem,
    record: ItemDTO,
    shelf_id: UUID,
    counted_quantity: Decimal | None,
    paths: dict[UUID, str],
    user_id: UUID | None,
) -> StockTakeItem:
    """Move the row of a unit that owns its identity to the shelf it was found on.

    A serial number is unique, an asset is one thing its register keeps, and
    goods with no card have none to open a second record from, so the unit
    cannot be a surplus on one shelf beside a shortage on another. Its one row
    moves and keeps the record's shelf; closing the count moves the record, and
    the report shows both sides.
    """
    _count_on(row, record, shelf_id, counted_quantity, paths)
    await db.flush()
    await settle_async(
        db,
        stock_take.organization_id,
        stock_take.id,
        {row.id: Answer(new_count=True)},
        stock_take.tolerance_percent,
    )
    await core_api.audit_log.log_action_async(
        db,
        organization_id=stock_take.organization_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.STOCK_TAKE,
        target_id=stock_take.id,
        snapshot={
            'name': stock_take.name,
            'item_name': row.item_name,
            'item_id': str(record.id),
            'counted_quantity': (
                str(counted_quantity) if counted_quantity is not None else None
            ),
            # Where the unit was counted: the journal reads the path.
            'location': paths.get(shelf_id),
        },
    )
    await db.flush()
    await db.refresh(row)
    return row


async def _the_record_on_the_shelf(
    db: AsyncSession,
    stock_take: StockTake,
    record: ItemDTO,
    shelf_id: UUID,
    user_id: UUID,
    paths: dict[UUID, str],
) -> tuple[ItemDTO, bool]:
    """The record of *record*'s goods on the shelf they were found on.

    The flag says that it was opened here, for this find.

    A count is a statement about one shelf. Counted onto the record on the
    expected shelf, the find would move the goods on paper while that shelf
    still shows them. With no record here yet, one is opened holding nothing:
    the count's posting raises it as a surplus, and the other shelf's row
    answers for the shortage when that shelf is counted.

    A record with no card, or with a serial number, never comes here: see
    ``_the_row_counted_where_found``.
    """
    if record.location_id == shelf_id:
        return record, False
    await acquire_advisory_lock(
        db, f'stock_take:shelf:{stock_take.id}:{shelf_id}:{record.template_id}'
    )
    standing = await core_api.items.find_stock_row_async(
        db,
        stock_take.organization_id,
        template_id=record.template_id,
        expiry_date=record.expiry_date,
        storage_location_id=shelf_id,
        lot_id=record.lot_id,
        owner_id=record.owner_id,
    )
    if standing is not None:
        return standing, False
    history = {'reason': 'stock_take_adjustment', 'stock_take_id': str(stock_take.id)}
    opened = await core_api.items.create_async(
        db,
        stock_take.organization_id,
        ItemCreateDTO(
            # Leaves out what names that record alone: its barcode, its shelf
            # code.
            name=record.template_name or record.name,
            template_id=record.template_id,
            category_id=record.category_id,
            location_id=shelf_id,
            quantity=Decimal('0'),
            uom_id=record.uom_id,
            brand=record.brand,
            expiry_date=record.expiry_date,
            purchase_price=record.purchase_price,
            currency=record.currency,
            image_url=record.image_url,
            lot_id=record.lot_id,
            owner_id=record.owner_id,
        ),
        UserContextDTO(id=user_id, organization_id=stock_take.organization_id),
        history_changes=history,
        # Nothing to post: the record holds nothing until the count closes.
        post_the_change=False,
        # The price and its currency are copied from that record.
        currency_carried_from_record=True,
    )
    return opened, True
