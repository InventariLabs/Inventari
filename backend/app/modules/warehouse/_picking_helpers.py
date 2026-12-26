"""What picking adds to the shared session machine in ``_wms_session_ops``.

The line helpers are public here on purpose: the unit tests pin them.
"""

from __future__ import annotations

from decimal import Decimal
from typing import NamedTuple
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.contracts import PickOrderLineDTO, PickOrderLocationDTO, StorageDTO
from app.core.db_utils import acquire_advisory_lock
from app.core.exceptions import ServiceRejectionError
from app.core.public_api import core_api

from . import document_types as dt
from ._stock_executor_helpers import line_source_shelf
from ._types import PickLineFields
from ._wms_direction import PICKING
from ._wms_line_utils import (  # noqa: F401  (re-exported for existing importers)
    _get_active_session_async,
    _line_template_id,
    _resolve_lot_name,
    _resolve_product_name,
    _resolve_uom_symbol,
    mark_worked_on,
    shelf_caption,
)
from ._wms_session_access import _holder_name_async
from ._wms_session_close import journal_session_async, lot_covers_async
from ._wms_session_ops import (
    SessionHeldByOtherUserError,
    get_session_async,
    list_sessions_for_document_async,
    load_document_async,
    open_session_async,
    open_session_holding_async,
    start_session_async,
)
from .models import (
    Document,
    DocumentLine,
    DocumentStatus,
    WmsPickLine,
    WmsPickSession,
)
from .pick_order_strategies import resolve_pick_order_strategy_async
from .pre_post_checks import lift_a_stood_down_hold_async

#: Document types a picking session may be started on.
PICKABLE_TYPES = {'OUT', 'WZ', 'RW', 'INTERNAL_OUT', 'INT', 'MM'}


async def start_pick_session_async(
    db: AsyncSession,
    document_id: UUID,
    org_id: UUID,
    user_id: UUID,
) -> WmsPickSession:
    session = await start_session_async(
        db,
        PICKING,
        document_id,
        org_id,
        user_id,
        is_supported=_supports_picking,
        line_fields=_pick_line_fields_async,
        sort_lines=_assign_optimized_pick_order_async,
    )
    await db.flush()
    await db.refresh(session, ['lines'])
    return session


async def start_pick_session_over_documents_async(
    db: AsyncSession,
    document_ids: list[UUID],
    org_id: UUID,
    user_id: UUID,
) -> WmsPickSession:
    """One session over several confirmed dispatches, or the one already open.

    Each document must be this organization's, a confirmed, approved dispatch
    that no other session holds. The first that fails refuses the whole start by
    name, so nobody gets a session over part of the selection.

    If the caller's own session already holds every document asked for, it is
    returned, so a closed sheet can be walked on from its scans. A selection it
    does not fully cover, or a session of somebody else's, stays refused.
    """
    ordered = list(dict.fromkeys(document_ids))
    # One lock order, or two starts over overlapping selections could deadlock.
    for document_id in sorted(ordered):
        await acquire_advisory_lock(db, f'{PICKING.lock_prefix}:{document_id}')

    docs: list[Document] = []
    # A held document does not refuse yet: whether one open session holds the
    # whole selection is known only after the last one. The refusal names the
    # first held document in the caller's order.
    held: list[tuple[Document, WmsPickSession]] = []
    for document_id in ordered:
        doc = await load_document_async(
            db, org_id, document_id, confirmed_only=False, for_update=True
        )
        if doc is None:
            raise ServiceRejectionError(
                'wms_pick_document_not_found', document=str(document_id)
            )
        # Parked for a module switched off since: worked as confirmed.
        await lift_a_stood_down_hold_async(db, org_id, doc, user_id)
        if doc.status != DocumentStatus.CONFIRMED.value:
            raise ServiceRejectionError(
                'wms_pick_document_not_confirmed', number=doc.number
            )
        if not dt.is_dispatch(doc.type):
            raise ServiceRejectionError(
                'wms_pick_document_not_dispatch', number=doc.number
            )
        open_session = await open_session_holding_async(db, org_id, doc.id)
        if open_session is not None:
            held.append((doc, open_session))
        docs.append(doc)

    if len(held) == len(ordered) and len({session.id for _, session in held}) == 1:
        session = held[0][1]
        if session.assigned_to == user_id:
            # A reopened session counts as running: its idle clock restarts.
            mark_worked_on(session)
            await db.refresh(session, ['lines'])
            return session

    if held:
        doc, open_session = held[0]
        mine = open_session.assigned_to == user_id
        raise SessionHeldByOtherUserError(
            open_session.id,
            await _holder_name_async(db, org_id, open_session.assigned_to),
            'wms_pick_document_in_own_session'
            if mine
            else 'wms_pick_document_in_session',
            document_id=doc.id,
            mine=mine,
            number=doc.number,
        )

    session = await open_session_async(
        db,
        PICKING,
        docs,
        org_id,
        user_id,
        line_fields=_pick_line_fields_async,
        sort_lines=_assign_optimized_pick_order_async,
    )
    await journal_session_async(db, session, user_id, docs)
    # The request owns the commit (``get_async_db`` commits on success).
    await db.refresh(session, ['lines'])
    return session


