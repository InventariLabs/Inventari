# module_writes: StockTake, StockTakeItem
"""Core stock take logic: create, summary, report and finalize.

Other CRUD and query helpers for the router's handlers live in
``_stock_take_crud.py`` and are re-exported here.
"""

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any, Literal, overload
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import (
    AuditAction,
    AuditTargetType,
    CountDifferenceDTO,
    ItemDTO,
    StorageDTO,
    UserContextDTO,
)
from app.core.db_utils import acquire_advisory_lock, get_org_owned_or_404_async
from app.core.deps import require_org
from app.core.exceptions import (
    ConflictException,
    ServiceRejectionError,
    catalogue_refusal,
)
from app.core.module_sdk import effective_expiry
from app.core.public_api import core_api
from app.i18n.service import get_current_lang, get_plural_error_message
from app.modules.warehouse.warehouse_api import warehouse_api

from ._away import (
    current_async,
    is_out,
    out_record_ids_async,
    out_uncounted_async,
    refuse_unanswered,
    settle_every_row_async,
)

# Re-exported for the router.
from ._stock_take_crud import (  # noqa: F401
    _count_on,
    add_surplus_item,
    apply_item_count,
    archive_empty_opened_records,
    bulk_count_items_and_commit,
    close_location,
    count_item_and_commit,
    delete_stock_take_entity,
    get_stock_take_item_or_404,
    get_stock_take_items_filtered,
    get_stock_take_items_simple,
    list_closed_locations,
    list_stock_takes_filtered,
    progress_percent,
    update_stock_take_fields,
    update_stock_take_status_service,
)
from .models import (
    CycleCountSchedule,
    CycleCountScope,
    StockTake,
    StockTakeItem,
    StockTakeStatus,
)
from .schemas import (
    StockTakeComplete,
    StockTakeItemWithDetails,
    StockTakeReport,
)
from .storage_lookup_service import get_storage_tree

# A count above this multiple of the row's system_quantity holds the whole
# posting back (409) until a supervisor sends force_over_cap=True, and is then
# written as counted. It is never clamped: the report would confirm a number
# nobody stored.
_MAX_GROWTH_FACTOR = 5


def _rows_over_tolerance(
    stock_take: StockTake, items: list[StockTakeItem]
) -> list[dict[str, Any]]:
    """Counted rows whose difference is beyond the stock take's tolerance.

    Inside the tolerance a difference is measurement noise and posts itself;
    beyond it the posting waits for somebody who may accept it. With no
    tolerance set, nothing is held back.
    """
    if stock_take.tolerance_percent is None:
        return []
    return [
        {
            'item_id': str(item.item_id),
            'item_name': item.item_name,
            'system_quantity': float(item.system_quantity or 0),
            'counted_quantity': float(item.counted_quantity or 0),
            'reason_code': item.discrepancy_reason_code,
        }
        for item in items
        if item.item_id and item.counted_quantity is not None and item.is_discrepancy
    ]


#: Page size of one read of a place; a place holding more is read page by page.
_RECORDS_PER_READ = 5000


async def records_on(
    db: AsyncSession,
    organization_id: UUID,
    location_id: UUID,
    *,
    category_id: UUID | None = None,
) -> list[ItemDTO]:
    """Every record standing on one place, or those of one category, uncapped."""
    records: list[ItemDTO] = []
    while True:
        page = await core_api.items.list_async(
            db,
            organization_id,
            storage_location_id=location_id,
            category_id=category_id,
            limit=_RECORDS_PER_READ,
            offset=len(records),
        )
        records.extend(page)
        if len(page) < _RECORDS_PER_READ:
            return records


async def _the_shelf_today(
    db: AsyncSession,
    organization_id: UUID,
    stock_take: StockTake,
) -> dict[UUID, ItemDTO]:
    """Every record standing in the counted tree right now, by id.

    The staleness guard and the shelf totals both read from it. A record that
    has left the tree is absent: its row is not the shelf's to settle.
    """
    tree_ids, _family_ids, _paths = await get_storage_tree(
        db, organization_id, stock_take.storage_location_id
    )
    standing: dict[UUID, ItemDTO] = {}
    for location_id in tree_ids:
        for item in await records_on(db, organization_id, location_id):
            standing[item.id] = item
    return standing


async def _rows_whose_stock_moved(
    db: AsyncSession,
    organization_id: UUID,
    stock_take: StockTake,
    items: list[StockTakeItem],
    standing: dict[UUID, ItemDTO],
) -> list[dict[str, Any]]:
    """Counted rows whose snapshot differs from what their place holds.

    The posting writes an absolute quantity, so it would overwrite any movement
    made since the snapshot. Such a row is marked for a recount against today's
    quantity; against the frozen one it would be refused for ever. Posting a
    delta instead would give a state nobody observed, which can go below zero.

    A record moved whole keeps its quantity and still makes the row stale. Out
    of the counted tree, its place holds none of it. Within the tree the row
    follows it, because the number was counted on a shelf the record has left.
    """
    _tree_ids, _family_ids, paths = await get_storage_tree(
        db, organization_id, stock_take.storage_location_id
    )
    moved: list[dict[str, Any]] = []
    for row in items:
        if not row.item_id or row.counted_quantity is None:
            continue
        record = standing.get(row.item_id)
        now = (record.quantity if record else None) or Decimal('0')
        stale = now != (row.system_quantity or Decimal('0'))
        # Where the books had the record when the row was counted.
        booked_on = row.expected_location_id or row.storage_location_id
        if record is None:
            if stale:
                row.expected_location_id = None
                row.away, row.away_quantity = None, Decimal('0')
        elif booked_on is not None and record.location_id != booked_on:
            # Moved to the very shelf its unit was counted on, the record only
            # caught up with the count, which stands.
            stale = stale or record.location_id != row.storage_location_id
            _count_on(row, record, record.location_id, row.counted_quantity, paths)
            row.flag_discrepancy(stock_take.tolerance_percent)
        if not stale:
            continue
        moved.append(
            {
                'item_id': str(row.item_id),
                'item_name': row.item_name,
                'counted_against': str(row.system_quantity),
                'system_quantity': str(now),
            }
        )
        row.system_quantity = now
        row.recount_requested = True
    return moved


