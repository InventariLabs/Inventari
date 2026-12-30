from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import TYPE_CHECKING
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import ItemDTO, LotStatus, StockLotDTO, StorageDTO
from app.core.exceptions import AppException, ServiceRejectionError
from app.core.module_scope import get_claimed_context_tags
from app.core.public_api import core_api

from . import document_types as dt
from ._wms_line_utils import _line_template_id
from .models import Document, DocumentLine, DocumentRelation, DocumentStatus

if TYPE_CHECKING:
    from app.core.contracts import ItemDTO


class CorrectionItemMissingError(AppException):
    """400 — a correction line references a deleted item.

    The structured envelope carries a stable code and the product name for a translated
    message; ``message`` is the fallback for API-only consumers.
    """

    def __init__(self, product: str) -> None:
        super().__init__(
            status_code=400,
            code='CORRECTION_ITEM_MISSING',
            message=(
                f'{product} no longer exists in the catalog. This correction '
                'cannot be applied — create a new correction for the current stock.'
            ),
            extra={'product': product},
        )


class RecordUnitMismatchError(AppException):
    """400 — the record being adopted is kept in another unit than its card.

    The bind's refusal in a structured envelope (stable code, record name, both units),
    so the execution screen can ask for confirmation. The message stays the bind's
    translated sentence.
    """

    def __init__(self, product: str, template_unit: str, chosen_unit: str) -> None:
        from app.i18n.service import get_current_lang, get_error_message

        super().__init__(
            status_code=400,
            code='RECORD_UNIT_MISMATCH',
            message=get_error_message(
                'item_unit_differs_from_template_confirmation_required',
                get_current_lang(),
                product=product,
                template_unit=template_unit,
                chosen_unit=chosen_unit,
            ),
            extra={
                'product': product,
                'template_unit': template_unit,
                'chosen_unit': chosen_unit,
            },
        )


def _base_history(doc: Document) -> dict[str, str]:
    """Common history_changes dict shared by all stock operations.

    ``reason`` fills the organization log's own column, so a document's change does not
    read as a manual edit.
    """
    return {
        'reason': 'document_execution',
        'document_type': doc.type,
        'document_number': doc.number,
    }


async def _is_a_return_async(db: AsyncSession, org_id: UUID, document_id: UUID) -> bool:
    """Whether the document gives back what another one moved.

    Answered for the whole document: a line added to a return by hand is a returned line
    too.
    """
    relation = await db.scalar(
        select(DocumentRelation.target_document_id)
        .join(Document, Document.id == DocumentRelation.source_document_id)
        .where(
            Document.organization_id == org_id,
            DocumentRelation.target_document_id == document_id,
            DocumentRelation.relation_type == 'returns',
        )
        .limit(1)
    )
    return relation is not None


async def _get_item_or_raise(
    db: AsyncSession,
    org_id: UUID,
    item_id: UUID,
    *,
    lock: bool = False,
) -> ItemDTO:
    """Fetch an item via CoreAPI or refuse with a keyed sentence.

    *lock* takes the record's row lock, for a door about to write its number.
    """
    if lock:
        item = await core_api.items.get_for_update_async(db, org_id, item_id)
    else:
        item = await core_api.items.get_async(db, org_id, item_id)
    if not item:
        raise ServiceRejectionError('stock_record_not_found', item=item_id)
    return item


async def _get_correction_item_or_raise(
    db: AsyncSession, org_id: UUID, line: DocumentLine
) -> ItemDTO:
    """Fetch the item a correction line targets; a missing one raises
    ``CORRECTION_ITEM_MISSING`` with the product name.
    """
    assert line.item_id is not None
    # Under its row lock from the first read: the correction writes this
    # record's number next, and asks for the lock then.
    item = await core_api.items.get_for_update_async(db, org_id, line.item_id)
    if item is not None:
        return item
    product = line.name or f'line {line.line_number}'
    raise CorrectionItemMissingError(product)


#: ``list_async`` pages by default; every record of one card on one shelf is meant.
_EVERY_RECORD = 2**31 - 1


