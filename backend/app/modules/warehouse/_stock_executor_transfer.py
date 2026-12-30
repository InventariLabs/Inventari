"""Stock executor — transfer (MM) operations.

The goods that move are the record's: the batch the line names, or the record's own,
with its owner.
"""

from __future__ import annotations

from decimal import Decimal
from typing import TYPE_CHECKING
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import ItemCreateDTO, RecordPostDTO, UserContextDTO
from app.core.exceptions import ServiceRejectionError
from app.core.public_api import core_api

from ._stock_executor_helpers import (
    _adopt_card_async,
    _base_history,
    _executed_quantity,
    _post_opening_balance_async,
    _release_the_quarantine_hold_async,
    _resolve_lot,
    line_source_shelf,
    stands_on_a_module_place,
)
from .models import Document, DocumentLine

if TYPE_CHECKING:
    from app.core.contracts import ItemDTO


async def _split_record_for_partial_line(
    db: AsyncSession,
    doc: Document,
    item: ItemDTO,
    executed_quantity: Decimal,
    user_id: UUID,
) -> tuple[UUID | None, list[RecordPostDTO]]:
    """Leave what the line does not name behind, as a record of its own.

    A partial transfer moves the record with the line's quantity; the remainder stays on
    its shelf as a new record with the same card. Barcode and serial number name this
    record and travel with it, so a serialized record takes no partial line. What
    describes the stock is copied: image, receipt date, ``meta_data`` freeze date;
    weight and volume are the card's.

    The moved record's number is returned as a :class:`RecordPostDTO` for the movement
    pass to state inside the stock's locks; only the remainder is created here.

    Returns the remainder's shelf and the record posts; None and empty when the line
    named the whole record. A line naming more than the record holds is refused.
    """
    record_quantity = item.quantity or Decimal('0')
    if executed_quantity > record_quantity:
        raise ServiceRejectionError(
            'transfer_more_than_the_record_holds',
            item_name=item.name,
            available=format(record_quantity.normalize(), 'f'),
            requested=format(executed_quantity.normalize(), 'f'),
        )
    if executed_quantity == record_quantity:
        return None, []
    if item.serial_number:
        raise ServiceRejectionError(
            'transfer_cannot_split_serialized_record',
            serial_number=item.serial_number,
        )
    remainder = record_quantity - executed_quantity
    remainder_location: UUID | None = item.location_id
    record_posts = [
        RecordPostDTO(
            item_id=item.id,
            new_quantity=executed_quantity,
            history=_base_history(doc),
            source_document_id=doc.id,
        )
    ]
    remainder_item = await core_api.items.create_async(
        db,
        doc.organization_id,
        ItemCreateDTO(
            # Named after the card and linked by id, so a same-named twin card cannot
            # answer; barcode and serial stay with the record.
            name=item.template_name or item.name,
            template_id=item.template_id,
            category_id=item.category_id,
            location_id=remainder_location,
            quantity=remainder,
            uom_id=item.uom_id,
            brand=item.brand,
            expiry_date=item.expiry_date,
            shelf_location=item.shelf_location,
            metadata=dict(item.meta_data) if item.meta_data else None,
            purchase_price=item.purchase_price,
            currency=item.currency,
            # Same goods: batch, owner and what describes the stock carry over.
            image_url=item.image_url,
            added_date=item.added_date,
            lot_id=item.lot_id,
            owner_id=item.owner_id,
        ),
        UserContextDTO(id=user_id, organization_id=doc.organization_id),
        source_document_id=doc.id,
        history_changes=_base_history(doc),
        post_the_change=False,
        # The remainder is the same goods at the price the record was
        # written with, whichever currency the organization uses today.
        currency_carried_from_record=True,
    )
    if item.template_id is not None:
        # The receipt's cost belongs to the two records now, each holding its
        # share, so correcting either record's price moves only its own stock.
        await core_api.valuation.split_open_layers_for_record_async(
            db,
            doc.organization_id,
            item.template_id,
            item.id,
            remainder_item.id,
            executed_quantity,
            record_quantity,
            user=UserContextDTO(id=user_id, organization_id=doc.organization_id),
        )
    return remainder_location, record_posts


async def _refuse_a_record_that_left(
    db: AsyncSession, doc: Document, line: DocumentLine, item: ItemDTO
) -> None:
    """Refuse a transfer whose record has left the shelf it takes from.

    Another transfer may have moved it since confirmation, so going on would take goods
    off a shelf they are not on.
    """
    source_id = line_source_shelf(line, doc, item)
    if source_id is None or item.location_id in (None, source_id):
        return
    record_shelf = await core_api.locations.get_async(
        db, doc.organization_id, item.location_id
    )
    document_shelf = await core_api.locations.get_async(
        db, doc.organization_id, source_id
    )
    raise ServiceRejectionError(
        (
            'document_record_on_a_module_place'
            if stands_on_a_module_place(record_shelf)
            else 'document_record_stands_elsewhere'
        ),
        item_name=item.name,
        record_shelf=record_shelf.name if record_shelf else str(item.location_id),
        document_shelf=document_shelf.name if document_shelf else str(source_id),
    )