async def _refuse_if_the_stock_moved(
    db: AsyncSession,
    organization_id: UUID,
    stock_take: StockTake,
    items: list[StockTakeItem],
    standing: dict[UUID, ItemDTO],
) -> None:
    """Send stale rows back to be counted again, and say so."""
    moved = await _rows_whose_stock_moved(
        db, organization_id, stock_take, items, standing
    )
    if not moved:
        return
    # The recount marks must outlive the refusal, and a raise rolls the request
    # back, so ``complete_stock_take`` returns the 409 instead. Nothing has been
    # posted at this line: that commit writes the marks and nothing else.
    await db.flush()
    raise ConflictException(
        code='STOCK_TAKE_STOCK_MOVED',
        message=get_plural_error_message(
            'stock_take_stock_moved',
            len(moved),
            get_current_lang(),
            count=len(moved),
        ),
        details={'moved_items': moved},
    )


def _to_post(
    items: list[StockTakeItem], standing: dict[UUID, ItemDTO]
) -> list[tuple[StockTakeItem, ItemDTO]]:
    """The counted rows the posting may write, each with its record.

    A record standing outside the counted places is not the count's to change.
    """
    return [
        (row, standing[row.item_id])
        for row in items
        if row.counted_quantity is not None and row.item_id in standing
    ]


def _refuse_goods_recorded_elsewhere(
    items: list[StockTakeItem], standing: dict[UUID, ItemDTO]
) -> None:
    """Stop when goods were counted here whose record stands outside the count.

    Posting would change the other place, and passing over the row would lose
    what the counter saw, so somebody has to say which of the two is right.
    """
    elsewhere = [
        row
        for row in items
        if row.item_id and row.item_id not in standing and row.accounted_quantity
    ]
    if not elsewhere:
        return
    raise ConflictException(
        code='STOCK_TAKE_COUNTED_GOODS_ELSEWHERE',
        message=get_plural_error_message(
            'stock_take_counted_goods_elsewhere',
            len(elsewhere),
            get_current_lang(),
            count=len(elsewhere),
            names=', '.join(row.item_name for row in elsewhere),
        ),
        details={
            'elsewhere_items': [
                {
                    'item_id': str(row.item_id),
                    'item_name': row.item_name,
                    'counted_quantity': str(row.counted_quantity),
                }
                for row in elsewhere
            ]
        },
    )


async def _the_list_claims_every_record(
    db: AsyncSession, stock_take: StockTake
) -> tuple[bool, UUID | None]:
    """Whether every record of the counted places needs a row, and in which category.

    In a count opened by hand, a record without a row appeared after the count
    opened. A scheduled count may cover one category or a sample; the rest of
    the place is outside it and must not be reported as missing.
    """
    if stock_take.schedule_id is None:
        return True, None
    schedule = await db.get(CycleCountSchedule, stock_take.schedule_id)
    if schedule is None:
        return True, None
    if schedule.sample_size:
        return False, None
    if schedule.scope == CycleCountScope.CATEGORY:
        category_id = (schedule.scope_filter or {}).get('category_id')
        if category_id:
            return True, UUID(str(category_id))
    return True, None


async def _records_outside_the_list(
    db: AsyncSession,
    organization_id: UUID,
    stock_take: StockTake,
    items: list[StockTakeItem],
    standing: dict[UUID, ItemDTO],
) -> list[dict[str, Any]]:
    """The records standing in the counted places that the list does not hold.

    The close writes only the counted rows, so a record that appeared while the
    count was open stays beside them, and a batch that grew mid-count is booked
    twice. Each is named with its batch and quantity, so the counter can add it.
    """
    every_record, category_id = await _the_list_claims_every_record(db, stock_take)
    if not every_record:
        return []
    listed = {row.item_id for row in items if row.item_id is not None}
    outside = sorted(
        (
            record
            for record in standing.values()
            if record.id not in listed
            and (category_id is None or record.category_id == category_id)
        ),
        key=lambda record: (
            record.shelf_location or '',
            record.name,
            str(record.id),
        ),
    )
    if not outside:
        return []
    batches = {
        lot.id: lot.name
        for lot in await core_api.stock.get_lots_by_ids_async(
            db,
            organization_id,
            [
                record.lot_id
                for record in outside
                if record.lot_id is not None and record.template_id is not None
            ],
        )
    }
    return [
        {
            'item_id': str(record.id),
            'item_name': record.name,
            'batch': batches.get(record.lot_id) if record.lot_id else None,
            'quantity': str(record.quantity or Decimal('0')),
            'uom_symbol': record.uom_symbol,
            'uom_rounding': str(record.uom.rounding) if record.uom else None,
            'location': record.shelf_location or record.location_name,
        }
        for record in outside
    ]


async def _refuse_if_records_stand_outside_the_list(
    db: AsyncSession,
    organization_id: UUID,
    stock_take: StockTake,
    items: list[StockTakeItem],
    standing: dict[UUID, ItemDTO],
) -> None:
    """Name every record of the counted places that has no row, and stop."""
    outside = await _records_outside_the_list(
        db, organization_id, stock_take, items, standing
    )
    if not outside:
        return
    raise ConflictException(
        code='STOCK_TAKE_RECORDS_OUTSIDE_LIST',
        message=get_plural_error_message(
            'stock_take_records_outside_list',
            len(outside),
            get_current_lang(),
            count=len(outside),
        ),
        details={'outside_items': outside},
    )


