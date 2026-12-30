"""StockMove service: explicit WMS stock movement records.

Backs ``core_api.stock_moves``. Writes add and flush; the caller commits.
"""

from __future__ import annotations

from collections.abc import Sequence
from datetime import UTC, date, datetime, tzinfo
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import (
    ColumnElement,
    DateTime,
    Numeric,
    Row,
    Uuid,
    and_,
    bindparam,
    case,
    column,
    exists,
    func,
    literal,
    literal_column,
    or_,
    select,
)
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.core.audit_actor import current_api_key_name
from app.core.contracts import (
    StockAgeBucketDTO,
    StockAgeEntryDTO,
    StockMoveDTO,
    StockMovePostedGroupDTO,
    StockMoveRowDTO,
)
from app.core.db_utils import in_ids
from app.core.exceptions import ContractViolationError, ServiceRejectionError
from app.core.keyset import read_page_after
from app.core.money import quantise
from app.core.posting_batch import current_batch, posting_document_date
from app.models.item import Item
from app.models.location_relocation import LocationRelocation
from app.models.product_template import ProductTemplate
from app.models.stock_lot import StockLot
from app.models.stock_move import StockMove, StockMoveReferenceType, StockMoveState
from app.models.storage_location import StorageLocation
from app.models.uom import Uom, UomCategory
from app.models.user import User
from app.services.assistant_stock_guard import refuse_stock_change_by_assistant
from app.services.storage._queries import descendant_ids_async
from app.services.uom_service import STOCK_PLACES


async def create_async(
    db: AsyncSession,
    *,
    organization_id: UUID,
    product_template_id: UUID,
    quantity: Decimal,
    from_location_id: UUID | None = None,
    to_location_id: UUID | None = None,
    lot_id: UUID | None = None,
    owner_id: UUID | None = None,
    expiry_date: date | None = None,
    reason: str | None = None,
    state: str = StockMoveState.DONE,
    reference_type: str | None = None,
    reference_id: UUID | None = None,
    created_by: UUID | None = None,
    completed_at: datetime | None = None,
    note: str | None = None,
) -> StockMoveDTO:
    """Async: create a single StockMove and return its DTO.

    Does not commit; the caller does. ``owner_id`` says whose goods moved, None
    being the organization's own.
    """
    if from_location_id is None and to_location_id is None:
        raise ContractViolationError(
            'StockMove requires at least one of from_location_id / to_location_id'
        )
    if quantity is None or quantity <= 0:
        raise ContractViolationError('StockMove quantity must be > 0')
    refuse_stock_change_by_assistant()
    await _refuse_a_quantity_kept_as_nothing_async(
        db, organization_id, product_template_id, quantity
    )

    move = StockMove(
        organization_id=organization_id,
        product_template_id=product_template_id,
        from_location_id=from_location_id,
        to_location_id=to_location_id,
        quantity=quantity,
        lot_id=lot_id,
        owner_id=owner_id,
        expiry_date=expiry_date,
        reason=reason,
        state=state,
        reference_type=reference_type,
        reference_id=reference_id,
        created_by=created_by,
        api_key_name=current_api_key_name(),
        note=note,
        completed_at=completed_at or datetime.now(UTC),
        document_date=posting_document_date(db),
    )
    db.add(move)
    await db.flush()
    await db.refresh(move)
    return StockMoveDTO.model_validate(move)


async def _refuse_a_quantity_kept_as_nothing_async(
    db: AsyncSession,
    organization_id: UUID,
    product_template_id: UUID,
    quantity: Decimal,
) -> None:
    """Refuse a movement the ledger would store as zero, before the database does."""
    if quantise(quantity, STOCK_PLACES) > 0:
        return
    name = await db.scalar(
        select(ProductTemplate.name).where(
            ProductTemplate.id == product_template_id,
            or_(
                ProductTemplate.organization_id == organization_id,
                ProductTemplate.organization_id.is_(None),
            ),
        )
    )
    raise ServiceRejectionError('stock_quantity_below_precision', product=name)


