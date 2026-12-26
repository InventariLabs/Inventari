"""What documents have picked off a shelf, or hold on it, for Core's readers.

A confirmed dispatch or transfer posts nothing until it is completed, so the
books still count what a picker has already put in the box. A line's picked
quantity (``done_quantity``) says how much that is; a reservation the pick has
not reached says only that somebody is owed the goods, which may or may not
still be on the shelf.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from decimal import Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.contracts import ItemDTO, ReservationDTO
from app.core.module_sdk import AwayGoods
from app.core.public_api import core_api

from ._wms_line_utils import _line_template_id
from ._wms_session_close import _lots_picked_async
from .document_types import is_dispatch, is_transfer
from .models import (
    Document,
    DocumentLine,
    DocumentStatus,
    WmsPickLine,
    WmsPickSession,
)

_ZERO = Decimal(0)


@dataclass(frozen=True, kw_only=True)
class _Picked:
    """One quantity a document line has off its shelf, in the stock unit."""

    document_id: UUID
    number: str
    template_id: UUID
    #: Where the picker took it from, when a pick or the line says so.
    taken_from: UUID | None
    #: Where the document takes its goods from otherwise.
    usual_shelf: UUID | None
    lot_id: UUID | None
    quantity: Decimal


async def away_goods_async(
    db: AsyncSession, organization_id: UUID, records: Sequence[ItemDTO]
) -> list[AwayGoods]:
    """What documents have picked or hold on the shelves of *records*."""
    shelves = {(r.template_id, r.location_id) for r in records if r.template_id}
    templates = {template_id for template_id, _ in shelves}
    if not shelves:
        return []
    reservations = [
        row
        for row in await core_api.stock.list_shelf_reservations_async(
            db, organization_id, {location_id for _, location_id in shelves}
        )
        if row.product_template_id in templates
    ]
    numbers = await _document_numbers_async(
        db, organization_id, {row.document_id for row in reservations}
    )
    away = _share(
        await _picked_async(db, organization_id, templates),
        [row for row in reservations if row.document_id in numbers],
        numbers,
    )
    return [a for a in away if (a.template_id, a.location_id) in shelves]


def _share(
    picked: list[_Picked],
    reservations: list[ReservationDTO],
    numbers: dict[UUID, str],
) -> list[AwayGoods]:
    """The picked quantities, then what each document holds and has not picked.

    A pick uses up its own document's hold, the hold on the shelf it was taken
    from first. What the document held elsewhere is used up too: it needs no
    more than that from anywhere.
    """
    left = {row.id: row.quantity for row in reservations}
    away: list[AwayGoods] = []
    for part in picked:
        away.extend(_use_up(part, reservations, left))
    away.extend(
        AwayGoods(
            quantity=left[row.id],
            holder=numbers[row.document_id],
            off_the_shelf=False,
            template_id=row.product_template_id,
            location_id=row.location_id,
            lot_id=row.lot_id,
            owner_id=row.owner_id,
        )
        for row in reservations
        if left[row.id] > _ZERO
    )
    return away


def _use_up(
    part: _Picked, reservations: list[ReservationDTO], left: dict[UUID, Decimal]
) -> list[AwayGoods]:
    """Take *part* out of its document's holds, naming each shelf it left."""
    shelf = part.taken_from or part.usual_shelf
    own = sorted(
        (
            row
            for row in reservations
            if row.document_id == part.document_id
            and row.product_template_id == part.template_id
        ),
        key=lambda row: (
            shelf not in (None, row.location_id),
            part.lot_id not in (None, row.lot_id),
        ),
    )
    away: list[AwayGoods] = []
    needed = part.quantity
    for row in own:
        taken = min(needed, left[row.id])
        if taken <= _ZERO:
            continue
        left[row.id] -= taken
        needed -= taken
        away.append(
            _off_the_shelf(
                part,
                taken,
                part.taken_from or row.location_id,
                part.lot_id or row.lot_id,
                row.owner_id,
            )
        )
    if needed > _ZERO and shelf is not None:
        away.append(_off_the_shelf(part, needed, shelf, part.lot_id, None))
    return away


