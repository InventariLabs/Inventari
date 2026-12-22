from __future__ import annotations

from collections import Counter
from collections.abc import Iterable
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.module_sdk import is_open_remainder
from app.core.public_api import core_api

from . import document_types as dt
from ._document_workflow_helpers import refuse_a_held_quantity_the_line_cannot_mean
from ._order_side import order_side_async
from .models import DocumentLine
from .schemas import DocumentLineCreate


async def _build_product_snapshot(
    db: AsyncSession,
    line_data: DocumentLineCreate,
    org_id: UUID | None = None,
) -> dict[str, Any] | None:
    template = None
    if line_data.product_template_id and org_id:
        template = await core_api.product_templates.get_async(
            db, org_id, line_data.product_template_id
        )
    elif line_data.barcode and org_id:
        template = await core_api.product_templates.lookup_by_barcode_async(
            db, org_id, line_data.barcode
        )
    if not template:
        return None
    return {
        'name': template.name,
        'brand': template.brand,
        'barcode': template.barcode,
        'sku': template.sku,
        'uom_id': str(template.uom_id) if template.uom_id else None,
        'uom_symbol': None,
        'image_url': template.image_url,
    }


def _stated(line: DocumentLine | DocumentLineCreate) -> tuple[object, ...]:
    return (
        line.item_id,
        line.product_template_id,
        line.uom_id,
        line.expected_quantity,
    )


def quantities_already_stored(
    stored: Iterable[DocumentLine], sent: Iterable[DocumentLineCreate]
) -> list[bool]:
    """Which of the *sent* lines only repeat a quantity the draft holds.

    An edit sends a draft's lines back whole, so a changed date or note brings
    every quantity along. One is stored when the draft has a line of the same
    goods in the same unit and amount; each stored line answers for one sent
    line, so a second one added beside it is a typed quantity.
    """
    free = Counter(_stated(line) for line in stored)
    answers = []
    for line in sent:
        key = _stated(line)
        answers.append(free[key] > 0)
        free[key] -= 1
    return answers


async def build_document_line(
    line_data: DocumentLineCreate,
    line_number: int,
    *,
    document_id: UUID | None = None,
    currency: str | None = None,
    db: AsyncSession | None = None,
    org_id: UUID | None = None,
    document_type: str | None = None,
    quantity_is_stored: bool = False,
) -> DocumentLine:
    # ``quantity_is_stored`` says the quantity stands on a document's line
    # already, copied or saved again, not typed: it is carried as it stands,
    # since the opened package that explains a posted 0.8 of a piece may be
    # used up by now.
    # ``source_po_line_id`` is an id from the request body: the scoped
    # session filters the tables it selects, not the foreign keys a line
    # stores. Every document line is built here, so the order line is asked
    # whose it is at this door — an unknown id and another organization's
    # answer one refusal, and the caller learns nothing about the latter.
    if (
        db is not None
        and org_id is not None
        and line_data.source_po_line_id is not None
    ):
        orders = await order_side_async(db, org_id)
        if orders is not None:
            await orders.ensure_lines_visible_async(
                db, org_id, [line_data.source_po_line_id]
            )
    product_snapshot = None
    if db is not None:
        product_snapshot = await _build_product_snapshot(db, line_data, org_id=org_id)
    uom_id = line_data.uom_id
    if uom_id is None and product_snapshot is not None:
        snapshot_uom_id = product_snapshot.get('uom_id')
        uom_id = UUID(snapshot_uom_id) if snapshot_uom_id else None
    item = None
    item_name = None
    # A line that names a record on a shelf takes that record's unit when
    # nothing else named one. Otherwise the quantity travels alone all the
    # way to the picker's row, where "3" says nothing — three pieces,
    # three packs and three kilograms are three different picks. Stock
    # standing outside the catalogue has no other source for the unit.
    # The same record names the line when the caller sent no name, so a
    # draft written through the API reads as the item on every screen.
    # The record also answers whether a fraction below one is an opened
    # package's remainder — stock the whole-number rule cannot refuse — so a
    # fractional line is read even when it names its own unit and name.
    needs_the_items_unit = uom_id is None or not line_data.name
    may_be_a_remainder = line_data.expected_quantity < Decimal('1')
    if (
        db is not None
        and org_id
        and line_data.item_id
        and (needs_the_items_unit or may_be_a_remainder)
    ):
        item = await core_api.items.get_async(db, org_id, line_data.item_id)
        if item is not None:
            item_name = item.name
            if uom_id is None:
                uom_id = item.uom_id
    if (
        db is not None
        and uom_id is not None
        and org_id is not None
        and not quantity_is_stored
    ):
        await core_api.uoms.validate_quantity_precision_async(
            db,
            uom_id,
            line_data.expected_quantity,
            org_id,
            allow_open_remainder=(
                item is not None and is_open_remainder(item.quantity)
            ),
        )
    # when a product template is linked and resolved, the line name
    # is the template's authoritative name — never a stale search query. Free-text
    # names are only valid for ad-hoc lines without a product_template_id.
    name = line_data.name or item_name
    # A draft keeps what the delivery holds back, under the rules a completion
    # applies, so saving it never turns held goods into ordinary stock.
    held = line_data.held_quantity or Decimal('0')
    if held:
        refuse_a_held_quantity_the_line_cannot_mean(
            document_type,
            line_data.expected_quantity,
            held,
            line_data.discrepancy_code,
        )
    if product_snapshot is not None and product_snapshot.get('name'):
        name = product_snapshot['name']
    line = DocumentLine(
        document_id=document_id,
        item_id=line_data.item_id,
        product_template_id=line_data.product_template_id,
        name=name,
        brand=line_data.brand,
        barcode=line_data.barcode,
        quantity=line_data.expected_quantity,
        expected_quantity=line_data.expected_quantity,
        done_quantity=Decimal('0.000'),
        held_quantity=held,
        discrepancy_code=line_data.discrepancy_code if held else None,
        discrepancy_reason=line_data.discrepancy_reason if held else None,
        uom_id=uom_id,
        batch_number=line_data.batch_number,
        serial_number=line_data.serial_number,
        expiry_date=line_data.expiry_date,
        notes=line_data.notes,
        line_number=line_number,
        unit_price=line_data.unit_price,
        tax_rate=line_data.tax_rate,
        currency=currency,
        product_snapshot=product_snapshot,
        source_po_line_id=line_data.source_po_line_id,
        target_location_id=line_data.target_location_id,
        meta_data=line_data.meta_data or None,
        # Only a receipt has a count to type: on any other document the flag
        # would let a picker go past the quantity somebody asked for.
        expected_is_count=bool(
            line_data.expected_is_count
            and document_type is not None
            and dt.is_receipt(document_type)
        ),
    )
    return line