async def record_async(
    db: AsyncSession,
    *,
    organization_id: UUID,
    product_template_id: UUID,
    quantity: Decimal,
    from_location_id: UUID | None = None,
    to_location_id: UUID | None = None,
    lot_id: UUID | None = None,
    owner_id: UUID | None = None,
    reason: str | None = None,
    reference_type: str | None = None,
    reference_id: UUID | None = None,
    created_by: UUID | None = None,
) -> None:
    """Write one movement of the ledger and hand nothing back.

    No read-back: inside a posting the movement waits with the other appended
    rows and is written with them in one statement. Does not commit.
    """
    if from_location_id is None and to_location_id is None:
        raise ContractViolationError(
            'StockMove requires at least one of from_location_id / to_location_id'
        )
    if quantity is None or quantity <= 0:
        raise ContractViolationError('StockMove quantity must be > 0')
    refuse_stock_change_by_assistant()
    await _refuse_a_quantity_kept_as_nothing_async(
        db, organization_id, product_template_id, quantity
    )
    move = StockMove(
        id=uuid4(),
        organization_id=organization_id,
        product_template_id=product_template_id,
        from_location_id=from_location_id,
        to_location_id=to_location_id,
        quantity=quantity,
        lot_id=lot_id,
        owner_id=owner_id,
        reason=reason,
        state=StockMoveState.DONE,
        reference_type=reference_type,
        reference_id=reference_id,
        created_by=created_by,
        api_key_name=current_api_key_name(),
        completed_at=datetime.now(UTC),
        document_date=posting_document_date(db),
    )
    batch = current_batch(db)
    if batch is not None:
        batch.add(move)
        return
    db.add(move)
    await db.flush()


async def get_async(
    db: AsyncSession,
    organization_id: UUID,
    move_id: UUID,
) -> StockMoveDTO | None:
    """Async: get a single StockMove by id, scoped to organization."""
    move = await db.scalar(
        select(StockMove).where(
            StockMove.id == move_id,
            StockMove.organization_id == organization_id,
        )
    )
    if move is None:
        return None
    return StockMoveDTO.model_validate(move)


async def list_by_template_async(
    db: AsyncSession,
    organization_id: UUID,
    product_template_id: UUID,
    *,
    limit: int = 200,
    state: str | None = None,
    since: datetime | None = None,
) -> list[StockMoveDTO]:
    """Async: list moves for one product, newest first.

    ``state`` filters by lifecycle (e.g. only ``done`` for settled history).
    ``since`` filters by ``created_at >= since`` for incremental reads.
    """
    stmt = (
        select(StockMove)
        .where(
            StockMove.organization_id == organization_id,
            StockMove.product_template_id == product_template_id,
        )
        .order_by(StockMove.created_at.desc())
        .limit(limit)
    )
    if state is not None:
        stmt = stmt.where(StockMove.state == state)
    if since is not None:
        stmt = stmt.where(StockMove.created_at >= since)

    rows = (await db.scalars(stmt)).all()
    return [StockMoveDTO.model_validate(r) for r in rows]


#: Direction is not a column: no origin means in, no destination means out,
#: both ends mean internal.
DIRECTION_IN = 'in'
DIRECTION_OUT = 'out'
DIRECTION_INTERNAL = 'internal'


def _moved_at() -> ColumnElement[Any]:
    """When the goods moved: ``completed_at``, else when the row was written.

    Reports cut on this: a correction entered today for last week belongs to
    last week.
    """
    return func.coalesce(StockMove.completed_at, StockMove.created_at)


def _not_a_correction() -> ColumnElement[bool]:
    """Keep a correction out of the two outside directions.

    A correction touches one shelf, carried as origin or destination only
    because a movement needs an end, so Received and Issued leave it out. A
    file import's overwrite of a count says so in its reason, not its source.
    """
    correction = StockMoveReferenceType.CORRECTION.value
    return and_(
        or_(
            StockMove.reference_type.is_(None),
            StockMove.reference_type != correction,
        ),
        or_(StockMove.reason.is_(None), StockMove.reason != correction),
    )


def _direction_condition(direction: str) -> ColumnElement[bool]:
    if direction == DIRECTION_IN:
        return StockMove.from_location_id.is_(None) & _not_a_correction()
    if direction == DIRECTION_OUT:
        return StockMove.to_location_id.is_(None) & _not_a_correction()
    if direction == DIRECTION_INTERNAL:
        return StockMove.from_location_id.isnot(None) & StockMove.to_location_id.isnot(
            None
        )
    raise ContractViolationError(
        f'Unknown direction {direction!r}: expected one of '
        f'{DIRECTION_IN}, {DIRECTION_OUT}, {DIRECTION_INTERNAL}'
    )