async def same_goods_on_async(
    db: AsyncSession,
    organization_id: UUID,
    shelf_id: UUID | None,
    item: ItemDTO,
    lot_id: UUID | None,
) -> list[ItemDTO]:
    """The records on *shelf_id* holding the same goods as *item*, oldest first.

    The same card, batch, owner and expiry date. A serialized record is one thing of
    its own, so it is never one of them.
    """
    on_shelf = await core_api.items.list_async(
        db,
        organization_id,
        storage_location_id=shelf_id,
        template_id=item.template_id,
        limit=_EVERY_RECORD,
    )
    return sorted(
        (
            other
            for other in on_shelf
            if other.id != item.id
            and other.lot_id == lot_id
            and other.owner_id == item.owner_id
            and other.expiry_date == item.expiry_date
            and not other.serial_number
        ),
        key=lambda other: (str(other.added_date or ''), str(other.id)),
    )


async def _locked_quantity(db: AsyncSession, doc: Document, item_id: UUID) -> Decimal:
    """The record's quantity once this transaction holds its row (to commit).

    Executors write absolute quantities, so an unlocked read lets two documents
    overwrite each other and drift from the ledger.
    """
    locked = await core_api.items.get_for_update_async(db, doc.organization_id, item_id)
    if locked is None:
        raise ServiceRejectionError('stock_record_not_found', item=item_id)
    return locked.quantity or Decimal('0')


async def _apply_qty_change(
    db: AsyncSession,
    doc: Document,
    item_id: UUID,
    new_qty: Decimal,
    user_id: UUID,
    history: dict[str, str],
    *,
    file_when_emptied: bool = False,
) -> ItemDTO:
    """Call update_quantity with standard kwargs; raise if item vanishes.

    *new_qty* is absolute: derive it from ``_locked_quantity``, never an unlocked read.
    *file_when_emptied* is for a door that uses stock up: an emptied record is filed
    under Consumed, not left at 0 on a shelf.
    """
    updated = await core_api.items.update_quantity_async(
        db,
        doc.organization_id,
        item_id,
        new_qty,
        user_id=user_id,
        source_document_id=doc.id,
        history_changes=history,
        post_the_change=False,
        file_when_emptied=file_when_emptied,
    )
    if updated is None:
        raise ServiceRejectionError('stock_record_not_found', item=item_id)
    return updated


def _require_sufficient_stock(
    item: ItemDTO, qty: Decimal, item_id: UUID | None
) -> None:
    """Raise ValueError if this one record holds less stock than requested.

    Only where there is no ledger (no product template, or no WMS module); everywhere
    else use ``_require_stock_at``.
    """
    available = item.quantity or Decimal('0')
    if available < qty:
        raise ServiceRejectionError(
            'stock_insufficient_record',
            item=item.name or item_id,
            available=item.quantity,
            requested=qty,
        )


async def _ledger_quantity_at(
    db: AsyncSession,
    org_id: UUID,
    template_id: UUID,
    location_id: UUID,
) -> Decimal | None:
    """Physical stock of this product on this shelf, or None if unledgered.

    ``None`` (no live record of the product there) means fall back to the record's own
    quantity; ``Decimal(0)`` means the shelf is known and empty.

    Physical, not ``available``: a document at execution reserved its share at
    confirmation, and must not be refused the goods it holds.
    """
    quants = await core_api.stock.list_quants_async(
        db, org_id, template_id, location_id
    )
    if not quants:
        return None
    return sum((q.quantity for q in quants), Decimal('0'))


async def _require_stock_at(
    db: AsyncSession,
    doc: Document,
    *,
    item: ItemDTO,
    quantity: Decimal,
    template_id: UUID | None,
    location_id: UUID | None,
) -> None:
    """Refuse the line unless the shelf holds what it takes off it.

    Checks the (template, location) group confirmation reserves against: one record's
    ``Item.quantity`` is only a share of it.
    """
    if template_id is not None and location_id is not None:
        on_hand = await _ledger_quantity_at(
            db, doc.organization_id, template_id, location_id
        )
        if on_hand is not None:
            if on_hand < quantity:
                raise ServiceRejectionError(
                    'stock_insufficient_record',
                    item=item.name if item else template_id,
                    available=on_hand,
                    requested=quantity,
                )
            return
    if item is not None:
        _require_sufficient_stock(item, quantity, item.id)