async def get_pick_session_async(
    db: AsyncSession,
    session_id: UUID,
    org_id: UUID,
) -> WmsPickSession | None:
    return await get_session_async(db, session_id, org_id)


async def list_pick_sessions_for_document_async(
    db: AsyncSession,
    document_id: UUID,
    org_id: UUID,
) -> list[WmsPickSession]:
    return await list_sessions_for_document_async(
        db, document_id, org_id, inbound_only=False
    )


def _supports_picking(doc_type: str) -> bool:
    return doc_type in PICKABLE_TYPES


async def _pick_line_fields_async(
    db: AsyncSession, line: DocumentLine, doc: Document
) -> PickLineFields:
    """The line's group, lot and shelf text.

    The organization is the document's: it was fetched under it.
    """
    org_id = doc.organization_id
    return {
        **await _assign_pick_group_async(db, org_id, line, doc),
        'bin_location': await _resolve_bin_location_async(db, line, doc, org_id),
        'location_id': _line_location_id(line, doc),
    }


def _line_location_id(line: DocumentLine, doc: Document) -> UUID | None:
    """The shelf the picker is sent to for this line: the line's own pin, else the document's.

    The record is read only when neither names a shelf, the one place the
    line's own stock decides the shelf.
    """
    if line.source_location_id is not None or doc.source_location_id is not None:
        return line_source_shelf(line, doc, None)
    return line_source_shelf(line, doc, line.item)


async def _location_chain_async(
    db: AsyncSession,
    org_id: UUID,
    location_id: UUID,
    cache: dict[UUID, StorageDTO | None],
) -> list[StorageDTO]:
    """The location and its ancestors, the outermost first.

    Guarded against cycles in parent links, which older data can hold.
    """
    chain: list[StorageDTO] = []
    seen: set[UUID] = set()
    current: UUID | None = location_id
    while current is not None and current not in seen:
        seen.add(current)
        if current not in cache:
            cache[current] = await core_api.locations.get_async(db, org_id, current)
        loc = cache[current]
        if loc is None:
            break
        chain.append(loc)
        current = loc.parent_id
    chain.reverse()
    return chain


async def _assign_pick_group_async(
    db: AsyncSession, org_id: UUID, line: DocumentLine, doc: Document
) -> PickLineFields:
    """The group and lot this line plans from.

    The document's own reservation counts as available to it, so a line wholly
    reserved on the first lot still plans that lot.

    Empty for a line with no product or a shelf never stocked: no group or lot,
    and the document decides the match at scan time.
    """
    template_id = _line_template_id(line)
    if not template_id:
        return {}

    group = await core_api.stock.find_best_pick_group_for_picking_async(
        db,
        org_id,
        template_id,
        _line_location_id(line, doc),
        except_document_id=doc.id,
    )
    if group is None:
        return {}
    fields: PickLineFields = {
        'anchor_id': group.anchor_id,
        'lot_id': group.lot_id,
        # The batch's date, or the record's own for stock with no batch.
        'expiry_date': group.expiry_date,
    }
    if group.lot_id is not None:
        if await lot_covers_async(
            db, doc, line, template_id, group.lot_id, line.quantity
        ):
            # The picker reads the planned batch from the row; a batch the
            # document line names is read from that line.
            fields['planned_lot_name'] = await _lot_name_async(db, org_id, group.lot_id)
        else:
            # No batch covers the whole line: plan none, so the strategy serves
            # it across batches.
            fields['lot_id'] = None
            fields['expiry_date'] = None
    return fields