def _not_a_module_record(organization_id: UUID) -> ColumnElement[bool]:
    """Keep a move unless the records it belongs to are a module's.

    A move naming its record (item or import) is judged by that record, as the
    lists judge it. Any other is judged by its product: kept if one record is
    ordinary or there is none. Deleted records still count, or a retired
    asset's history would resurface here.
    """
    from app.core.module_ownership import unclaimed_by_a_module
    from app.core.module_scope import get_claimed_context_tags

    claimed_tags = get_claimed_context_tags()
    of_the_record = (
        Item.organization_id == organization_id,
        Item.id == StockMove.reference_id,
    )
    names_a_record = StockMove.reference_type.in_(
        (
            StockMoveReferenceType.ITEM,
            StockMoveReferenceType.CORRECTION,
            StockMoveReferenceType.IMPORT,
            StockMoveReferenceType.ITEM_DELETION,
            StockMoveReferenceType.ITEM_RESTORE,
        )
    ) & exists().where(*of_the_record)
    record_is_ordinary = exists().where(
        *of_the_record, unclaimed_by_a_module(claimed_tags)
    )

    of_the_product = (
        Item.organization_id == organization_id,
        Item.template_id == StockMove.product_template_id,
    )
    has_records = exists().where(*of_the_product)
    has_ordinary_record = exists().where(
        *of_the_product, unclaimed_by_a_module(claimed_tags)
    )
    return case(
        (names_a_record, record_is_ordinary),
        else_=or_(~has_records, has_ordinary_record),
    )


async def _in_location(
    db: AsyncSession, organization_id: UUID, location_id: UUID
) -> ColumnElement[bool]:
    """A movement that began or ended in the location or below it.

    "Below it" is the tree as it stood at the movement's moment: goods shelved
    before a shelf was carried elsewhere were in the building it stood in then.
    """
    # Imported here: the relocation writes its movements through this module.
    from app.services.storage._relocation import subtree_epochs_async

    def touches(ids: list[UUID]) -> ColumnElement[bool]:
        return or_(
            in_ids(StockMove.from_location_id, ids),
            in_ids(StockMove.to_location_id, ids),
        )

    epochs = await subtree_epochs_async(db, organization_id, location_id)
    if epochs is None:
        return touches(
            [location_id, *await descendant_ids_async(db, organization_id, location_id)]
        )
    moment = _moved_at()
    is_a_relocation = (
        StockMove.reference_type == StockMoveReferenceType.LOCATION_RELOCATION
    )

    def within(start: datetime | None, end: datetime | None) -> ColumnElement[bool]:
        # The closing move's own row carries this very moment: it belongs to
        # the place left as well as the one reached.
        before_end = (
            or_(moment < end, and_(is_a_relocation, moment == end))
            if end is not None
            else None
        )
        return and_(
            *([moment >= start] if start is not None else []),
            *([before_end] if before_end is not None else []),
        )

    return or_(*(and_(within(start, end), touches(ids)) for start, end, ids in epochs))


async def _ledger_conditions(
    db: AsyncSession,
    organization_id: UUID,
    *,
    product_template_id: UUID | None,
    location_id: UUID | None,
    lot_id: UUID | None,
    reference_type: str | None,
    reference_id: UUID | None,
    user_id: UUID | None,
    direction: str | None,
    state: str | None,
    since: datetime | None,
    until: datetime | None,
    exclude_module_contexts: bool,
) -> list[ColumnElement[bool]]:
    """The filters a ledger question turns into, shared by both readings."""
    conditions: list[ColumnElement[bool]] = [
        StockMove.organization_id == organization_id
    ]
    if exclude_module_contexts:
        conditions.append(_not_a_module_record(organization_id))
    if product_template_id is not None:
        conditions.append(StockMove.product_template_id == product_template_id)
    if location_id is not None:
        conditions.append(await _in_location(db, organization_id, location_id))
    if lot_id is not None:
        conditions.append(StockMove.lot_id == lot_id)
    if reference_type is not None:
        conditions.append(StockMove.reference_type == reference_type)
    if reference_id is not None:
        conditions.append(StockMove.reference_id == reference_id)
    if user_id is not None:
        conditions.append(StockMove.created_by == user_id)
    if direction is not None:
        conditions.append(_direction_condition(direction))
    if state is not None:
        conditions.append(StockMove.state == state)
    if since is not None:
        conditions.append(_moved_at() >= since)
    if until is not None:
        conditions.append(_moved_at() <= until)
    return conditions