async def lock_document_stock_async(db: AsyncSession, doc: Document) -> None:
    """Lock the stock of every product the document names, before any of it moves.

    All at once, in the order every multi-group operation shares, so documents with the
    same products do not deadlock. Every shelf of each product, since cost layers are
    per product; the groups of the document's reservations too. A record-only line is
    locked through the record's product; a record with no product has no stock to lock.
    """
    templates: set[UUID] = {
        line.product_template_id
        for line in doc.lines
        if line.product_template_id is not None
    }
    for line in doc.lines:
        if line.product_template_id is None and line.item_id is not None:
            item = await core_api.items.get_async(db, doc.organization_id, line.item_id)
            if item is not None and item.template_id is not None:
                templates.add(item.template_id)
    keys: list[tuple[UUID, UUID | None]] = [
        (template_id, None) for template_id in templates
    ]
    # The receipt's named shelves are created and locked here in one statement.
    from . import document_types as dt

    if dt.is_receipt(doc.type):
        for line in doc.lines:
            shelf = line.target_location_id or doc.target_location_id
            if line.product_template_id is not None and shelf is not None:
                keys.append((line.product_template_id, shelf))
    await core_api.stock.lock_async(
        db,
        doc.organization_id,
        keys=keys,
        reserved_for_document_id=doc.id,
    )


def _is_a_release_door(doc: Document) -> bool:
    """Whether this document deliberately carries held goods off a shelf.

    A hold stops goods being *used*: a transfer (the release) or a scrap may take them,
    dispatch, internal issue and picking may not.
    """
    return dt.is_transfer(doc.type) or dt.is_scrap(doc.type)


async def _receipt_hold_document_ids_async(
    db: AsyncSession,
    organization_id: UUID,
    template_id: UUID,
) -> list[UUID]:
    """The receipts whose batchless quarantine holds may still stand.

    A receipt reserves nothing at confirmation, so a completed receipt's reservation
    rows are exactly these holds (a named batch is held by status). The profile's
    current quarantine location is not part of the identity: changing it must not strand
    held goods.
    """
    stmt = (
        select(Document.id)
        .join(DocumentLine, DocumentLine.document_id == Document.id)
        .where(
            Document.organization_id == organization_id,
            Document.status == DocumentStatus.COMPLETED.value,
            DocumentLine.product_template_id == template_id,
            DocumentLine.held_quantity > Decimal('0'),
        )
        .distinct()
    )
    return list((await db.execute(stmt)).scalars().all())


async def _receipt_holds_at_async(
    db: AsyncSession,
    doc: Document,
    *,
    template_id: UUID,
    shelf_id: UUID | None,
) -> Decimal:
    """How much of this product on this shelf a receipt holds in quarantine."""
    if shelf_id is None:
        return Decimal('0')
    receipt_ids = await _receipt_hold_document_ids_async(
        db, doc.organization_id, template_id
    )
    if not receipt_ids:
        return Decimal('0')
    return await core_api.stock.held_quantity_async(
        db,
        doc.organization_id,
        template_id,
        shelf_id,
        document_ids=receipt_ids,
    )


async def _link_a_batch_write_off_async(
    db: AsyncSession,
    doc: Document,
    template_id: UUID,
    lot_id: UUID,
) -> None:
    """Name the receipt whose quarantined batch a write-off disposed of.

    A batch is held by lot status, so no released reservation shows it; the relation is
    recorded against the receipt line that named the batch.
    """
    lot = await core_api.stock.get_lot_async(db, doc.organization_id, lot_id)
    if lot is None or lot.status != LotStatus.QUARANTINED:
        return
    rows = (
        (
            await db.execute(
                select(Document.id)
                .join(DocumentLine, DocumentLine.document_id == Document.id)
                .where(
                    Document.organization_id == doc.organization_id,
                    Document.status == DocumentStatus.COMPLETED.value,
                    DocumentLine.product_template_id == template_id,
                    DocumentLine.held_quantity > Decimal('0'),
                    or_(
                        DocumentLine.batch_number == lot.name,
                        DocumentLine.serial_number == lot.name,
                    ),
                )
                .order_by(Document.id)
                .with_for_update(of=Document)
            )
        )
        .scalars()
        .all()
    )
    linked: set[UUID] = getattr(doc, '_released_receipt_ids', set())
    for receipt_id in dict.fromkeys(rows):
        if receipt_id == doc.id or receipt_id in linked:
            continue
        db.add(
            DocumentRelation(
                source_document_id=doc.id,
                target_document_id=receipt_id,
                relation_type='writes_off',
            )
        )
        linked.add(receipt_id)
    doc._released_receipt_ids = linked  # type: ignore[attr-defined]