async def _release_what_the_shelf_no_longer_covers(
    db: AsyncSession,
    organization_id: UUID,
    template_id: UUID | None,
    location_id: UUID | None,
    leaving_quantity: Decimal,
) -> None:
    """Release the holds a counted shelf has too little stock left to cover.

    *leaving_quantity* is the whole shelf's loss, not one record's: a shelf
    counted down from ten to eight still covers a hold of six.
    """
    if leaving_quantity <= 0 or template_id is None or location_id is None:
        return
    await core_api.stock.release_unbacked_async(
        db, organization_id, template_id, location_id, leaving_quantity
    )


@dataclass(frozen=True)
class _ShelfPosting:
    """What one shelf's records held before the count, and what they hold after.

    ``counted_total`` takes the counter's number for each counted row and the
    record's own for the rest, so a count neither wipes nor invents stock nobody
    looked at. ``held_total`` is summed from the records, because they are the
    state. Movements and cost layers are posted per record, not from here: this
    sizes the holds to release and names the groups to lock.
    """

    template_id: UUID
    location_id: UUID
    counted_total: Decimal
    held_total: Decimal

    @property
    def leaving_quantity(self) -> Decimal:
        """What the shelf is losing — what its holds have to give way to."""
        return max(Decimal('0'), self.held_total - self.counted_total)


def _shelf_postings(
    items: list[StockTakeItem],
    standing: dict[UUID, ItemDTO],
) -> list[_ShelfPosting]:
    """Totals before and after the count for every shelf it touched.

    Before is the sum of the records; after puts the counter's number in place of
    each counted record. The movement ledger is never read: each counted record
    posts its own delta there, so a mismatch it already carries is neither cured
    nor widened, and reconciliation still shows it. A shelf with no counted row
    is left out, since nobody looked at it.
    """
    held: dict[tuple[UUID, UUID], Decimal] = {}
    for item in standing.values():
        if item.template_id is None or item.location_id is None:
            continue
        key = (item.template_id, item.location_id)
        held[key] = held.get(key, Decimal('0')) + (item.quantity or Decimal('0'))

    counted: dict[tuple[UUID, UUID], Decimal] = dict(held)
    touched: set[tuple[UUID, UUID]] = set()
    for row in items:
        if row.item_id is None or row.counted_quantity is None:
            continue
        where_it_stands = standing.get(row.item_id)
        if (
            where_it_stands is None
            or where_it_stands.template_id is None
            or where_it_stands.location_id is None
        ):
            continue
        key = (where_it_stands.template_id, where_it_stands.location_id)
        here = (
            # A unit counted on another shelf leaves this one entirely
            # and stands there with what was counted.
            (where_it_stands.template_id, row.storage_location_id)
            if row.expected_location_id is not None
            and row.storage_location_id is not None
            else key
        )
        counted[key] = counted.get(key, Decimal('0')) - (
            where_it_stands.quantity or Decimal('0')
        )
        counted[here] = counted.get(here, Decimal('0')) + Decimal(
            str(row.accounted_quantity)
        )
        touched.update((key, here))

    return [
        _ShelfPosting(
            template_id=key[0],
            location_id=key[1],
            counted_total=counted[key],
            held_total=held.get(key, Decimal('0')),
        )
        for key in sorted(touched)
    ]


def _rows_over_cap(items: list[StockTakeItem]) -> list[dict[str, Any]]:
    """Counted rows that would grow an item beyond ``_MAX_GROWTH_FACTOR``.

    A system quantity of zero is no baseline to multiply, so it is exempt.
    """
    over_cap: list[dict[str, Any]] = []
    for item in items:
        if not item.item_id or item.counted_quantity is None:
            continue
        if not item.system_quantity:
            continue
        cap = Decimal(str(_MAX_GROWTH_FACTOR)) * Decimal(str(item.system_quantity))
        if Decimal(str(item.accounted_quantity)) > cap:
            over_cap.append(
                {
                    'item_id': str(item.item_id),
                    'item_name': item.item_name,
                    'system_quantity': float(item.system_quantity),
                    'counted_quantity': float(item.counted_quantity),
                    'cap': float(cap),
                }
            )
    return over_cap


@overload
async def get_stock_take_or_404(
    stock_take_id: UUID,
    current_user: UserContextDTO,
    db: AsyncSession,
    *,
    with_storage: Literal[False] = False,
) -> StockTake: ...


@overload
async def get_stock_take_or_404(
    stock_take_id: UUID,
    current_user: UserContextDTO,
    db: AsyncSession,
    *,
    with_storage: Literal[True],
) -> tuple[StockTake, StorageDTO | None]: ...


async def get_stock_take_or_404(
    stock_take_id: UUID,
    current_user: UserContextDTO,
    db: AsyncSession,
    *,
    with_storage: bool = False,
) -> StockTake | tuple[StockTake, StorageDTO | None]:
    """Fetch a StockTake belonging to the user's org, or raise 404.

    ``with_storage=True`` also returns the location, because lazy-loading it
    from the ORM relationship fails under async sessions.
    """
    lang = get_current_lang()
    stock_take = await get_org_owned_or_404_async(
        db,
        StockTake,
        stock_take_id,
        require_org(current_user),
        resource='stock_take',
        lang=lang,
    )
    if not with_storage:
        return stock_take
    storage_dto = await core_api.locations.get_with_type_async(
        db, require_org(current_user), stock_take.storage_location_id
    )
    return stock_take, storage_dto