async def list_for_org_async(
    db: AsyncSession,
    organization_id: UUID,
    *,
    product_template_id: UUID | None = None,
    location_id: UUID | None = None,
    lot_id: UUID | None = None,
    reference_type: str | None = None,
    reference_id: UUID | None = None,
    user_id: UUID | None = None,
    direction: str | None = None,
    state: str | None = None,
    since: datetime | None = None,
    until: datetime | None = None,
    limit: int = 200,
    offset: int = 0,
    after: tuple[datetime, UUID] | None = None,
    known_total: int | None = None,
) -> tuple[list[StockMoveDTO], int]:
    """One page of the movement ledger, newest first, plus the full count.

    Filters are optional and compose. ``location_id`` covers the whole subtree
    and matches either end of a movement.

    Ask for the next page with ``after`` (the last row's sort date and id), not
    a larger ``offset``, so the cost stays that of one page. A caller holding
    the count passes it as ``known_total`` and it is not run again.
    """
    conditions = await _ledger_conditions(
        db,
        organization_id,
        product_template_id=product_template_id,
        location_id=location_id,
        lot_id=lot_id,
        reference_type=reference_type,
        reference_id=reference_id,
        user_id=user_id,
        direction=direction,
        state=state,
        since=since,
        until=until,
        exclude_module_contexts=False,
    )

    total = (
        known_total
        if known_total is not None
        else await db.scalar(
            select(func.count()).select_from(StockMove).where(*conditions)
        )
    )

    async def read(
        extra: Sequence[ColumnElement[bool]], order: Sequence[Any], size: int
    ) -> list[StockMove]:
        rows = await db.scalars(
            select(StockMove)
            .where(*conditions, *extra)
            .order_by(*order)
            .offset(0 if after else offset)
            .limit(size)
        )
        return list(rows.all())

    if after is None:
        # The id breaks ties: two movements can share a completion instant.
        page = await read([], [_moved_at().desc(), StockMove.id], limit)
    else:
        page = await read_page_after(
            read, moment=_moved_at(), row_id=StockMove.id, after=after, limit=limit
        )
    return [StockMoveDTO.model_validate(r) for r in page], int(total or 0)