async def _release_the_quarantine_hold_async(
    db: AsyncSession,
    doc: Document,
    *,
    template_id: UUID,
    shelf_id: UUID | None,
    quantity: Decimal,
    lot_id: UUID | None = None,
) -> None:
    """Drop the receipt's hold on goods a transfer or scrap is taking away.

    Batchless held goods are reserved against their receipt, so draws skip them. What
    free stock cannot cover is released from the receipt's rows before the movement, or
    it would be refused. Only receipts' rows are released (``release_unbacked``); a
    confirmed dispatch keeps its reservation.

    *lot_id* confines the door to a batch, which is held by status: the receipt that
    waited on it is named instead.
    """
    if shelf_id is None:
        return
    if not _is_a_release_door(doc):
        return
    if lot_id is not None:
        if dt.is_scrap(doc.type):
            await _link_a_batch_write_off_async(db, doc, template_id, lot_id)
        return
    receipt_ids = await _receipt_hold_document_ids_async(
        db, doc.organization_id, template_id
    )
    if not receipt_ids:
        return
    held_before: dict[UUID, Decimal] = {}
    if dt.is_scrap(doc.type):
        for receipt_id in receipt_ids:
            rows = await core_api.stock.list_document_reservations_async(
                db, doc.organization_id, receipt_id
            )
            held_before[receipt_id] = sum((row.quantity for row in rows), Decimal('0'))
    released = await core_api.stock.release_unbacked_async(
        db,
        doc.organization_id,
        template_id,
        shelf_id,
        quantity,
        document_ids=receipt_ids,
    )
    if not dt.is_scrap(doc.type) or released <= 0:
        return
    # The receipt's detail and printout link to the write-off that disposed of its
    # quarantined goods.
    linked: set[UUID] = getattr(doc, '_released_receipt_ids', set())
    for receipt_id in receipt_ids:
        if receipt_id in linked:
            continue
        rows = await core_api.stock.list_document_reservations_async(
            db, doc.organization_id, receipt_id
        )
        if sum((row.quantity for row in rows), Decimal('0')) < held_before.get(
            receipt_id, Decimal('0')
        ):
            db.add(
                DocumentRelation(
                    source_document_id=doc.id,
                    target_document_id=receipt_id,
                    relation_type='writes_off',
                )
            )
            linked.add(receipt_id)
    doc._released_receipt_ids = linked  # type: ignore[attr-defined]


def _executed_quantity(line: DocumentLine) -> Decimal:
    return line.done_quantity


def _price_per_stock_unit(
    line: DocumentLine, stock_quantity: Decimal
) -> Decimal | None:
    """The line's price per stock unit, the unit every layer keeps.

    The line's total spread over the converted quantity. An unpriced line stays
    ``None``, not zero.
    """
    unit_cost = line.unit_price
    if unit_cost is None or stock_quantity <= 0:
        return unit_cost
    line_quantity = _executed_quantity(line)
    if line_quantity == stock_quantity:
        return unit_cost
    return (line_quantity * unit_cost) / stock_quantity


def stands_on_a_module_place(shelf: StorageDTO | None) -> bool:
    """True when *shelf* is a place a module keeps for its own records.

    It is not offered as a document's source, so only moving the record can help.
    """
    return shelf is not None and shelf.context_tag in get_claimed_context_tags()


def line_source_shelf(
    line: DocumentLine, doc: Document, item: ItemDTO | None
) -> UUID | None:
    """The shelf a line takes from: its own pin, else the document's, else the record's.

    A zone dispatch, transfer or write-off pins each line at confirmation
    (``DocumentLine.source_location_id``). Hold, draw, picking and correction all use
    this order.
    """
    if line.source_location_id is not None:
        return line.source_location_id
    if doc.source_location_id is not None:
        return doc.source_location_id
    return item.location_id if item is not None else None


