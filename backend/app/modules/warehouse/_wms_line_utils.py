"""Document-line helpers shared by picking and receiving sessions.

The session refusal is one sentence for both: the screen says which it is.
"""

from __future__ import annotations

from collections.abc import Iterable
from datetime import UTC, datetime
from typing import cast
from uuid import UUID

from sqlalchemy import ColumnElement, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.barcode import normalize_barcode
from app.core.contracts import ProductTemplateDTO, StorageDTO
from app.core.exceptions import ServiceRejectionError
from app.core.module_sdk import parse_gs1

from .models import DocumentLine, WmsPickSession, WmsPickSessionDocument


def shelf_caption(shelf: StorageDTO) -> str:
    """A shelf as the floor reads it: code and name, either left out when unset."""
    if shelf.short_code and shelf.name and shelf.short_code != shelf.name:
        return f'{shelf.short_code} · {shelf.name}'
    return shelf.short_code or shelf.name


def _resolve_product_name(line: DocumentLine) -> str | None:
    product_name: str | None = None
    if line.product_template:
        product_name = line.product_template.name
    elif line.item:
        product_name = line.item.name
    else:
        product_name = line.name
    return product_name


def _resolve_lot_name(line: DocumentLine) -> str | None:
    lot_name: str | None = None
    if line.batch_number:
        lot_name = line.batch_number
    elif line.serial_number:
        lot_name = line.serial_number
    return lot_name


def _resolve_uom_symbol(line: DocumentLine) -> str | None:
    """The unit the session row prints: the line's, else the stock record's.

    Both relationships are eager-loaded (``lazy='selectin'``), so reading them
    fires no lazy load in the async session.
    """
    if line.uom:
        return cast(str, line.uom.symbol)
    if line.item is not None and line.item.uom is not None:
        return cast(str, line.item.uom.symbol)
    if line.product_template is not None and line.product_template.uom is not None:
        return cast(str, line.product_template.uom.symbol)
    return None


async def _get_active_session_async(
    db: AsyncSession, session_id: UUID, org_id: UUID
) -> WmsPickSession:
    """Return the active or paused session, or refuse with a keyed sentence.

    Every session operation goes through here, so this marks it worked on (a
    paused one is held again, its idle time restarts). The row is locked for the
    transaction: a completion or cancel in flight finishes first, and a session
    it ended is refused.
    """
    session = await db.scalar(
        select(WmsPickSession)
        .where(
            WmsPickSession.id == session_id,
            WmsPickSession.organization_id == org_id,
            WmsPickSession.status.in_(['active', 'paused']),
        )
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if not session:
        raise ServiceRejectionError('wms_session_not_found')
    mark_worked_on(session)
    return session


def mark_worked_on(session: WmsPickSession) -> None:
    """The session is in someone's hands again, as of now."""
    session.status = 'active'
    session.last_activity_at = datetime.now(UTC)


def session_holds_document(document_id: UUID) -> ColumnElement[bool]:
    """Whether a session row picks *document_id*.

    The first document is ``document_id``, further ones are in
    ``WmsPickSessionDocument``. Read both, or a dispatch picked second would look
    free.
    """
    return or_(
        WmsPickSession.document_id == document_id,
        WmsPickSession.id.in_(
            select(WmsPickSessionDocument.session_id).where(
                WmsPickSessionDocument.document_id == document_id
            )
        ),
    )


async def session_document_ids_async(
    db: AsyncSession, session: WmsPickSession
) -> list[UUID]:
    """The session's documents in the order it was asked for.

    A session with no list is the session of its ``document_id`` alone.
    """
    listed = (
        await db.scalars(
            select(WmsPickSessionDocument.document_id)
            .where(WmsPickSessionDocument.session_id == session.id)
            .order_by(WmsPickSessionDocument.position)
        )
    ).all()
    return list(listed) or [session.document_id]


async def document_lines_by_id_async(
    db: AsyncSession, ids: Iterable[UUID]
) -> dict[UUID, DocumentLine]:
    """The document lines behind a session's lines, in one query."""
    wanted = list(ids)
    if not wanted:
        return {}
    rows = await db.scalars(select(DocumentLine).where(DocumentLine.id.in_(wanted)))
    return {row.id: row for row in rows.all()}


def _line_template_id(line: DocumentLine) -> UUID | None:
    """The product a line picks from: its own, or the one behind its item.

    A scanned line carries only ``item_id``, a searched one only
    ``product_template_id``.
    """
    if line.product_template_id:
        return cast('UUID | None', line.product_template_id)
    item = line.item
    return cast('UUID | None', item.template_id) if item is not None else None


def _line_matches_scan(
    line: DocumentLine | None, template: ProductTemplateDTO, scanned_barcode: str
) -> bool:
    """Whether a scan that named *template* is a scan of this document line.

    The line's product decides. A hand-typed line naming none answers by its
    barcode: the scanned code or any other barcode of the product, normalized
    (a UPC-A equals its EAN-13).
    """
    if line is None:
        return False
    line_template = _line_template_id(line)
    if line_template is not None:
        return line_template == template.id
    stored = normalize_barcode(line.barcode)
    if stored is None:
        return False
    gs1 = parse_gs1(scanned_barcode)
    scanned = gs1.product_code if gs1 else normalize_barcode(scanned_barcode)
    product_codes = (template.barcode, *(template.extra_barcodes or ()))
    return stored == scanned or stored in map(normalize_barcode, product_codes)
