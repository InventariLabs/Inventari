"""What a count does about goods the books hold that are not on the shelf.

Goods recorded as picked are added to a count, and assets that are out to one
that falls short of the books: they are the organization's, only not here. Goods
a document merely holds are asked about, because only the person at the shelf
knows whether they counted them. A document's goods are added in full, above the
books too, since completing it takes them all off again.

``away_quantity`` on a row is what was added that way; ``away`` says why, and
what still waits for an answer.
"""

from __future__ import annotations

from collections import Counter
from collections.abc import Collection, Iterable, Iterator, Sequence
from dataclasses import dataclass
from decimal import Decimal
from typing import NamedTuple
from uuid import UUID

from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import ItemDTO
from app.core.exceptions import ConflictException
from app.core.module_scope import (
    get_claimed_context_tags,
    get_claimed_modules,
    record_is_claimed,
)
from app.core.module_sdk import AwayGoods, away_goods_async, is_open_remainder
from app.core.public_api import core_api
from app.i18n.service import get_current_lang, get_plural_error_message
from app.schemas.validators import QUANTITY_SCALE

from .models import StockTake, StockTakeItem, StockTakeStatus
from .schemas import RowAway, StockTakeItemResponse

_ZERO = Decimal(0)
#: The step of ``away_quantity``'s column, so a row just written reads as it
#: does when it is loaded again.
_STEP = Decimal(1).scaleb(-QUANTITY_SCALE)

#: Records of one product, on one shelf, of one batch and owner.
_Grain = tuple[UUID | None, UUID, UUID | None, UUID | None]


@dataclass(frozen=True)
class _Goods:
    """What one record's row may claim as away."""

    picked: Decimal = _ZERO
    held: Decimal = _ZERO
    picked_for: tuple[str, ...] = ()
    held_for: tuple[str, ...] = ()
    #: Who or where has the record, when it is an asset that is out.
    out_with: str | None = None


class Answer(NamedTuple):
    """What a save said about one row."""

    #: The save counts the row anew (a changed number, or a recount): what
    #: was captured and answered about the number it replaces is dropped.
    new_count: bool = False
    #: Whether the held goods were among those counted; None when not said.
    held_counted: bool | None = None


def is_an_asset(record: ItemDTO) -> bool:
    """A registered asset is one thing its register keeps, not stock of its card."""
    return record_is_claimed(record, get_claimed_modules(), get_claimed_context_tags())


def is_new_count(row: StockTakeItem, counted_quantity: Decimal | None) -> bool:
    """Whether saving *counted_quantity* counts the row anew; ask before saving."""
    return bool(row.recount_requested) or row.counted_quantity != counted_quantity


def is_out(row: StockTakeItem | StockTakeItemResponse) -> bool:
    """Whether the row's asset is out, by what the row has on record."""
    return bool(row.away) and RowAway.model_validate(row.away).out_with is not None


async def settle_async(
    db: AsyncSession,
    organization_id: UUID,
    stock_take_id: UUID,
    answers: dict[UUID, Answer],
    tolerance_percent: Decimal | None,
) -> list[StockTakeItem]:
    """Bring what is away up to date on the rows *answers* names, and flush.

    Returns those rows. The other rows on their shelves are read, so two
    records of one product never claim the same goods.
    """
    shelves = (
        select(StockTakeItem.storage_location_id)
        .where(StockTakeItem.id.in_(list(answers)))
        .scalar_subquery()
    )
    rows = (
        await db.scalars(
            select(StockTakeItem).where(
                StockTakeItem.stock_take_id == stock_take_id,
                StockTakeItem.storage_location_id.in_(shelves),
            )
        )
    ).all()
    view = await _View.read_async(db, organization_id, rows)
    named = [row for row in rows if row.id in answers]
    for row in named:
        _write(row, view.settled(row, answers[row.id]), tolerance_percent)
    await db.flush()
    return named


async def settle_every_row_async(
    db: AsyncSession,
    organization_id: UUID,
    rows: Sequence[StockTakeItem],
    tolerance_percent: Decimal | None,
) -> list[tuple[StockTakeItem, RowAway]]:
    """Before a count is closed: top up what is recorded, and name what is not.

    Returns the rows whose held goods nobody has answered for. An asset that
    is out and was not counted keeps the name of whoever has it, for the
    report.
    """
    view = await _View.read_async(db, organization_id, rows)
    for row in rows:
        _write(row, view.settled(row, Answer()), tolerance_percent)
    return unanswered(rows)