async def claim_location_for_counting(
    db: AsyncSession,
    org_id: UUID,
    storage_location_id: UUID,
) -> tuple[list[UUID], list[UUID], dict[UUID, str]]:
    """Lock the location's family, or refuse when a count is open anywhere in it.

    A count covers the location and every descendant, and two counts over one
    shelf would post two sets of corrections, so manual and scheduled counts
    both claim here. The locks are taken in one order, to avoid deadlocks.

    Returns the tree to snapshot, as ``get_storage_tree`` does.
    """
    tree_ids, family_ids, location_paths = await get_storage_tree(
        db, org_id, storage_location_id
    )
    if not tree_ids:
        raise ServiceRejectionError('storage_not_found')

    for location_id in sorted(family_ids, key=str):
        await acquire_advisory_lock(db, f'stock_take:create:{location_id}')

    result = await db.execute(
        select(StockTake).where(
            StockTake.organization_id == org_id,
            StockTake.storage_location_id.in_(family_ids),
            StockTake.status == StockTakeStatus.IN_PROGRESS,
        )
    )
    if result.scalars().first():
        raise ServiceRejectionError('stock_take_active_for_location')
    return tree_ids, family_ids, location_paths


async def create_stock_take_from_storage(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID,
    storage_location_id: UUID,
    name: str,
    description: str | None,
    notes: str | None,
    blind_mode: bool = False,
    tolerance_percent: Decimal | None = None,
    require_full_count: bool = True,
) -> StockTake:
    """Open a count of the location and every descendant, one row per record.

    Raises if a count is already open anywhere in that tree (see
    ``claim_location_for_counting``).

    The snapshot must read ``Item.quantity``, because the staleness guard
    re-reads that number and the posting writes it. Taken from another source,
    the variance a counter explains would not be the gap the correction closes.
    The (template, location) group cannot serve either: several records can sit
    behind one, so it has no figure for a single row.
    """
    tree_ids, family_ids, location_paths = await claim_location_for_counting(
        db, org_id, storage_location_id
    )

    snapshot_entries: list[tuple[Any, str]] = []
    for location_id in tree_ids:
        for item in await records_on(db, org_id, location_id):
            snapshot_entries.append((item, location_paths[location_id]))

    stock_take = StockTake(
        user_id=user_id,
        organization_id=org_id,
        storage_location_id=storage_location_id,
        name=name,
        description=description,
        notes=notes,
        blind_mode=blind_mode,
        tolerance_percent=tolerance_percent,
        require_full_count=require_full_count,
        status=StockTakeStatus.IN_PROGRESS,
    )
    db.add(stock_take)
    await db.flush()

    for item, location_path in snapshot_entries:
        db.add(
            StockTakeItem(
                stock_take_id=stock_take.id,
                item_id=item.id,
                item_name=item.name,
                item_brand=item.brand,
                uom_id=item.uom_id,
                # The batch the list expects, and the one the posting corrects.
                lot_id=item.lot_id,
                system_quantity=item.quantity,
                storage_location_id=item.location_id,
                location_in_storage=item.shelf_location or location_path,
            )
        )

    await core_api.audit_log.log_action_async(
        db,
        organization_id=org_id,
        user_id=user_id,
        action=AuditAction.CREATE,
        target_type=AuditTargetType.STOCK_TAKE,
        target_id=stock_take.id,
        snapshot={
            'name': stock_take.name,
            'storage_location_id': str(storage_location_id),
            'items_count': len(snapshot_entries),
        },
    )
    await db.flush()
    await db.refresh(stock_take)
    return stock_take


def _out_uncounted(
    items: Iterable[StockTakeItem | StockTakeItemWithDetails],
) -> int:
    return sum(1 for item in items if item.counted_quantity is None and is_out(item))


async def calculate_stock_take_summary(
    stock_take: StockTake,
    db: AsyncSession,
    shown: Sequence[StockTakeItemWithDetails] | None = None,
) -> dict[str, Any]:
    """Count items, counted items, differing rows and progress percent.

    An asset that is out and was not counted is a row, and nothing to wait
    for: progress leaves it out. *shown* are the count's rows with what is away
    on them, when the caller has read them already.

    ``discrepancies_count`` is every counted row that differs from the system,
    tolerated or not: the N the completion dialog names, which the list card
    and the report tile must agree with. ``is_discrepancy`` means "beyond the
    tolerance, somebody must say why" and must not be read as "differs".
    """
    result = await db.execute(
        select(
            func.count().label('items_count'),
            func.count()
            .filter(StockTakeItem.counted_quantity.isnot(None))
            .label('counted_items_count'),
            func.count()
            .filter(
                StockTakeItem.counted_quantity.isnot(None),
                StockTakeItem.system_quantity.isnot(None),
                StockTakeItem.counted_quantity + StockTakeItem.away_quantity
                != StockTakeItem.system_quantity,
            )
            .label('discrepancies_count'),
        )
        .select_from(StockTakeItem)
        .where(StockTakeItem.stock_take_id == stock_take.id)
    )
    row = result.one()
    items_count = row.items_count or 0
    counted_items_count = row.counted_items_count or 0
    discrepancies_count = row.discrepancies_count or 0

    if shown is not None:
        out_items_count = _out_uncounted(shown)
    else:
        out = await out_uncounted_async(db, stock_take.organization_id, [stock_take])
        out_items_count = out[stock_take.id]
    return {
        'items_count': items_count,
        'out_items_count': out_items_count,
        'counted_items_count': counted_items_count,
        'discrepancies_count': discrepancies_count,
        'progress_percent': progress_percent(
            counted_items_count, items_count - out_items_count
        ),
    }