def _off_the_shelf(
    part: _Picked,
    quantity: Decimal,
    location_id: UUID | None,
    lot_id: UUID | None,
    owner_id: UUID | None,
) -> AwayGoods:
    return AwayGoods(
        quantity=quantity,
        holder=part.number,
        off_the_shelf=True,
        template_id=part.template_id,
        location_id=location_id,
        lot_id=lot_id,
        owner_id=owner_id,
    )


async def _picked_async(
    db: AsyncSession, organization_id: UUID, templates: set[UUID]
) -> list[_Picked]:
    """What the confirmed dispatches and transfers have picked of *templates*."""
    documents = await db.scalars(
        select(Document)
        .options(selectinload(Document.lines).selectinload(DocumentLine.item))
        .where(
            Document.organization_id == organization_id,
            Document.status == DocumentStatus.CONFIRMED.value,
            Document.lines.any(DocumentLine.done_quantity > 0),
        )
        .order_by(Document.number)
    )
    lines = [
        (document, line, template_id)
        for document in documents.all()
        if is_dispatch(document.type) or is_transfer(document.type)
        for line in document.lines
        if line.done_quantity > 0
        and (template_id := _line_template_id(line)) in templates
    ]
    open_picks = await _open_pick_lines_async(
        db, organization_id, [line.id for _, line, _ in lines]
    )
    picked: list[_Picked] = []
    for document, line, template_id in lines:
        pick = open_picks.get(line.id)
        item_shelf = line.item.storage_location_id if line.item else None
        for lot_id, quantity in await _by_batch_async(
            db, organization_id, template_id, line, pick
        ):
            picked.append(
                _Picked(
                    document_id=document.id,
                    number=document.number,
                    template_id=template_id,
                    taken_from=(pick.location_id if pick else None)
                    or line.source_location_id,
                    usual_shelf=document.source_location_id or item_shelf,
                    lot_id=lot_id,
                    quantity=await core_api.uoms.to_stock_uom_async(
                        db, organization_id, template_id, quantity, line.uom_id
                    ),
                )
            )
    return picked


async def _open_pick_lines_async(
    db: AsyncSession, organization_id: UUID, line_ids: list[UUID]
) -> dict[UUID, WmsPickLine]:
    """The pick lines of the sessions still under way, by document line."""
    if not line_ids:
        return {}
    rows = await db.scalars(
        select(WmsPickLine)
        .join(WmsPickSession, WmsPickSession.id == WmsPickLine.session_id)
        .where(
            WmsPickSession.organization_id == organization_id,
            WmsPickSession.status.in_(('active', 'paused')),
            WmsPickLine.document_line_id.in_(line_ids),
        )
    )
    return {row.document_line_id: row for row in rows.all()}


async def _by_batch_async(
    db: AsyncSession,
    organization_id: UUID,
    template_id: UUID,
    line: DocumentLine,
    pick: WmsPickLine | None,
) -> list[tuple[UUID | None, Decimal]]:
    """The line's picked quantity, split by the batch it came from.

    An open pick knows it scan by scan; otherwise the line names one batch,
    or none.
    """
    parts: list[tuple[UUID | None, Decimal]] = []
    if pick is not None:
        parts = [
            (lot_id, quantity)
            for lot_id, _, quantity in await _lots_picked_async(db, pick)
        ]
    rest = line.done_quantity - sum((quantity for _, quantity in parts), _ZERO)
    if rest > _ZERO:
        lot = (
            await core_api.stock.get_lot_by_name_async(
                db, organization_id, template_id, line.batch_number
            )
            if line.batch_number
            else None
        )
        parts.append((lot.id if lot else None, rest))
    return parts


async def _document_numbers_async(
    db: AsyncSession, organization_id: UUID, document_ids: set[UUID]
) -> dict[UUID, str]:
    if not document_ids:
        return {}
    rows = await db.execute(
        select(Document.id, Document.number).where(
            Document.organization_id == organization_id,
            Document.id.in_(document_ids),
        )
    )
    return dict(rows.tuples().all())
