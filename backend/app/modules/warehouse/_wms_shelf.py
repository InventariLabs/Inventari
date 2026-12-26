"""Confirming the shelf by scan: the rule both WMS directions answer to.

With ``confirm_shelf_by_scan`` on, a session expects the shelf's label before the
product on it. The setting is read once at session start and kept on the session,
so it does not change under a worker.

The caller passes the expected shelf: picking plans it at session start,
receiving takes it from the putaway plan, which moves as the session runs.
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.public_api import core_api

from ._types import ScanAnswer
from ._wms_direction import WmsDirection
from ._wms_line_utils import shelf_caption
from ._wms_scan_ops import scan_response
from ._wms_session_close import DESTINATION_SCANNED_KEY, close_session_if_complete_async
from .models import WmsPickLine, WmsPickSession

#: Session ``meta_data`` keys: the setting at start, and the last shelf scanned.
CONFIRM_KEY = 'confirm_shelf'
SHELF_KEY = 'shelf_id'


def shelf_scan_required(session: WmsPickSession) -> bool:
    return bool((session.meta_data or {}).get(CONFIRM_KEY))


def confirmed_shelf_id(session: WmsPickSession) -> UUID | None:
    raw = (session.meta_data or {}).get(SHELF_KEY)
    return UUID(raw) if raw else None


async def _shelf_caption_async(db: AsyncSession, org_id: UUID, shelf_id: UUID) -> str:
    shelf = await core_api.locations.get_async(db, org_id, shelf_id)
    return shelf_caption(shelf) if shelf else str(shelf_id)


async def _scannable_shelves_async(
    db: AsyncSession, org_id: UUID, shelf_ids: list[UUID | None]
) -> list[UUID]:
    """The shelves among *shelf_ids* that a worker can scan: a code of their own
    or a STORAGE pool label.

    Asking for any other would strand the line (Receive may stock a codeless main
    warehouse), so there the product is taken on the worker's word.
    """
    scannable: list[UUID] = []
    for shelf_id in dict.fromkeys(s for s in shelf_ids if s is not None):
        if await core_api.locations.scannable_code_async(db, org_id, shelf_id):
            scannable.append(shelf_id)
    return scannable


async def answer_shelf_scan_async(
    db: AsyncSession,
    direction: WmsDirection,
    session: WmsPickSession,
    org_id: UUID,
    barcode: str,
    expected: list[UUID | None],
) -> ScanAnswer | None:
    """Answer a scan that names a shelf, or ``None`` when it names none.

    *expected* is each pending line's shelf in walk order; shelves without a code
    are left out. A shelf a pending line waits at is remembered; any other is
    refused, naming the next line's shelf, and voids the earlier confirmation.
    """
    if not shelf_scan_required(session):
        return None
    scanned = await core_api.locations.find_by_scanned_code_async(db, org_id, barcode)
    if scanned is None:
        return None
    coded = set(await _scannable_shelves_async(db, org_id, expected))
    wanted = [shelf for shelf in expected if shelf in coded]
    if not wanted:
        return None

    if scanned.id in wanted:
        session.meta_data = {**(session.meta_data or {}), SHELF_KEY: str(scanned.id)}
        await db.flush()
        return scan_response(
            direction,
            'shelf_confirmed',
            shelf=shelf_caption(scanned),
            shelf_id=scanned.id,
            message=f'Location {shelf_caption(scanned)} confirmed',
        )
    # The worker stands elsewhere now, so the earlier confirmation is void.
    session.meta_data = {
        key: value
        for key, value in (session.meta_data or {}).items()
        if key != SHELF_KEY
    }
    await db.flush()
    waiting = await _shelf_caption_async(db, org_id, wanted[0])
    return scan_response(
        direction,
        'wrong_shelf',
        shelf=waiting,
        shelf_id=wanted[0],
        message=f'Wrong location: scan {waiting}',
    )


async def answer_destination_scan_async(
    db: AsyncSession,
    direction: WmsDirection,
    session: WmsPickSession,
    org_id: UUID,
    barcode: str,
    destination: UUID,
) -> ScanAnswer:
    """Answer a scan once every line is answered and the destination is awaited.

    Its label ends the session; any other code is refused, naming it, and the
    session stays open.
    """
    scanned = await core_api.locations.find_by_scanned_code_async(db, org_id, barcode)
    if scanned is None or scanned.id != destination:
        waiting = await _shelf_caption_async(db, org_id, destination)
        return scan_response(
            direction,
            'wrong_shelf',
            shelf=waiting,
            shelf_id=destination,
            message=f'Wrong location: scan {waiting}',
        )
    session.meta_data = {**(session.meta_data or {}), DESTINATION_SCANNED_KEY: True}
    await close_session_if_complete_async(
        db, session, short_status=direction.short_status
    )
    await db.flush()
    return scan_response(
        direction,
        'shelf_confirmed',
        shelf=shelf_caption(scanned),
        shelf_id=scanned.id,
        session_complete=True,
        message=f'Location {shelf_caption(scanned)} confirmed',
    )


async def refuse_unconfirmed_shelf_async(
    db: AsyncSession,
    direction: WmsDirection,
    session: WmsPickSession,
    org_id: UUID,
    line: WmsPickLine,
    expected_shelf_id: UUID | None,
) -> ScanAnswer | None:
    """The refusal for a product scanned before its shelf, or ``None`` to go on."""
    if not shelf_scan_required(session) or expected_shelf_id is None:
        return None
    if confirmed_shelf_id(session) == expected_shelf_id:
        return None
    if not await _scannable_shelves_async(db, org_id, [expected_shelf_id]):
        return None
    waiting = await _shelf_caption_async(db, org_id, expected_shelf_id)
    return scan_response(
        direction,
        'shelf_required',
        line_id=line.id,
        product_name=line.product_name,
        expected_quantity=float(line.expected_quantity),
        uom_symbol=line.uom_symbol,
        shelf=waiting,
        shelf_id=expected_shelf_id,
        message=f'Scan the location first: {waiting}',
    )