def calculate_discrepancy_stats(
    items: Sequence[StockTakeItem | StockTakeItemWithDetails],
) -> dict[str, int]:
    """Report statistics over a list of rows.

    A perfect match is counted equal to system, exactly, and never read from
    ``is_discrepancy``, which only marks differences beyond the tolerance. A
    row that differs inside it (2.1 counted against 2.3 at 10%) goes to
    ``tolerated_differences``, so it stays visible.
    """
    differences = [(item.difference, item.is_discrepancy) for item in items]
    perfect_matches = sum(1 for difference, _ in differences if difference == 0)
    overstock = sum(
        1
        for difference, flagged in differences
        if flagged == 1 and difference is not None and difference > 0
    )
    understock = sum(
        1
        for difference, flagged in differences
        if flagged == 1 and difference is not None and difference < 0
    )
    tolerated_differences = sum(
        1 for difference, flagged in differences if flagged == 0 and difference
    )
    # An asset that is out was not there to be counted.
    not_counted = sum(
        1 for item in items if item.counted_quantity is None
    ) - _out_uncounted(items)
    return {
        'perfect_matches': perfect_matches,
        'overstock': overstock,
        'understock': understock,
        'tolerated_differences': tolerated_differences,
        'not_counted': not_counted,
    }


async def _started_by_name(db: AsyncSession, stock_take: StockTake) -> str | None:
    user = await core_api.users.get_async(
        db, stock_take.organization_id, stock_take.user_id
    )
    if user is None:
        return None
    return user.full_name or user.email


async def _with_record_marks(
    db: AsyncSession,
    stock_take: StockTake,
    rows: list[StockTakeItemWithDetails],
) -> list[StockTakeItemWithDetails]:
    """Give each row the expiry and the add moment of the record it counts.

    The counting screen tells two rows of one product on one shelf apart by
    these. The counted tree is read in one query per location; a record that has
    left it, by id.
    """
    wanted = {row.item_id for row in rows if row.item_id is not None}
    if not wanted:
        return rows
    records = await _the_shelf_today(db, stock_take.organization_id, stock_take)
    for item_id in wanted - records.keys():
        record = await core_api.items.get_any_async(
            db, stock_take.organization_id, item_id
        )
        if record is not None:
            records[item_id] = record
    marked: list[StockTakeItemWithDetails] = []
    for row in rows:
        record = records.get(row.item_id) if row.item_id is not None else None
        if record is None:
            marked.append(row)
            continue
        marked.append(
            row.model_copy(
                update={
                    'expiry_date': effective_expiry(
                        record.expiry_date, record.meta_data
                    ),
                    'record_added_at': record.created_at,
                }
            )
        )
    return marked


async def _as_reported(
    db: AsyncSession, stock_take: StockTake, items: list[StockTakeItem]
) -> list[StockTakeItemWithDetails]:
    """The count's rows as the report states them: shelf by shelf.

    A unit counted away from its record's shelf is one row reported twice: none
    of it where it was expected (a shortage), all of it where it was found (a
    surplus).
    """
    rows = await _with_record_marks(
        db,
        stock_take,
        [StockTakeItemWithDetails.model_validate(item) for item in items],
    )
    if all(row.expected_location_id is None for row in rows):
        return rows
    _tree_ids, _family_ids, paths = await get_storage_tree(
        db, stock_take.organization_id, stock_take.storage_location_id
    )
    reported: list[StockTakeItemWithDetails] = []
    for row in rows:
        if row.expected_location_id is None or row.counted_quantity is None:
            reported.append(row)
            continue
        expected = row.system_quantity or Decimal('0')
        reported.append(
            row.model_copy(
                update={
                    'location_id': row.expected_location_id,
                    'shelf_location': paths.get(row.expected_location_id),
                    'counted_quantity': Decimal('0'),
                    'difference': -expected,
                }
            )
        )
        reported.append(
            row.model_copy(
                update={
                    'expected_location_id': None,
                    'system_quantity': Decimal('0'),
                    'difference': row.counted_quantity,
                }
            )
        )
    return reported


def _difference_of(item: StockTakeItem, record: ItemDTO) -> CountDifferenceDTO:
    """A counted row's difference, as the adjustment document's line states it.

    *record* is the row's item where it stands now. The line names the location
    the posting corrects: the shelf a unit was found on, else the one its record
    stands on.
    """
    assert item.item_id is not None and item.accounted_quantity is not None
    return CountDifferenceDTO(
        item_id=item.item_id,
        location_id=(
            item.storage_location_id
            if item.expected_location_id is not None
            else record.location_id
        ),
        product_template_id=record.template_id,
        name=item.item_name,
        quantity_delta=item.accounted_quantity - (item.system_quantity or Decimal('0')),
        uom_id=item.uom_id,
        batch_number=item.lot.name if item.lot is not None else None,
        expiry_date=record.expiry_date,
        # The picked reason travels as its code in meta_data, so this module's
        # line slot can name it in the reader's language.
        notes=' — '.join(part for part in (item.discrepancy_reason, item.notes) if part)
        or None,
        meta_data=(
            {
                'stock_takes': {
                    'discrepancy_reason_code': item.discrepancy_reason_code,
                }
            }
            if item.discrepancy_reason_code
            else None
        ),
    )


async def _post_the_differences(
    db: AsyncSession,
    organization_id: UUID,
    user_id: UUID,
    stock_take: StockTake,
    items: list[StockTakeItem],
    standing: dict[UUID, ItemDTO],
) -> tuple[str, UUID]:
    """Send what the count is about to change to the register as one document.

    Written in the posting's transaction, before the stock moves. It records
    the change and posts nothing itself; a count that changes nothing leaves
    none.

    Returns the reference the posting's movements carry: the document when
    there is one, else the count itself.
    """
    differences = [
        _difference_of(item, record)
        for item, record in _to_post(items, standing)
        if item.accounted_quantity != item.system_quantity
    ]
    recorded = await warehouse_api.record_count_differences_async(
        db,
        organization_id,
        user_id,
        location_id=stock_take.storage_location_id,
        differences=differences,
        reference=f'stock_take:{stock_take.id}',
        notes=stock_take.name,
    )
    if recorded is None:
        return 'adjustment', stock_take.id
    stock_take.adjustment_document_id = recorded[0]
    return 'document', recorded[0]