async def _adopt_card_async(
    db: AsyncSession,
    doc: Document,
    line: DocumentLine,
    item: ItemDTO,
    *,
    user_id: UUID,
    unit_confirmed_over_template: bool = False,
) -> UUID | None:
    """Give a record that predates its card the card its ledger writes need.

    The record's words resolve or mint the card, and the bind applies the unit gate, so
    conversion and writes speak one unit. A mint takes the record's unit, else the
    line's.

    A record in another unit than its card stops here with ``RECORD_UNIT_MISMATCH``
    unless confirmed (*unit_confirmed_over_template*, from the completion payload).

    Returns the card's id, or None when *item* is None. It only binds: the record's
    stock never reached the ledger, so the door must post it
    (:func:`_post_opening_balance_async`) before moving any of it.
    """
    if item is None:
        return None
    adopted = await core_api.product_templates.resolve_default_async(
        db,
        doc.organization_id,
        name=item.name,
        brand=item.brand,
        barcode=item.barcode,
        uom_id=item.uom_id or line.uom_id,
    )
    try:
        bound = await core_api.items.bind_template_async(
            db,
            doc.organization_id,
            item.id,
            adopted.id,
            user_id=user_id,
            source_document_id=doc.id,
            unit_confirmed_over_template=unit_confirmed_over_template,
        )
    except ServiceRejectionError as exc:
        if exc.key == 'item_unit_differs_from_template_confirmation_required':
            raise RecordUnitMismatchError(**exc.kwargs) from exc
        raise
    if bound is None:
        raise ServiceRejectionError('item_not_found')
    return adopted.id


async def _post_opening_balance_async(
    db: AsyncSession,
    doc: Document,
    *,
    item: ItemDTO,
    template_id: UUID | None,
    location_id: UUID | None,
    user_id: UUID,
    quantity: Decimal | None = None,
) -> None:
    """Put the stock a record already holds into the ledger it just joined.

    A record that predates its card has no movement or cost layer. Core's rule writes
    both (``core_api.items.post_opening_balance_async``, movement ``opening_balance``);
    this only chooses the shelf and quantity.

    The shelf is the record's location, where the records' view counts it; else where
    the door takes from. A record holding nothing posts nothing. The door takes by
    ``line_source_shelf`` instead, but confirmation refuses a record off that shelf
    (``_refuse_record_off_its_shelf``).

    Pass *quantity* when the record was already topped up before adoption (the receipt),
    or the delivery would post twice.
    """
    if location_id is None:
        return
    if template_id is None:
        return
    holding = (
        quantity if quantity is not None else await _locked_quantity(db, doc, item.id)
    )
    await core_api.items.post_opening_balance_async(
        db,
        doc.organization_id,
        item.id,
        template_id=template_id,
        holding=holding,
        user_id=user_id,
        location_id=location_id,
    )


async def _resolve_lot(
    db: AsyncSession,
    doc: Document,
    line: DocumentLine,
    *,
    create_if_missing: bool = True,
) -> UUID | None:
    lot_name = line.serial_number or line.batch_number
    # a line built by a scan names only its record, whose product is the one
    # the batch belongs to.
    template_id = _line_template_id(line)
    if not lot_name or template_id is None:
        return None
    if not create_if_missing:
        # For outbound docs, look up existing lot but do not create phantom lots
        existing = await core_api.stock.get_lot_by_name_async(
            db,
            organization_id=doc.organization_id,
            product_template_id=template_id,
            name=lot_name,
        )
        return existing.id if existing is not None else None
    return await core_api.stock.get_or_create_lot_async(
        db,
        organization_id=doc.organization_id,
        product_template_id=template_id,
        name=lot_name,
        is_serial=bool(line.serial_number),
        expiry_date=line.expiry_date,
    )


def _lot_is_expired(lot: StockLotDTO, today: date) -> bool:
    """Whether the batch's date has passed, as its status reads it."""
    if lot.status == LotStatus.EXPIRED:
        return True
    if lot.status != LotStatus.ACTIVE:
        return False
    dates = [day for day in (lot.use_by_date, lot.expiry_date) if day is not None]
    return bool(dates) and min(dates) < today


def _lot_expiry_key(lot: StockLotDTO) -> tuple[date, datetime, str]:
    """Earliest date first, then oldest batch, for a stable expired draw."""
    dates = [day for day in (lot.use_by_date, lot.expiry_date) if day is not None]
    return (
        min(dates),
        lot.created_at or datetime.min.replace(tzinfo=UTC),
        str(lot.id),
    )


_WAREHOUSE_META = 'warehouse'
_SCANNED_PRODUCT_META = 'scanned_product'
_MERGED_STOCK_META = 'merged_stock_row'


def _is_product_scan_line(line: DocumentLine) -> bool:
    """Whether the line was entered by its product, not by a chosen record.

    A product barcode or code names the first record found only so the line can be
    confirmed, so the write-off draws for the person.
    """
    own = (line.meta_data or {}).get(_WAREHOUSE_META)
    return isinstance(own, dict) and bool(own.get(_SCANNED_PRODUCT_META))


