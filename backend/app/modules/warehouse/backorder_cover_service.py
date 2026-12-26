"""Whether the stock a backorder draft waits for is on the shelves now.

Not stored: the draft's lines are read against the issuing shelves at that
moment, so no route that raises stock has to know a draft exists.

Stock counts as the dispatch would draw it (``plan_draw_async``), under the
draft's source zone when it names one. Receiving areas and the quarantine shelf
are left out: nothing is issued from them.
"""

from __future__ import annotations

from collections.abc import Iterator
from decimal import Decimal
from typing import Literal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import DrawQuestionDTO
from app.core.public_api import core_api

from . import document_types as dt
from ._receiving_area import list_receiving_modes_async
from ._wms_line_utils import _line_template_id
from .document_profile_service import get_profile
from .models import Document, DocumentLine

StockCover = Literal['full', 'partial', 'none']

_ZERO = Decimal('0')

#: Product, the shelves it may come from (``None``: all) and the line's batch.
_FreeKey = tuple[UUID, tuple[UUID, ...] | None, UUID | None]


async def _not_issued_from_async(db: AsyncSession, org_id: UUID) -> set[UUID]:
    """The receiving areas and the quarantine shelf, with everything under them."""
    roots = [
        row.receiving_location_id
        for row in await list_receiving_modes_async(db, org_id)
        if row.receiving_location_id is not None
    ]
    profile = await get_profile(db, org_id)
    if profile is not None and profile.quarantine_location_id is not None:
        roots.append(profile.quarantine_location_id)
    shelves = set(roots)
    for root in roots:
        shelves.update(await core_api.locations.descendant_ids_async(db, org_id, root))
    return shelves


def _short_lines(draft: Document) -> Iterator[tuple[DocumentLine, UUID, Decimal]]:
    """The draft's lines still owed, each with its product and how much."""
    for line in draft.lines:
        # A line naming only a record takes the record's product.
        template_id = _line_template_id(line)
        needed = line.expected_quantity - (line.done_quantity or _ZERO)
        if template_id is not None and needed > 0:
            yield line, template_id, needed


def _lot_name(line: DocumentLine) -> str | None:
    return line.serial_number or line.batch_number


def _free_key(
    draft: Document,
    line: DocumentLine,
    template_id: UUID,
    shelves_of: dict[UUID, tuple[UUID, ...]],
    lot_ids: dict[tuple[UUID, str], UUID],
) -> _FreeKey:
    name = _lot_name(line)
    lot_id = lot_ids.get((template_id, name)) if name else None
    return (template_id, shelves_of.get(draft.id), lot_id)


async def _zone_shelves_async(
    db: AsyncSession, org_id: UUID, drafts: list[Document]
) -> dict[UUID, tuple[UUID, ...]]:
    """The shelves each draft with a source zone draws from."""
    # The zone's places at a partner count only for that partner.
    draws = {
        draft.id: (draft.source_location_id, draft.partner_id)
        for draft in drafts
        if draft.source_location_id is not None
    }
    zones = await core_api.locations.shelves_of_zones_async(
        db, org_id, set(draws.values())
    )
    return {draft_id: tuple(zones[draw]) for draft_id, draw in draws.items()}


async def _named_lots_async(
    db: AsyncSession, org_id: UUID, drafts: list[Document]
) -> dict[tuple[UUID, str], UUID]:
    """The batches of the products whose lines name one, by product and name."""
    named = {
        template_id
        for draft in drafts
        for line, template_id, _ in _short_lines(draft)
        if _lot_name(line)
    }
    if not named:
        return {}
    lots = await core_api.stock.list_lots_async(
        db, org_id, product_template_ids=list(named)
    )
    return {(lot.product_template_id, lot.name): lot.id for lot in lots}


async def _free_for_lines_async(
    db: AsyncSession,
    org_id: UUID,
    drafts: list[Document],
    shelves_of: dict[UUID, tuple[UUID, ...]],
    lot_ids: dict[tuple[UUID, str], UUID],
    excluded: frozenset[UUID],
) -> dict[_FreeKey, Decimal]:
    """What the shelves have free for every line of every draft, read at once.

    Lines naming an unrecorded batch share a key with lines naming none; the
    first, in draft order, answers for all: zero if it names a batch.
    """
    free: dict[_FreeKey, Decimal] = {}
    asked: list[_FreeKey] = []
    for draft in drafts:
        for line, template_id, _ in _short_lines(draft):
            key = _free_key(draft, line, template_id, shelves_of, lot_ids)
            if key in free:
                continue
            free[key] = _ZERO
            if key[2] is not None or not _lot_name(line):
                asked.append(key)
    answers = await core_api.stock.free_for_draws_async(
        db,
        org_id,
        [
            DrawQuestionDTO(
                product_template_id=template_id,
                among_shelves=shelves,
                excluding_shelves=excluded,
                lot_id=lot_id,
                any_owner=True,
            )
            for template_id, shelves, lot_id in asked
        ],
    )
    return free | dict(zip(asked, answers, strict=True))


async def backorder_cover_async(
    db: AsyncSession, org_id: UUID, drafts: list[Document]
) -> dict[UUID, StockCover]:
    """How much of each outbound draft the shelves cover now.

    ``full``: every line; ``none``: no line at all; else ``partial``. Lines of one
    product share what is free. Inbound drafts are left out.
    """
    outbound = [
        draft
        for draft in drafts
        if dt.is_dispatch(draft.type) or dt.is_transfer(draft.type)
    ]
    if not outbound:
        return {}
    excluded = frozenset(await _not_issued_from_async(db, org_id))
    shelves_of = await _zone_shelves_async(db, org_id, outbound)
    lot_ids = await _named_lots_async(db, org_id, outbound)
    free = await _free_for_lines_async(
        db, org_id, outbound, shelves_of, lot_ids, excluded
    )
    covers: dict[UUID, StockCover] = {}
    for draft in outbound:
        left: dict[_FreeKey, Decimal] = {}
        wanted = covered = _ZERO
        for line, template_id, needed in _short_lines(draft):
            key = _free_key(draft, line, template_id, shelves_of, lot_ids)
            try:
                needed = await core_api.uoms.to_stock_uom_async(
                    db, org_id, template_id, needed, line.uom_id
                )
            except ValueError:
                # Units that do not convert: nothing is promised for this line.
                wanted += 1
                continue
            available = left.setdefault(key, free[key])
            taken = min(needed, available)
            left[key] = available - taken
            wanted += needed
            covered += taken
        if wanted > 0:
            covers[draft.id] = (
                'full' if covered >= wanted else 'partial' if covered > 0 else 'none'
            )
    return covers