async def _adjustment_number(db: AsyncSession, stock_take: StockTake) -> str | None:
    """The number of the document this count's differences posted as, if any."""
    if stock_take.adjustment_document_id is None:
        return None
    summaries = await warehouse_api.get_target_summaries_by_ids_async(
        db, stock_take.organization_id, [stock_take.adjustment_document_id]
    )
    summary = summaries.get(stock_take.adjustment_document_id)
    return summary.number if summary is not None else None


async def build_stock_take_report(
    db: AsyncSession, stock_take: StockTake, storage_dto: StorageDTO | None = None
) -> StockTakeReport:
    """Build a stock take's report from its stored rows, whatever its status."""
    items = await _rows_of(db, stock_take)
    summary = await calculate_stock_take_summary(stock_take, db)
    return await _report_of(
        db, stock_take, items, storage_dto, discrepancies=summary['discrepancies_count']
    )


async def _rows_of(db: AsyncSession, stock_take: StockTake) -> list[StockTakeItem]:
    """The rows of the count, as they are stored."""
    result = await db.execute(
        select(StockTakeItem).where(StockTakeItem.stock_take_id == stock_take.id)
    )
    return list(result.scalars().all())


async def _report_of(
    db: AsyncSession,
    stock_take: StockTake,
    items: list[StockTakeItem],
    storage_dto: StorageDTO | None,
    *,
    discrepancies: int,
) -> StockTakeReport:
    """The report over *items*, the count's stored rows.

    *discrepancies* is the caller's to state: a closing count names the rows it
    overwrote, a report read later the rows that differ, and the two part when a
    count is closed without posting.
    """
    reported = await _as_reported(db, stock_take, items)
    stats = calculate_discrepancy_stats(reported)
    # Rows somebody actually counted: a partial count must not read as
    # complete above "three not counted".
    counted_items = sum(1 for item in items if item.counted_quantity is not None)
    return StockTakeReport(
        stock_take_id=stock_take.id,
        stock_take_name=stock_take.name,
        location_name=storage_dto.name if storage_dto else '',
        status=stock_take.status,
        started_at=stock_take.started_at,
        completed_at=stock_take.completed_at,
        started_by_name=await _started_by_name(db, stock_take),
        total_items=len(items),
        counted_items=counted_items,
        discrepancies=discrepancies,
        progress_percent=progress_percent(
            counted_items, len(items) - _out_uncounted(reported)
        ),
        perfect_matches=stats['perfect_matches'],
        overstock=stats['overstock'],
        understock=stats['understock'],
        tolerated_differences=stats['tolerated_differences'],
        not_counted=stats['not_counted'],
        all_items=reported,
        discrepancy_items=[item for item in reported if item.is_discrepancy == 1],
        tolerated_items=[
            item for item in reported if item.is_discrepancy == 0 and item.difference
        ],
        closed_locations=await list_closed_locations(db, stock_take.id),
        adjustment_document_id=stock_take.adjustment_document_id,
        adjustment_document_number=await _adjustment_number(db, stock_take),
    )


async def _refuse_an_incomplete_count(
    db: AsyncSession,
    organization_id: UUID,
    stock_take: StockTake,
    items: list[StockTakeItem],
) -> None:
    """Keep a count that asks for every row open over the rows nobody counted.

    Partial and cycle counts have the flag off and close with rows uncounted.
    An asset that is out is not waiting to be counted.
    """
    uncounted = [row for row in items if row.counted_quantity is None]
    if not stock_take.require_full_count or not uncounted:
        return
    out = await out_record_ids_async(
        db, organization_id, [row.item_id for row in uncounted]
    )
    missing = [row for row in uncounted if row.item_id not in out]
    if missing:
        raise catalogue_refusal(
            'stock_take_uncounted_items', plural=len(missing), count=len(missing)
        )


async def _refuse_held_goods_nobody_answered_for(
    db: AsyncSession,
    organization_id: UUID,
    stock_take: StockTake,
    items: list[StockTakeItem],
) -> None:
    """A shortage on held goods waits for the answer."""
    refuse_unanswered(
        await settle_every_row_async(
            db, organization_id, items, stock_take.tolerance_percent
        ),
        'stock_take_held_unanswered',
    )


async def with_current_away(
    db: AsyncSession,
    stock_take: StockTake,
    rows: list[StockTakeItem],
    shown: list[StockTakeItemWithDetails],
) -> list[StockTakeItemWithDetails]:
    """*shown* with what is away as things stand now, while the count is open.

    A pick made or a document confirmed after a row was counted changes what
    the screen has to say and ask. A closed count keeps what it closed with.
    """
    if stock_take.status != StockTakeStatus.IN_PROGRESS:
        return shown
    records = await core_api.items.get_many_async(
        db, stock_take.organization_id, [r.item_id for r in rows if r.item_id]
    )
    current = await current_async(db, stock_take.organization_id, rows, records)
    return [row.model_copy(update={'away': current.get(row.id)}) for row in shown]