async def list_rows_for_org_async(
    db: AsyncSession,
    organization_id: UUID,
    *,
    product_template_id: UUID | None = None,
    location_id: UUID | None = None,
    lot_id: UUID | None = None,
    reference_type: str | None = None,
    reference_id: UUID | None = None,
    user_id: UUID | None = None,
    direction: str | None = None,
    state: str | None = None,
    since: datetime | None = None,
    until: datetime | None = None,
    exclude_module_contexts: bool = False,
    limit: int = 200,
    offset: int = 0,
    after: tuple[datetime, UUID] | None = None,
    known_total: int | None = None,
    count_up_to: int | None = None,
) -> tuple[list[StockMoveRowDTO], int]:
    """The same page as :func:`list_for_org_async`, with names instead of ids.

    ``count_up_to`` stops the count one row past it: a total above it means the
    ledger holds more (``db_utils.LIST_COUNT_CAP``), as counting a month of a
    large warehouse was most of a page.

    Names come in one statement, not five lookups a row on pages of up to five
    hundred. Every join is outer: a movement need not have an origin, batch or
    author.
    """
    conditions = await _ledger_conditions(
        db,
        organization_id,
        product_template_id=product_template_id,
        location_id=location_id,
        lot_id=lot_id,
        reference_type=reference_type,
        reference_id=reference_id,
        user_id=user_id,
        direction=direction,
        state=state,
        since=since,
        until=until,
        exclude_module_contexts=exclude_module_contexts,
    )

    counted = select(StockMove.id).where(*conditions)
    if count_up_to is not None:
        counted = counted.limit(count_up_to + 1)
    total = (
        known_total
        if known_total is not None
        else await db.scalar(select(func.count()).select_from(counted.subquery()))
    )

    origin = aliased(StorageLocation, name='origin')
    destination = aliased(StorageLocation, name='destination')
    weight_uom = aliased(Uom, name='weight_uom')
    volume_uom = aliased(Uom, name='volume_uom')
    has_weight = and_(ProductTemplate.weight_value > 0, weight_uom.id.is_not(None))
    has_volume = and_(ProductTemplate.volume_value > 0, volume_uom.id.is_not(None))

    async def read(
        extra: Sequence[ColumnElement[bool]], order: Sequence[Any], size: int
    ) -> list[Row[Any]]:
        result = await db.execute(
            select(
                StockMove,
                ProductTemplate.name.label('product_name'),
                Uom.symbol.label('uom_symbol'),
                UomCategory.name.label('uom_category_name'),
                # What one piece weighs, or holds when the card records no
                # weight: the measure a part of a piece is read in.
                case(
                    (has_weight, ProductTemplate.weight_value),
                    (has_volume, ProductTemplate.volume_value),
                ).label('piece_measure'),
                case(
                    (has_weight, weight_uom.symbol),
                    (has_volume, volume_uom.symbol),
                ).label('piece_measure_unit'),
                origin.name.label('from_location_name'),
                destination.name.label('to_location_name'),
                StockLot.name.label('lot_name'),
                # An account that never filled in a name is still nameable.
                func.coalesce(User.full_name, User.email).label('user_name'),
                LocationRelocation.location_name.label('relocated_location_name'),
                LocationRelocation.from_path.label('relocated_from_path'),
                LocationRelocation.to_path.label('relocated_to_path'),
            )
            .outerjoin(
                ProductTemplate, ProductTemplate.id == StockMove.product_template_id
            )
            .outerjoin(Uom, Uom.id == ProductTemplate.uom_id)
            .outerjoin(UomCategory, UomCategory.id == Uom.category_id)
            .outerjoin(weight_uom, weight_uom.id == ProductTemplate.weight_uom_id)
            .outerjoin(volume_uom, volume_uom.id == ProductTemplate.volume_uom_id)
            .outerjoin(origin, origin.id == StockMove.from_location_id)
            .outerjoin(destination, destination.id == StockMove.to_location_id)
            .outerjoin(StockLot, StockLot.id == StockMove.lot_id)
            .outerjoin(User, User.id == StockMove.created_by)
            .outerjoin(
                LocationRelocation,
                (StockMove.reference_type == StockMoveReferenceType.LOCATION_RELOCATION)
                & (LocationRelocation.id == StockMove.reference_id),
            )
            .where(*conditions, *extra)
            .order_by(*order)
            .offset(0 if after else offset)
            .limit(size)
        )
        return list(result.all())

    if after is None:
        page = await read([], [_moved_at().desc(), StockMove.id], limit)
    else:
        page = await read_page_after(
            read, moment=_moved_at(), row_id=StockMove.id, after=after, limit=limit
        )

    # Imported here: the relocation writes its movements through this module.
    from app.services.storage._relocation import paths_then_async

    paths_then = await paths_then_async(
        db, organization_id, [row.StockMove for row in page]
    )
    rows = [
        StockMoveRowDTO(
            **StockMoveDTO.model_validate(row.StockMove).model_dump(),
            product_name=row.product_name,
            uom_symbol=row.uom_symbol,
            uom_category_name=row.uom_category_name,
            piece_measure=row.piece_measure,
            piece_measure_unit=row.piece_measure_unit,
            from_location_name=row.from_location_name,
            to_location_name=row.to_location_name,
            from_location_path=paths_then.get(row.StockMove.id, (None, None))[0],
            to_location_path=paths_then.get(row.StockMove.id, (None, None))[1],
            lot_name=row.lot_name,
            user_name=row.user_name,
            api_key_name=row.StockMove.api_key_name,
            note=row.StockMove.note,
            relocated_location_name=row.relocated_location_name,
            relocated_from_path=row.relocated_from_path,
            relocated_to_path=row.relocated_to_path,
        )
        for row in page
    ]
    return rows, int(total or 0)


async def list_by_reference_async(
    db: AsyncSession,
    organization_id: UUID,
    reference_type: str,
    reference_id: UUID,
    *,
    limit: int = 200,
    offset: int = 0,
) -> list[StockMoveDTO]:
    """Async: moves linked to one source (e.g. a document), newest first.

    The id breaks ties so a page boundary never repeats or skips a move. See
    :func:`count_by_reference_async` for the total.
    """
    rows = await db.scalars(
        select(StockMove)
        .where(
            StockMove.organization_id == organization_id,
            StockMove.reference_type == reference_type,
            StockMove.reference_id == reference_id,
        )
        .order_by(StockMove.created_at.desc(), StockMove.id.desc())
        .limit(limit)
        .offset(offset)
    )
    return [StockMoveDTO.model_validate(r) for r in rows]