def unanswered(rows: Iterable[StockTakeItem]) -> list[tuple[StockTakeItem, RowAway]]:
    """The settled *rows* whose held goods nobody has answered for."""
    settled = [(row, RowAway.model_validate(row.away)) for row in rows if row.away]
    return [(row, away) for row, away in settled if away.ask_quantity > 0]


def refuse_unanswered(
    waiting: Sequence[tuple[StockTakeItem, RowAway]], message_key: str
) -> None:
    """Refuse while a row waits for the answer about held goods, naming them.

    Only the person at the shelf knows whether the goods held for a document
    were among those counted, so neither answer is assumed.
    """
    if not waiting:
        return
    raise ConflictException(
        code='STOCK_TAKE_HELD_UNANSWERED',
        message=get_plural_error_message(
            message_key,
            len(waiting),
            get_current_lang(),
            count=len(waiting),
            lines='; '.join(
                f'{row.item_name} ({_plain(away.ask_quantity)}: '
                f'{", ".join(away.ask_for)})'
                for row, away in waiting
            ),
        ),
        details={
            'held_items': [
                {
                    'item_id': str(row.item_id),
                    'item_name': row.item_name,
                    'held_quantity': str(away.ask_quantity),
                    'held_for': away.ask_for,
                }
                for row, away in waiting
            ]
        },
    )


def _plain(quantity: Decimal) -> str:
    """The quantity without the column's trailing zeros."""
    return f'{quantity.normalize():f}'


async def current_async(
    db: AsyncSession,
    organization_id: UUID,
    rows: Sequence[StockTakeItem],
    records: dict[UUID, ItemDTO],
) -> dict[UUID, RowAway]:
    """What is away on each row as things stand now, for a screen. Reads only."""
    view = await _View.read_async(db, organization_id, rows, records)
    current: dict[UUID, RowAway] = {}
    for row in rows:
        away = view.settled(row, Answer())
        if away is not None:
            current[row.id] = away[0]
    return current


async def out_record_ids_async(
    db: AsyncSession, organization_id: UUID, record_ids: Iterable[UUID | None]
) -> set[UUID]:
    """The records among *record_ids* that are assets out right now."""
    ids = list({record_id for record_id in record_ids if record_id is not None})
    if not ids:
        return set()
    records = await core_api.items.get_many_async(db, organization_id, ids)
    goods = await away_goods_async(db, organization_id, list(records.values()))
    return {entry.record_id for entry in goods if entry.record_id is not None}


async def out_uncounted_async(
    db: AsyncSession, organization_id: UUID, stock_takes: Sequence[StockTake]
) -> Counter[UUID]:
    """How many uncounted rows of each count are assets that are out.

    An open count is read as things stand now; any other keeps what it closed
    with.
    """
    still_open = {
        stock_take.id
        for stock_take in stock_takes
        if stock_take.status == StockTakeStatus.IN_PROGRESS
    }
    recorded_out = StockTakeItem.away['out_with'].astext.isnot(None)
    rows = (
        await db.execute(
            select(StockTakeItem.stock_take_id, StockTakeItem.item_id).where(
                StockTakeItem.stock_take_id.in_([st.id for st in stock_takes]),
                StockTakeItem.counted_quantity.is_(None),
                or_(
                    StockTakeItem.stock_take_id.in_(still_open),
                    and_(StockTakeItem.stock_take_id.notin_(still_open), recorded_out),
                ),
            )
        )
    ).all()
    out = await out_record_ids_async(
        db,
        organization_id,
        [record_id for stock_take_id, record_id in rows if stock_take_id in still_open],
    )
    return Counter(
        stock_take_id
        for stock_take_id, record_id in rows
        if stock_take_id not in still_open or record_id in out
    )