async def _lot_name_async(db: AsyncSession, org_id: UUID, lot_id: UUID) -> str | None:
    lot = await core_api.stock.get_lot_async(db, org_id, lot_id)
    return lot.name if lot is not None else None


class WalkedLine(NamedTuple):
    """One line the walk is asked to order.

    ``key`` is how the caller finds it again: a pick line's id on a session, a
    document line's before picking.
    """

    key: UUID
    line: DocumentLine
    doc: Document
    product_name: str | None
    quantity: Decimal
    lot_name: str | None
    bin_location: str | None


async def walk_order_async(
    db: AsyncSession, org_id: UUID, lines: list[WalkedLine]
) -> dict[UUID, int]:
    """Each line's place in the walk, by key.

    The session screen and the paper pick list both use it, so they agree. The
    order is a strategy (``pick_order_strategies``) the organization picks in the
    warehouse settings. The default goes by location numbers, ancestors first;
    a level with no number follows the numbered ones, ties go by code then name,
    and lines with no location are last.
    """
    if not lines:
        return {}
    strategy = await resolve_pick_order_strategy_async(db, org_id)
    cache: dict[UUID, StorageDTO | None] = {}
    walked: list[PickOrderLineDTO] = []
    for entry in lines:
        location_id = _line_location_id(entry.line, entry.doc)
        chain = (
            await _location_chain_async(db, org_id, location_id, cache)
            if location_id is not None
            else []
        )
        walked.append(
            PickOrderLineDTO(
                id=entry.key,
                product_template_id=_line_template_id(entry.line),
                product_name=entry.product_name,
                quantity=entry.quantity,
                lot_name=entry.lot_name,
                location_id=location_id,
                location_path=[
                    PickOrderLocationDTO(
                        id=loc.id,
                        sequence=loc.sequence,
                        short_code=loc.short_code,
                        name=loc.name,
                    )
                    for loc in chain
                ],
                bin_location=entry.bin_location,
            )
        )
    return {line.id: i for i, line in enumerate(await strategy(db, org_id, walked))}


async def _assign_optimized_pick_order_async(
    db: AsyncSession, session_id: UUID
) -> None:
    """Order the lines the way the organization walks the warehouse.

    Each line is read through its own document: one session can span several.
    """
    rows = (
        await db.execute(
            select(WmsPickLine, DocumentLine, Document)
            .join(DocumentLine, DocumentLine.id == WmsPickLine.document_line_id)
            .join(Document, Document.id == DocumentLine.document_id)
            .where(WmsPickLine.session_id == session_id)
            .order_by(WmsPickLine.pick_order)
            .options(selectinload(DocumentLine.item))
        )
    ).all()
    if rows:
        order = await walk_order_async(
            db,
            rows[0][2].organization_id,
            [
                WalkedLine(
                    pick_line.id,
                    line,
                    doc,
                    pick_line.product_name,
                    pick_line.expected_quantity,
                    pick_line.lot_name,
                    pick_line.bin_location,
                )
                for pick_line, line, doc in rows
            ],
        )
        for pick_line, _, _ in rows:
            pick_line.pick_order = order[pick_line.id]
    await db.flush()


async def _resolve_bin_location_async(
    db: AsyncSession, line: DocumentLine, doc: Document, org_id: UUID
) -> str | None:
    """The shelf as the floor reads it: its code and name.

    Both, since screens elsewhere show the name; either is dropped when unset.
    """
    parts = []
    location_id = _line_location_id(line, doc)
    if location_id:
        loc = await core_api.locations.get_async(db, org_id, location_id)
        if loc:
            parts.append(shelf_caption(loc))
    if line.sku:
        # Labelled: joined bare it would read as one more location level.
        parts.append(f'SKU {line.sku}')
    return ' · '.join(parts) if parts else None