async def count_by_reference_async(
    db: AsyncSession,
    organization_id: UUID,
    reference_type: str,
    reference_id: UUID,
) -> int:
    """Async: how many moves one source is linked to, counted in the statement."""
    total = await db.scalar(
        select(func.count())
        .select_from(StockMove)
        .where(
            StockMove.organization_id == organization_id,
            StockMove.reference_type == reference_type,
            StockMove.reference_id == reference_id,
        )
    )
    return int(total or 0)


async def posted_groups_async(
    db: AsyncSession,
    organization_id: UUID,
    reference_type: str,
    reference_id: UUID,
) -> list[StockMovePostedGroupDTO]:
    """Every group of stock one source filled, and when it last filled it.

    Not a page: a caller asking whether posted stock has been used must see
    every group, and a sample of the newest movements drops the oldest goods,
    the likeliest to have moved on. Grouped in the statement.

    Only ``done`` movements with a destination are read; others filled nothing.
    """
    rows = await db.execute(
        select(
            StockMove.product_template_id,
            StockMove.to_location_id,
            StockMove.lot_id,
            StockMove.owner_id,
            func.max(StockMove.created_at).label('posted_at'),
        )
        .where(
            StockMove.organization_id == organization_id,
            StockMove.reference_type == reference_type,
            StockMove.reference_id == reference_id,
            StockMove.to_location_id.is_not(None),
            StockMove.state == StockMoveState.DONE.value,
        )
        .group_by(
            StockMove.product_template_id,
            StockMove.to_location_id,
            StockMove.lot_id,
            StockMove.owner_id,
        )
    )
    return [
        StockMovePostedGroupDTO(
            product_template_id=row.product_template_id,
            to_location_id=row.to_location_id,
            lot_id=row.lot_id,
            owner_id=row.owner_id,
            posted_at=row.posted_at,
        )
        for row in rows
    ]


async def any_departure_async(
    db: AsyncSession,
    organization_id: UUID,
    *,
    product_template_id: UUID,
    from_location_id: UUID | None = None,
    lot_id: UUID | None,
    owner_id: UUID | None,
    since: datetime,
    excluded_reference_ids: Sequence[UUID] = (),
    transfers_are_departures: bool = True,
) -> bool:
    """Whether stock left one group after *since*, other than excluded moves.

    Asked before a document correction undoes a posted line. A group is one
    product, batch and owner (``lot_id`` and ``owner_id`` compare null-safely).
    *from_location_id* narrows to one shelf; omitted, every shelf.
    ``transfers_are_departures`` False does not count a move between the
    organization's own shelves as a use. ``excluded_reference_ids`` names the
    documents restating the original (corrections, returns). ``since`` compares
    the moment the row was recorded.
    """
    conditions: list[ColumnElement[bool]] = [
        StockMove.organization_id == organization_id,
        StockMove.product_template_id == product_template_id,
        StockMove.state == StockMoveState.DONE.value,
        StockMove.created_at >= since,
        StockMove.lot_id.is_not_distinct_from(lot_id),
        StockMove.owner_id.is_not_distinct_from(owner_id),
    ]
    if from_location_id is not None:
        conditions.append(StockMove.from_location_id == from_location_id)
    if not transfers_are_departures:
        conditions.append(StockMove.from_location_id.isnot(None))
        conditions.append(StockMove.to_location_id.is_(None))
    if excluded_reference_ids:
        conditions.append(
            or_(
                StockMove.reference_type.is_(None),
                StockMove.reference_type != StockMoveReferenceType.DOCUMENT.value,
                StockMove.reference_id.is_(None),
                StockMove.reference_id.notin_(excluded_reference_ids),
            )
        )
    found = await db.scalar(select(StockMove.id).where(*conditions).limit(1))
    return found is not None