class _View:
    """The rows of some shelves beside what is away from them."""

    def __init__(
        self,
        rows: Sequence[StockTakeItem],
        records: dict[UUID, ItemDTO],
        goods: Collection[AwayGoods],
    ) -> None:
        self._rows = rows
        self._records = records
        self._of_record = {g.record_id: g for g in goods if g.record_id is not None}
        self._of_grain = _by_grain(goods, records.values())

    @classmethod
    async def read_async(
        cls,
        db: AsyncSession,
        organization_id: UUID,
        rows: Sequence[StockTakeItem],
        records: dict[UUID, ItemDTO] | None = None,
    ) -> _View:
        if records is None:
            records = await core_api.items.get_many_async(
                db, organization_id, [r.item_id for r in rows if r.item_id]
            )
        goods = await away_goods_async(db, organization_id, list(records.values()))
        return cls(rows, records, goods)

    def settled(
        self, row: StockTakeItem, answer: Answer
    ) -> tuple[RowAway, Decimal] | None:
        """The row's ``away`` and ``away_quantity``; None with nothing to say."""
        record = self._records.get(row.item_id) if row.item_id else None
        # A row moved to where its unit was found is not short of anything, and
        # what is away from another shelf explains no shortage on this one.
        if (
            record is None
            or row.expected_location_id is not None
            or row.storage_location_id not in (None, record.location_id)
        ):
            return None
        goods = self._goods_of(record)
        stored = (
            RowAway.model_validate(row.away)
            if row.away and not answer.new_count
            else RowAway()
        )
        # An asset that is out has its own quantity away, whatever its twins
        # claim of the goods they share.
        others = (
            self._claimed_by_others(row, record)
            if goods.out_with is None
            else (_ZERO, _ZERO)
        )
        if row.counted_quantity is None:
            return _uncounted(goods, others)
        # A serial unit, an asset and an opened package hold no more than they
        # do, and a twin still to be counted may be short of the picked goods.
        only_the_shortfall = _holds_no_more(row, record) or self._twin_waits(
            row, record
        )
        return _counted(
            row,
            goods,
            stored,
            others,
            answer,
            only_the_shortfall=only_the_shortfall,
        )

    def _goods_of(self, record: ItemDTO) -> _Goods:
        unit = self._of_record.get(record.id)
        if unit is not None:
            return _Goods(picked=unit.quantity, out_with=unit.holder)
        entries = self._of_grain.get(_grain(record), [])
        picked = [e for e in entries if e.off_the_shelf]
        held = [e for e in entries if not e.off_the_shelf]
        return _Goods(
            picked=sum((e.quantity for e in picked), _ZERO),
            held=sum((e.quantity for e in held), _ZERO),
            picked_for=_names(e.holder for e in picked),
            held_for=_names(e.holder for e in held),
        )

    def _claimed_by_others(
        self, row: StockTakeItem, record: ItemDTO
    ) -> tuple[Decimal, Decimal]:
        """What the other rows of this grain count as picked, and as answered.

        A row whose asset is out claims nothing of them: what is away on it is
        its own record.
        """
        picked = held = _ZERO
        for other, _ in self._twins(row, record):
            if not other.away:
                continue
            away = RowAway.model_validate(other.away)
            if away.out_with is not None:
                continue
            picked += away.picked_quantity
            held += away.held_quantity
        return picked, held

    def _twin_waits(self, row: StockTakeItem, record: ItemDTO) -> bool:
        """Whether another row of this grain can still take picked goods."""
        return any(
            other.counted_quantity is None
            and not _holds_no_more(other, theirs)
            and self._goods_of(theirs).out_with is None
            for other, theirs in self._twins(row, record)
        )

    def _twins(
        self, row: StockTakeItem, record: ItemDTO
    ) -> Iterator[tuple[StockTakeItem, ItemDTO]]:
        """The other rows of *record*'s grain, each with its own record."""
        for other in self._rows:
            if other is row or other.item_id is None:
                continue
            theirs = self._records.get(other.item_id)
            if theirs is not None and _grain(theirs) == _grain(record):
                yield other, theirs


def _holds_no_more(row: StockTakeItem, record: ItemDTO) -> bool:
    return (
        bool(record.serial_number)
        or is_an_asset(record)
        or is_open_remainder(row.system_quantity)
    )


def _grain(record: ItemDTO) -> _Grain:
    return (record.template_id, record.location_id, record.lot_id, record.owner_id)