def _is_merged_stock_line(line: DocumentLine) -> bool:
    """Whether a summed search row put this line on the sheet.

    It names one of the undated records it totals only so the line can be confirmed; the
    person chose no batch.
    """
    own = (line.meta_data or {}).get(_WAREHOUSE_META)
    return isinstance(own, dict) and bool(own.get(_MERGED_STOCK_META))


@dataclass(frozen=True)
class _WriteOffTake:
    """One draw a write-off line makes: how much, from which batch."""

    lot_id: UUID | None
    quantity: Decimal
    require_active_lot: bool = True
    batchless: bool = False
    undated: bool = False


async def _expired_first_takes_async(
    db: AsyncSession,
    doc: Document,
    template_id: UUID,
    location_id: UUID | None,
    quantity: Decimal,
    today: date,
) -> list[_WriteOffTake]:
    """Expired batches earliest first, then the rest by removal order."""
    quants = await core_api.stock.list_quants_async(
        db,
        doc.organization_id,
        product_template_id=template_id,
        storage_location_id=location_id,
    )
    lot_ids = sorted({q.lot_id for q in quants if q.lot_id is not None})
    if not lot_ids:
        return [_WriteOffTake(None, quantity)]
    lots = await core_api.stock.get_lots_by_ids_async(db, doc.organization_id, lot_ids)
    expired = sorted(
        (lot for lot in lots if _lot_is_expired(lot, today)),
        key=_lot_expiry_key,
    )
    takes: list[_WriteOffTake] = []
    remaining = quantity
    for lot in expired:
        if remaining <= 0:
            break
        plan = await core_api.stock.plan_draw_async(
            db,
            doc.organization_id,
            template_id,
            location_id,
            remaining,
            any_owner=True,
            lot_id=lot.id,
            require_active_lot=False,
        )
        give = sum((part.consumed for part in plan), Decimal('0'))
        if give > 0:
            takes.append(_WriteOffTake(lot.id, give, require_active_lot=False))
            remaining -= give
    if remaining > 0:
        takes.append(_WriteOffTake(None, remaining))
    return takes


async def _write_off_takes_async(
    db: AsyncSession,
    doc: Document,
    line: DocumentLine,
    item: ItemDTO | None,
    *,
    template_id: UUID | None,
    location_id: UUID | None,
    quantity: Decimal,
) -> list[_WriteOffTake]:
    """The draws a write-off line makes, in order.

    A named batch wins. Else the named record is the operator's choice: its batch
    leaves, expired or not, and a batchless one draws from batchless stock only. Two
    kinds of line name a record nobody chose. One entered by product draws in removal
    order, an expired write-off taking expired batches first, so no good batch goes
    while an expired one is left. One from a summed search row draws across the undated
    stock the row totals, never a dated record.
    """
    lot_id = await _resolve_lot(db, doc, line, create_if_missing=False)
    if lot_id is not None:
        return [_WriteOffTake(lot_id, quantity, require_active_lot=False)]
    if item is None:
        return [_WriteOffTake(None, quantity)]
    if _is_product_scan_line(line):
        if doc.reason_code != 'EXPIRED':
            return [_WriteOffTake(None, quantity)]
        if template_id is None:
            return [_WriteOffTake(None, quantity)]
        today = await core_api.organizations.today_async(db, doc.organization_id)
        return await _expired_first_takes_async(
            db,
            doc,
            template_id,
            location_id,
            quantity,
            today,
        )
    if _is_merged_stock_line(line):
        return [_WriteOffTake(None, quantity, undated=True)]
    if item.lot_id is not None:
        return [_WriteOffTake(item.lot_id, quantity, require_active_lot=False)]
    return [_WriteOffTake(None, quantity, batchless=True)]


async def posted_quantity_async(
    db: AsyncSession,
    organization_id: UUID,
    template_id: UUID | None,
    quantity: Decimal,
    uom_id: UUID | None,
) -> Decimal:
    """A line's *quantity* in the product's stock unit, as it is posted.

    Refused when the line names a quantity and stock would keep none of it.
    """
    stored = await core_api.uoms.to_stock_uom_async(
        db, organization_id, template_id, quantity, uom_id
    )
    if quantity and not stored and template_id is not None:
        template = await core_api.product_templates.get_async(
            db, organization_id, template_id
        )
        raise ServiceRejectionError(
            'stock_quantity_below_precision',
            product=template.name if template else template_id,
        )
    return stored