async def any_departure_from_groups_async(
    db: AsyncSession,
    organization_id: UUID,
    groups: Sequence[StockMovePostedGroupDTO],
    *,
    excluded_reference_ids: Sequence[UUID] = (),
) -> bool:
    """Whether stock left any of *groups* after the group last filled, bar excluded moves.

    :func:`any_departure_async` for many groups in one statement, not a round
    trip per line of a document.
    """
    if not groups:
        return False
    # One array per column, unnested side by side: a VALUES list reaches the
    # database untyped, and a column of nulls (no batch, no owner) would be
    # ``text``.
    wanted = (
        func.unnest(
            bindparam('products', [g.product_template_id for g in groups], ARRAY(Uuid)),
            bindparam('locations', [g.to_location_id for g in groups], ARRAY(Uuid)),
            bindparam('lots', [g.lot_id for g in groups], ARRAY(Uuid)),
            bindparam('owners', [g.owner_id for g in groups], ARRAY(Uuid)),
            bindparam(
                'sinces', [g.posted_at for g in groups], ARRAY(DateTime(timezone=True))
            ),
        )
        .table_valued(
            column('product_template_id', Uuid),
            column('location_id', Uuid),
            column('lot_id', Uuid),
            column('owner_id', Uuid),
            column('since', DateTime(timezone=True)),
        )
        .render_derived(name='wanted')
    )
    conditions: list[ColumnElement[bool]] = [
        StockMove.organization_id == organization_id,
        StockMove.state == StockMoveState.DONE.value,
        StockMove.product_template_id == wanted.c.product_template_id,
        StockMove.from_location_id == wanted.c.location_id,
        StockMove.created_at >= wanted.c.since,
        StockMove.lot_id.is_not_distinct_from(wanted.c.lot_id),
        StockMove.owner_id.is_not_distinct_from(wanted.c.owner_id),
    ]
    if excluded_reference_ids:
        conditions.append(
            or_(
                StockMove.reference_type.is_(None),
                StockMove.reference_type != StockMoveReferenceType.DOCUMENT.value,
                StockMove.reference_id.is_(None),
                StockMove.reference_id.notin_(excluded_reference_ids),
            )
        )
    found = await db.scalar(select(StockMove.id).where(*conditions).limit(1))
    return found is not None


async def list_recent_async(
    db: AsyncSession,
    organization_id: UUID,
    *,
    limit: int = 200,
) -> list[StockMoveDTO]:
    """Async: the most recent moves across the organization, newest first."""
    rows = await db.scalars(
        select(StockMove)
        .where(StockMove.organization_id == organization_id)
        .order_by(StockMove.created_at.desc())
        .limit(limit)
    )
    return [StockMoveDTO.model_validate(r) for r in rows]


# ----------------------------------------------------------------------------
# Stock aging
# ----------------------------------------------------------------------------

DEFAULT_AGE_BUCKETS: tuple[tuple[str, int, int | None], ...] = (
    ('0-30', 0, 30),
    ('31-60', 31, 60),
    ('61-90', 61, 90),
    ('91-180', 91, 180),
    ('180+', 181, None),
)


async def list_receipts_for_aging_async(
    db: AsyncSession,
    organization_id: UUID,
    product_template_id: UUID,
    *,
    as_of: datetime | None = None,
    limit: int | None = 1000,
) -> list[StockAgeEntryDTO]:
    """Per-receipt aging entries for a product, net of what has left.

    A receipt is a movement with no origin. ``days_in_stock`` runs from its
    business date to ``as_of`` (now by default). Issues consume receipts oldest
    business date first, so the sum is stock that can still be counted.

    ``limit`` (None: no limit) counts only receipts still standing, oldest
    first; issues are netted off before it applies.
    """
    if as_of is None:
        as_of = datetime.now(UTC)

    # The business date, as the ledger sorts by: a booking typed days late
    # would make the stock look younger than it is.
    business_date = _moved_at()
    age_expr = func.extract('epoch', as_of - business_date) / literal_column('86400')

    # Issues consume receipts oldest first: ten received and four dispatched
    # must not still age ten.
    out_total = await db.scalar(
        select(func.coalesce(func.sum(StockMove.quantity), 0)).where(
            StockMove.organization_id == organization_id,
            StockMove.product_template_id == product_template_id,
            StockMove.to_location_id.is_(None),
            StockMove.state == 'done',
            business_date <= as_of,
        )
    )
    consumed = literal(Decimal(str(out_total or 0)), Numeric())

    # A receipt whose running total does not pass what left is consumed whole;
    # the first past it gives up only the part the issues reached.
    received_so_far = func.sum(StockMove.quantity).over(
        order_by=(business_date.asc(), StockMove.id.asc())
    )
    receipts = (
        select(
            StockMove.id,
            business_date.label('received_at'),
            StockMove.quantity,
            StockMove.to_location_id,
            StockMove.lot_id,
            StockMove.reference_type,
            age_expr.label('days_in_stock'),
            received_so_far.label('received_so_far'),
        )
        .where(
            StockMove.organization_id == organization_id,
            StockMove.product_template_id == product_template_id,
            StockMove.from_location_id.is_(None),
            StockMove.state == 'done',
            # A past-day report sees only receipts of that day and before, as
            # with issues, or it would change as the warehouse kept receiving.
            business_date <= as_of,
        )
        .subquery('receipts')
    )
    left = func.least(receipts.c.quantity, receipts.c.received_so_far - consumed)
    query = (
        select(receipts, left.label('left'))
        .where(receipts.c.received_so_far > consumed)
        .order_by(receipts.c.received_at.asc(), receipts.c.id.asc())
    )
    if limit is not None:
        query = query.limit(limit)
    rows = await db.execute(query)

    return [
        StockAgeEntryDTO(
            move_id=row.id,
            received_at=row.received_at,
            quantity=row.left,
            location_id=row.to_location_id,
            lot_id=row.lot_id,
            reference_type=row.reference_type,
            days_in_stock=int(row.days_in_stock or 0),
        )
        for row in rows.all()
    ]