async def _refuse_a_count_that_cannot_be_posted(
    db: AsyncSession,
    organization_id: UUID,
    locked_stock_take: StockTake,
    complete_data: StockTakeComplete,
    items: list[StockTakeItem],
) -> tuple[dict[UUID, ItemDTO], int, int]:
    """Raise for every reason a count cannot be posted, before stock is written.

    It writes the recount marks of stale rows, and what is away from the
    shelves. The order matters: the period, rows awaiting a recount, stale rows,
    held goods nobody answered for, goods whose record stands elsewhere, and only
    then each difference's reason, the tolerance and the cap. Returns the shelf
    as it stands today, and how many rows were accepted past the tolerance and
    past the cap, for the audit entry.
    """
    # The quantity writes check the period again; asking here gives the 409
    # before any of them. The day is the organization's, not the server's: it
    # decides which month the count falls in.
    await core_api.periods.check_not_closed_async(
        db,
        organization_id,
        await core_api.organizations.today_async(db, organization_id),
    )
    # Posting a row sent back for a recount would put the doubted number in
    # stock and make the recount pointless.
    awaiting = [
        {'item_id': str(item.item_id), 'item_name': item.item_name}
        for item in items
        if item.recount_requested
    ]
    if awaiting:
        raise ConflictException(
            code='STOCK_TAKE_AWAITING_RECOUNT',
            message=get_plural_error_message(
                'stock_take_awaiting_recount',
                len(awaiting),
                get_current_lang(),
                count=len(awaiting),
            ),
            details={'awaiting_recount_items': awaiting},
        )

    # Before any question about the differences: a row counted against a
    # quantity the shelf has since moved away from describes a past state, so
    # its reason and tolerance say nothing.
    standing = await _the_shelf_today(db, organization_id, locked_stock_take)
    await _refuse_if_the_stock_moved(
        db, organization_id, locked_stock_take, items, standing
    )

    # Before the reasons: the answer changes which rows differ at all.
    await _refuse_held_goods_nobody_answered_for(
        db, organization_id, locked_stock_take, items
    )
    _refuse_goods_recorded_elsewhere(items, standing)

    # Reasons before permission: a difference nobody has explained cannot be
    # accepted by anybody.
    over_tolerance = _rows_over_tolerance(locked_stock_take, items)
    unexplained = [row for row in over_tolerance if not row['reason_code']]
    if unexplained:
        raise ConflictException(
            code='STOCK_TAKE_TOLERANCE_REASON_MISSING',
            message=get_plural_error_message(
                'stock_take_tolerance_reason_missing',
                len(unexplained),
                get_current_lang(),
                count=len(unexplained),
            ),
            details={'unexplained_items': unexplained},
        )
    if over_tolerance and not complete_data.force_over_tolerance:
        raise ConflictException(
            code='STOCK_TAKE_OVER_TOLERANCE',
            message=get_plural_error_message(
                'stock_take_over_tolerance',
                len(over_tolerance),
                get_current_lang(),
                count=len(over_tolerance),
            ),
            details={'over_tolerance_items': over_tolerance},
        )
    over_tolerance_accepted = (
        len(over_tolerance) if complete_data.force_over_tolerance else 0
    )

    over_cap = _rows_over_cap(items)
    if over_cap and not complete_data.force_over_cap:
        raise ConflictException(
            code='STOCK_TAKE_OVER_CAP',
            message=get_plural_error_message(
                'stock_take_over_cap',
                len(over_cap),
                get_current_lang(),
                count=len(over_cap),
            ),
            details={'over_cap_items': over_cap},
        )
    over_cap_accepted = len(over_cap) if complete_data.force_over_cap else 0

    return standing, over_tolerance_accepted, over_cap_accepted


def _posting_keys(postings: list[_ShelfPosting]) -> list[tuple[UUID, UUID]]:
    return sorted((posting.template_id, posting.location_id) for posting in postings)


async def _lock_the_shelf_and_read_it_again(
    db: AsyncSession,
    organization_id: UUID,
    stock_take: StockTake,
    items: list[StockTakeItem],
    standing: dict[UUID, ItemDTO],
) -> tuple[dict[UUID, ItemDTO], list[_ShelfPosting]]:
    """Lock every group the count settles, then read the shelf again under it.

    The refusals read the shelf before any lock, and the posting would write
    over a movement committed in between, so stale rows and records outside the
    list are looked for again here.

    ``lock_records_async`` must come before that read: it refreshes the records
    this session already holds, which would otherwise come back with their
    pre-lock numbers. A record that changed shelves in between settles a group
    the first read did not name, so the second read's groups are locked too
    (those already held are skipped).
    """
    postings = _shelf_postings(items, standing)
    await core_api.stock.lock_async(db, organization_id, keys=_posting_keys(postings))
    await core_api.items.lock_records_async(
        db,
        organization_id,
        [
            row.item_id
            for row in items
            if row.item_id is not None and row.counted_quantity is not None
        ],
    )
    standing = await _the_shelf_today(db, organization_id, stock_take)
    await _refuse_if_the_stock_moved(db, organization_id, stock_take, items, standing)
    _refuse_goods_recorded_elsewhere(items, standing)
    await _refuse_if_records_stand_outside_the_list(
        db, organization_id, stock_take, items, standing
    )
    postings = _shelf_postings(items, standing)
    await core_api.stock.lock_async(db, organization_id, keys=_posting_keys(postings))
    return standing, postings