def _by_grain(
    goods: Collection[AwayGoods], records: Iterable[ItemDTO]
) -> dict[_Grain, list[AwayGoods]]:
    """Give each quantity of stock to one group of records.

    That of its own batch and owner, or, when no record of the count stands
    for them, the first group of the product on the shelf.
    """
    grains = sorted({_grain(record) for record in records}, key=str)
    of_grain: dict[_Grain, list[AwayGoods]] = {}
    for entry in goods:
        if entry.record_id is not None or entry.location_id is None:
            continue
        own = (entry.template_id, entry.location_id, entry.lot_id, entry.owner_id)
        if own not in grains:
            beside = [g for g in grains if g[:2] == own[:2]]
            if not beside:
                continue
            own = beside[0]
        of_grain.setdefault(own, []).append(entry)
    return of_grain


def _names(holders: Iterable[str]) -> tuple[str, ...]:
    return tuple(sorted({holder for holder in holders if holder}))


def _uncounted(
    goods: _Goods, others: tuple[Decimal, Decimal]
) -> tuple[RowAway, Decimal] | None:
    picked = max(goods.picked - others[0], _ZERO)
    if goods.out_with is None and not picked:
        return None
    return (
        RowAway(
            out_with=goods.out_with,
            picked_quantity=picked,
            picked_for=list(goods.picked_for),
        ),
        _ZERO,
    )


def _counted(
    row: StockTakeItem,
    goods: _Goods,
    stored: RowAway,
    others: tuple[Decimal, Decimal],
    answer: Answer,
    *,
    only_the_shortfall: bool,
) -> tuple[RowAway, Decimal] | None:
    counted = row.counted_quantity or _ZERO
    system = row.system_quantity or _ZERO
    shortfall = max(system - counted, _ZERO)
    away = stored.model_copy()
    # A record that is out is added whenever it was not found. A pick is added
    # as it stood when the number was counted: one made afterwards may have
    # taken goods the count had already missed.
    if goods.out_with is not None and shortfall:
        away.out_with = goods.out_with
        away.picked_quantity = min(goods.picked, shortfall)
    elif answer.new_count and goods.out_with is None:
        picked = max(goods.picked - others[0], _ZERO)
        away.picked_quantity = min(picked, shortfall) if only_the_shortfall else picked
        away.picked_for = list(goods.picked_for) if away.picked_quantity else []
    open_quantity = _ZERO
    if away.picked_quantity + away.held_added < shortfall:
        claimed = max(goods.picked + goods.held - others[0] - others[1], _ZERO)
        open_quantity = max(
            min(claimed, system) - away.picked_quantity - away.held_quantity, _ZERO
        )
    if answer.held_counted is not None and (open_quantity or away.held_quantity):
        _answer_held(
            away,
            open_quantity,
            _names((*goods.picked_for, *goods.held_for)),
            answer.held_counted,
        )
        open_quantity = _ZERO
    away.ask_quantity = open_quantity
    away.ask_for = (
        list(_names((*goods.picked_for, *goods.held_for))) if open_quantity else []
    )
    if away == RowAway():
        return None
    return away, away.picked_quantity + away.held_added


def _answer_held(
    away: RowAway,
    open_quantity: Decimal,
    holders: tuple[str, ...],
    held_counted: bool,
) -> None:
    """Record on *away* whether the held goods were among those counted.

    *open_quantity* is what was waiting for the answer; with none waiting, the
    answer replaces the one already given.
    """
    if open_quantity:
        away.held_quantity += open_quantity
        away.held_for = list(_names((*away.held_for, *holders)))
        if not held_counted:
            away.held_added += open_quantity
    else:
        away.held_added = _ZERO if held_counted else away.held_quantity
    away.held_counted = held_counted


def _write(
    row: StockTakeItem,
    settled: tuple[RowAway, Decimal] | None,
    tolerance_percent: Decimal | None,
) -> None:
    before = row.away_quantity or _ZERO
    if settled is None:
        row.away, added = None, _ZERO
    else:
        away, added = settled
        row.away = away.model_dump(mode='json')
    row.away_quantity = added.quantize(_STEP)
    if settled is not None or before:
        row.flag_discrepancy(tolerance_percent)