async def transfer_item(
    db: AsyncSession,
    doc: Document,
    line: DocumentLine,
    user_id: UUID,
    *,
    unit_confirmed_over_template: bool = False,
) -> None:
    """MM transfer: move the record to the target location, with its movement."""
    if not line.item_id:
        raise ServiceRejectionError('document_transfer_lines_reference_items')
    # Read under the record's lock, after the stock's: a transfer meanwhile may have
    # split or moved it, and an earlier read would leave a second remainder.
    item = await core_api.items.get_for_update_async(
        db, doc.organization_id, line.item_id
    )
    if item is None:
        raise ServiceRejectionError('stock_record_not_found', item=line.item_id)
    await _refuse_a_record_that_left(db, doc, line, item)
    executed_quantity = _executed_quantity(line)
    stock_template_id = line.product_template_id or item.template_id
    # A record that predates its card holds stock outside the ledger: adopt the card
    # first, as the receipt does.
    adopted = stock_template_id is None
    if adopted:
        stock_template_id = await _adopt_card_async(
            db,
            doc,
            line,
            item,
            user_id=user_id,
            unit_confirmed_over_template=unit_confirmed_over_template,
        )
        line.product_template_id = stock_template_id
        # The earlier read says cardless; without this a split would file the remainder
        # under a new card.
        item.template_id = stock_template_id
        await db.flush()
        # Post the opening first, so this moves stock the register knows.
        await _post_opening_balance_async(
            db,
            doc,
            user_id=user_id,
            item=item,
            template_id=stock_template_id,
            location_id=item.location_id or doc.source_location_id,
        )
    # Line unit to stock unit, once, so record and movement agree.
    executed_quantity = await core_api.uoms.to_stock_uom_async(
        db,
        doc.organization_id,
        stock_template_id,
        executed_quantity,
        line.uom_id,
        moving=True,
    )
    lot_id = await _resolve_lot(db, doc, line, create_if_missing=False)
    # Carrying a held batchless receipt off its shelf is the release.
    if stock_template_id is not None:
        await _release_the_quarantine_hold_async(
            db,
            doc,
            template_id=stock_template_id,
            shelf_id=item.location_id,
            quantity=executed_quantity,
            lot_id=lot_id if lot_id is not None else item.lot_id,
        )
    # The movement takes from the source (the opening used the record's shelf;
    # confirmation refuses where they differ). Refuse a missing destination before any
    # write.
    if not doc.target_location_id:
        raise ServiceRejectionError('transfer_needs_target_location')
    # A partial line leaves the rest put; that shelf is also the one the movement leaves
    # when the document names no source.
    remainder_location_id, record_posts = await _split_record_for_partial_line(
        db, doc, item, executed_quantity, user_id
    )
    partial = remainder_location_id is not None
    moved_item = await core_api.items.transfer_async(
        db,
        doc.organization_id,
        line.item_id,
        doc.target_location_id,
        user_id=user_id,
        source_document_id=doc.id,
        history_changes=_base_history(doc),
        post_the_change=False,
    )
    if moved_item is None:
        raise ServiceRejectionError('stock_record_not_found', item=line.item_id)

    if stock_template_id is None:
        return
    # One call states the record and writes the movement. A named lot need not be
    # active: a hold stops use, not carrying (e.g. into quarantine). With no source
    # shelf the movement is an ``in`` at the target.
    from_location_id = line.source_location_id or doc.source_location_id
    if partial and from_location_id is None:
        from_location_id = remainder_location_id
    if from_location_id is None and lot_id is None:
        return
    await _carry_the_records_stock(
        db,
        doc,
        item,
        stock_template_id,
        executed_quantity,
        from_location_id=from_location_id,
        lot_id=lot_id,
        user_id=user_id,
        record_posts=record_posts,
    )


async def _carry_the_records_stock(
    db: AsyncSession,
    doc: Document,
    item: ItemDTO,
    template_id: UUID,
    quantity: Decimal,
    *,
    from_location_id: UUID | None,
    lot_id: UUID | None,
    user_id: UUID,
    record_posts: list[RecordPostDTO],
) -> None:
    """Move the stock the record holds: its batch and owner, as themselves.

    A batch the line names wins; else the record's own batch and owner, not what the
    removal strategy would pick.

    The transfer is refused if the batch's records left behind cannot cover what
    confirmed documents are promised from it. ``record_posts`` ride the movement, inside
    the stock's locks.
    """
    await core_api.stock.post_movement_async(
        db,
        doc.organization_id,
        template_id,
        quantity,
        from_location_id=from_location_id,
        to_location_id=doc.target_location_id,
        lot_id=lot_id if lot_id is not None else item.lot_id,
        owner_id=item.owner_id,
        require_active_lot=False,
        reference_type='document',
        reference_id=doc.id,
        created_by=user_id,
        records=record_posts,
    )