async def aggregate_aging_buckets_async(
    db: AsyncSession,
    organization_id: UUID,
    product_template_id: UUID,
    *,
    as_of: datetime | None = None,
    buckets: tuple[tuple[str, int, int | None], ...] = DEFAULT_AGE_BUCKETS,
) -> list[StockAgeBucketDTO]:
    """Aggregate aging entries into buckets; ``max_days`` None is open-ended."""
    # Every receipt standing, or the buckets would not tie back to the shelf.
    entries = await list_receipts_for_aging_async(
        db,
        organization_id,
        product_template_id,
        as_of=as_of,
        limit=None,
    )

    out: list[StockAgeBucketDTO] = []
    for label, min_d, max_d in buckets:
        total = sum(
            (e.quantity for e in entries if _in_bucket(e.days_in_stock, min_d, max_d)),
            Decimal('0'),
        )
        count = sum(1 for e in entries if _in_bucket(e.days_in_stock, min_d, max_d))
        out.append(
            StockAgeBucketDTO(
                label=label,
                min_days=min_d,
                max_days=max_d,
                quantity=total,
                move_count=count,
            )
        )
    return out


def _in_bucket(days: int, min_d: int, max_d: int | None) -> bool:
    if days < min_d:
        return False
    if max_d is None:
        return True
    return days <= max_d


#: Column order of the exported sheet: what moved, how much, from and to where,
#: on whose authority.
_EXPORT_COLUMNS = [
    'When',
    'Product',
    'Quantity',
    'Unit',
    'From',
    'To',
    'Batch',
    'Source',
    'Reason',
    'Reference',
    'Who',
    'API key',
    'Note',
]


def rows_to_export_frame(rows: list[StockMoveRowDTO], tz: tzinfo) -> Any:
    """The ledger as a table a spreadsheet can open.

    Quantities and dates go out typed, so they can be summed and sorted. The
    reference is the raw id, as Core cannot name a module's document.

    Timestamps are the organization's clock without offset: Excel refuses an
    aware datetime, and UTC would disagree with every screen.
    """
    import pandas as pd

    if not rows:
        return pd.DataFrame(columns=_EXPORT_COLUMNS)

    def _local(moment: datetime | None) -> datetime | None:
        if moment is None:
            return None
        return moment.astimezone(tz).replace(tzinfo=None)

    return pd.DataFrame(
        [
            {
                'When': _local(row.completed_at or row.created_at),
                'Product': row.product_name,
                'Quantity': float(row.quantity),
                'Unit': row.uom_symbol,
                'From': row.from_location_name,
                'To': row.to_location_name,
                'Batch': row.lot_name,
                'Source': row.reference_type,
                'Reason': row.reason,
                'Reference': str(row.reference_id) if row.reference_id else None,
                'Who': row.user_name,
                'API key': row.api_key_name,
                'Note': row.note,
            }
            for row in rows
        ],
        columns=_EXPORT_COLUMNS,
    )