async def _lock_an_open_count(db: AsyncSession, stock_take: StockTake) -> StockTake:
    """The count under its row lock, refused when it is not in progress."""
    # ``populate_existing``: the caller already loaded this row, and a locking
    # select returns that instance without refreshing it. The status check below
    # would then read the value from before the lock, and two concurrent calls
    # would both finalize.
    result = await db.execute(
        select(StockTake)
        .where(StockTake.id == stock_take.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    locked_stock_take = result.scalars().first()
    if not locked_stock_take:
        raise catalogue_refusal('stock_take_not_found')

    if locked_stock_take.status != StockTakeStatus.IN_PROGRESS:
        raise catalogue_refusal('stock_take_not_active')
    return locked_stock_take


async def _post_the_count(
    db: AsyncSession,
    organization_id: UUID,
    user_id: UUID,
    stock_take: StockTake,
    items: list[StockTakeItem],
    standing: dict[UUID, ItemDTO],
) -> int:
    """Bring the records to what was counted; the number of rows it overwrote.

    *standing* is the counted shelf as the refusals judged it.
    """
    # Every group this count settles is locked first, in one order (the groups'
    # anchors): the record writes below post to the ledger themselves, and an
    # operation writing more than one group locks them all before its first
    # write (backend/AGENTS.md, Stock Posting Rules).
    standing, postings = await _lock_the_shelf_and_read_it_again(
        db, organization_id, stock_take, items, standing
    )
    # A shelf counted down has to stop promising what it does not hold
    # before its records say so, hence the holds give way first.
    for posting in postings:
        await _release_what_the_shelf_no_longer_covers(
            db,
            organization_id,
            posting.template_id,
            posting.location_id,
            posting.leaving_quantity,
        )

    # The movements name the document written for them, or the count when
    # there is none.
    reference_type, reference_id = await _post_the_differences(
        db, organization_id, user_id, stock_take, items, standing
    )
    adjusted_items = 0
    for item, record in _to_post(items, standing):
        differs = (
            item.system_quantity is None
            or item.accounted_quantity != item.system_quantity
        )
        if item.expected_location_id is not None and item.storage_location_id:
            # A unit that owns its identity, found on another shelf: its
            # record moves there, and the quantity below is settled there.
            adjusted_items += 1
            await core_api.items.transfer_async(
                db,
                organization_id,
                record.id,
                item.storage_location_id,
                user_id=user_id,
                history_changes={
                    'reason': 'stock_take_adjustment',
                    'stock_take_id': str(stock_take.id),
                },
            )
        elif differs and item.expected_location_id is None:
            adjusted_items += 1
        # Counted as the system holds it. Writing it would log "500 -> 500", a
        # change that never happened and reads like a manual edit.
        if differs:
            await _write_the_counted_quantity(
                db,
                organization_id,
                user_id,
                stock_take,
                item,
                move_reference_type=reference_type,
                move_reference_id=reference_id,
            )
    return adjusted_items


async def _write_the_counted_quantity(
    db: AsyncSession,
    organization_id: UUID,
    user_id: UUID,
    stock_take: StockTake,
    item: StockTakeItem,
    *,
    move_reference_type: str,
    move_reference_id: UUID,
) -> None:
    """Write one counted row on its record."""
    assert item.item_id is not None and item.accounted_quantity is not None
    # The reason goes into the product's own history too: it is where a person
    # looks first when a quantity has moved without a document.
    history_changes: dict[str, Any] = {
        'reason': 'stock_take_adjustment',
        'stock_take_id': str(stock_take.id),
        **(
            {'discrepancy_reason_code': item.discrepancy_reason_code}
            if item.discrepancy_reason_code
            else {}
        ),
        **(
            {'discrepancy_reason': item.discrepancy_reason}
            if item.discrepancy_reason
            else {}
        ),
    }
    # The posting writes the record's own delta (accounted minus recorded) as its
    # movement and cost layer, in this transaction and under the group's anchor
    # lock, without reading the ledger.
    await core_api.items.update_quantity_async(
        db,
        organization_id,
        item.item_id,
        item.accounted_quantity,
        user_id=user_id,
        history_changes=history_changes,
        # Sends the correction to the batch the row names; without it the write
        # lands on the record's own batch, or on none.
        lot_id=item.lot_id,
        # Marks the movement as the count's, not one typed by hand.
        move_reference_type=move_reference_type,
        move_reference_id=move_reference_id,
    )


async def finalize_stock_take(
    db: AsyncSession,
    stock_take: StockTake,
    complete_data: StockTakeComplete,
    organization_id: UUID,
    user_id: UUID,
    storage_dto: StorageDTO | None = None,
) -> StockTakeReport:
    """Validate, optionally apply adjustments, mark COMPLETED and return a StockTakeReport."""
    locked_stock_take = await _lock_an_open_count(db, stock_take)
    items = await _rows_of(db, locked_stock_take)
    await _refuse_an_incomplete_count(db, organization_id, locked_stock_take, items)
    adjusted_items = 0
    over_cap_accepted = 0
    over_tolerance_accepted = 0

    if complete_data.apply_adjustments:
        (
            standing,
            over_tolerance_accepted,
            over_cap_accepted,
        ) = await _refuse_a_count_that_cannot_be_posted(
            db, organization_id, locked_stock_take, complete_data, items
        )
        adjusted_items = await _post_the_count(
            db, organization_id, user_id, locked_stock_take, items, standing
        )
    else:
        # A close that posts nothing skips the posting refusals but still claims
        # the shelves it covered, so a record there without a row stops it.
        standing = await _the_shelf_today(db, organization_id, locked_stock_take)
        await _refuse_if_records_stand_outside_the_list(
            db, organization_id, locked_stock_take, items, standing
        )
        await settle_every_row_async(
            db, organization_id, items, locked_stock_take.tolerance_percent
        )

    # After the posting: a record opened for a find has its stock by now.
    await archive_empty_opened_records(db, locked_stock_take, user_id)

    locked_stock_take.status = StockTakeStatus.COMPLETED
    locked_stock_take.completed_at = datetime.now(UTC)
    if complete_data.notes:
        locked_stock_take.notes = (
            (locked_stock_take.notes or '') + '\n' + complete_data.notes
        )

    # The close is an event of its own: when every count matched, nothing else
    # is logged.
    await core_api.audit_log.log_action_async(
        db,
        organization_id=organization_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.STOCK_TAKE,
        target_id=locked_stock_take.id,
        snapshot={
            'name': locked_stock_take.name,
            'counted_items': sum(
                1 for item in items if item.counted_quantity is not None
            ),
            'adjusted_items': adjusted_items,
            'over_cap_accepted': over_cap_accepted,
            'over_tolerance_accepted': over_tolerance_accepted,
        },
    )

    await db.flush()

    # The rows the count overwrote, the number the completion dialog named.
    return await _report_of(
        db, locked_stock_take, items, storage_dto, discrepancies=adjusted_items
    )
