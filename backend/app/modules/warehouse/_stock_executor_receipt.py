from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Any, cast
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import (
    AuditAction,
    AuditTargetType,
    ItemCreateDTO,
    ItemDTO,
    ProductTemplateDTO,
    RecordPostDTO,
    UserContextDTO,
)
from app.core.exceptions import ServiceRejectionError
from app.core.module_sdk import PRICE_MAX, PRICE_SCALE, keeps_until
from app.core.money import quantise, quantise_or_none
from app.core.public_api import core_api
from app.i18n.service import get_unit_label, stated_quantity

from ._lot_parts import expiry_cleared
from ._receipt_planning import ReceiptLocationPlanner
from ._stock_executor_helpers import (
    _adopt_card_async,
    _base_history,
    _executed_quantity,
    _get_item_or_raise,
    _locked_quantity,
    _post_opening_balance_async,
    _price_per_stock_unit,
    _resolve_lot,
)
from .document_profile_service import get_profile
from .models import Document, DocumentLine


async def _template_for_new_row(
    db: AsyncSession,
    doc: Document,
    template_id: UUID | None,
) -> ProductTemplateDTO | None:
    """The product a record about to be opened is a record *of*; read only when one must
    be opened.
    """
    if template_id is None:
        return None
    template = await core_api.product_templates.get_async(
        db, doc.organization_id, template_id
    )
    if not template:
        raise ServiceRejectionError('stock_product_not_found', product=template_id)
    return template


async def proposed_expiry_for_async(
    db: AsyncSession,
    organization_id: UUID,
    template_id: UUID,
    lot_named: str | None,
) -> date | None:
    """The date goods arriving today keep to, by their card's sealed days.

    For a line naming no date; None for a batch on record (it keeps its date) or a card
    without sealed days. The date lands on the line.
    """
    card = await core_api.product_templates.get_async(db, organization_id, template_id)
    if card is None or not card.shelf_life_days:
        return None
    if lot_named and (
        await core_api.stock.get_lot_by_name_async(
            db, organization_id, template_id, lot_named
        )
        is not None
    ):
        return None
    return keeps_until(
        card.shelf_life_days,
        await core_api.organizations.today_async(db, organization_id),
    )


async def proposed_expiry_async(
    db: AsyncSession, doc: Document, template_id: UUID, lot_named: str | None
) -> date | None:
    """The date a receipt line's card proposes, for the document's org."""
    return await proposed_expiry_for_async(
        db, doc.organization_id, template_id, lot_named
    )


async def _stock_row_at(
    db: AsyncSession,
    doc: Document,
    line: DocumentLine,
    *,
    stock_template_id: UUID,
    location_id: UUID,
    lot_id: UUID | None,
    expiry_date: date | None,
) -> ItemDTO | None:
    """Point the delivery at the record it tops up on this shelf, if any.

    A line naming only a product tops up the record on this shelf; a second item would
    break ``uq_items_org_barcode_active`` or split the stock. The shelf is part of the
    lookup, so ledger, catalogue and document agree, and so is the batch: one record
    holds one batch.
    """
    return await core_api.items.find_stock_row_async(
        db,
        doc.organization_id,
        barcode=line.barcode,
        template_id=stock_template_id,
        expiry_date=expiry_date,
        storage_location_id=location_id,
        lot_id=lot_id,
        # The delivery writes this record's number next; found under the lock,
        # it is not locked again.
        for_update=True,
    )


async def _row_for_receipt_async(
    db: AsyncSession,
    doc: Document,
    line: DocumentLine,
    *,
    named: Any,
    stock_template_id: UUID,
    receive_location: UUID,
) -> tuple[Any, UUID | None, date | None]:
    """The record a delivery tops up, the batch it belongs to and its date.

    The card first, settled onto a line naming only a record, since ``_resolve_lot``
    reads it. A record where the delivery lands and holding this batch takes it, else
    another is opened, also beside the named record when that just got its card: its
    stock never came in this batch.

    Goods stated without a date take their batch's; the line keeps what the delivery
    stated.
    """
    if line.product_template_id is None:
        line.product_template_id = stock_template_id
    lot_id = await _resolve_lot(db, doc, line)
    expiry_date = line.expiry_date
    if expiry_date is None and lot_id is not None:
        lot = await core_api.stock.get_lot_async(db, doc.organization_id, lot_id)
        expiry_date = lot.expiry_date if lot is not None else None
    named_takes_it = (
        named is not None
        and named.location_id == receive_location
        and named.lot_id == lot_id
    )
    row = (
        named
        if named_takes_it
        else await _stock_row_at(
            db,
            doc,
            line,
            stock_template_id=stock_template_id,
            location_id=receive_location,
            lot_id=lot_id,
            expiry_date=expiry_date,
        )
    )
    return row, lot_id, expiry_date


async def _open_received_row(
    db: AsyncSession,
    doc: Document,
    line: DocumentLine,
    user_id: UUID,
    *,
    template: Any,
    location_id: UUID,
    quantity: Decimal,
    history: dict[str, str],
    unit_price: Decimal | None,
    expiry_date: date | None,
    named: Any = None,
    lot_id: UUID | None = None,
) -> ItemDTO:
    """Open a record of *template* for goods arriving where none stands.

    A line naming a record on another shelf files the new one where that one is filed.
    Every line has a card: a receipt with no record, product or known code is refused at
    confirmation and posting.
    """
    # Filed where the named record is, else in the product's records' category; the
    # items service owns the rule, shared with transfers and production.
    category_id = await core_api.items.inherited_category_async(
        db,
        doc.organization_id,
        source_category_id=named.category_id if named is not None else None,
        template_id=template.id,
    )
    # The record's purchase price is what the document said; the layer is what the stock
    # is worth. A foreign currency price stays on the layer only.
    organization = await core_api.organizations.get_async(db, doc.organization_id)
    price_currency = line.currency or doc.currency
    stated_price = (
        quantise_or_none(unit_price, PRICE_SCALE)
        if organization is None or price_currency in (None, organization.currency)
        else None
    )
    return await core_api.items.create_async(
        db,
        doc.organization_id,
        ItemCreateDTO(
            name=template.name,
            brand=template.brand,
            # The template owns the barcode: ``uq_items_org_barcode_active`` allows one
            # bearer.
            barcode=None,
            location_id=location_id,
            quantity=quantity,
            # The quantity is already converted to the stock unit, so the record says
            # that unit.
            uom_id=template.uom_id or line.uom_id,
            expiry_date=expiry_date,
            template_id=template.id,
            category_id=category_id,
            image_url=template.image_url,
            description=template.description,
            purchase_price=stated_price,
            lot_id=lot_id,
        ),
        user=UserContextDTO(id=user_id, organization_id=doc.organization_id),
        source_document_id=doc.id,
        history_changes={**history, 'from_template': str(template.id)},
        post_the_change=False,
    )


async def _the_number_the_delivery_lands_on(
    db: AsyncSession,
    doc: Document,
    row: Any,
    executed_quantity: Decimal,
    history: dict[str, str],
) -> tuple[Decimal, list[RecordPostDTO]]:
    """What the found record says once this delivery lands, as a record post.

    Found without a lock, so re-read under one, or two receipts would write the same
    sum. Returned as a :class:`RecordPostDTO`, which the movement pass states inside the
    stock's locks.
    """
    old_qty = await _locked_quantity(db, doc, row.id)
    return old_qty, [
        RecordPostDTO(
            item_id=row.id,
            new_quantity=old_qty + executed_quantity,
            history=history,
            source_document_id=doc.id,
        )
    ]


async def _note_a_rule_the_delivery_ignored(
    db: AsyncSession,
    planner: ReceiptLocationPlanner,
    decision: Any,
    receive_location: UUID,
    history: dict[str, str],
) -> None:
    """Journal both shelves when goods land elsewhere than the rule pointed."""
    if decision.rule_target_location_id is None:
        return
    if decision.rule_target_location_id == receive_location:
        return
    history['rule_location'] = decision.rule_target_name or str(
        decision.rule_target_location_id
    )
    history['landed_location'] = await planner.location_name(receive_location) or str(
        receive_location
    )


async def _quarantine_shelf_async(db: AsyncSession, doc: Document) -> UUID:
    """The profile's quarantine shelf, where goods held back are put.

    A DAMAGE or QUALITY_HOLD line with no batch is booked there instead of the putaway
    shelf. With none named the receipt is refused, or unfit goods would be drawable.
    """
    profile = await get_profile(db, doc.organization_id)
    if profile is None or profile.quarantine_location_id is None:
        raise ServiceRejectionError('receipt_needs_quarantine_location')
    return cast('UUID', profile.quarantine_location_id)


async def _reserve_the_held_goods_async(
    db: AsyncSession,
    doc: Document,
    line: DocumentLine,
    *,
    stock_template_id: UUID,
    location_id: UUID,
    quantity: Decimal,
    user_id: UUID,
) -> None:
    """Hold a batchless quantity back from every draw, not only from the plan.

    A named batch is held by its status. Batchless goods are reserved against the
    receipt, so they count as reserved, pickers skip them and a dispatch naming the
    shelf cannot take them. Only a transfer off the quarantine shelf releases the hold.
    """
    result = await core_api.stock.reserve_for_document_async(
        db,
        doc.organization_id,
        stock_template_id,
        location_id,
        quantity,
        document_id=doc.id,
        document_line_id=line.id,
    )
    if not result.success:
        # Only stock already claimed by another hold gets here: refuse rather than book
        # goods every draw could take.
        raise ServiceRejectionError('stock_reserved_over_quantity')
    await _journal_the_hold_async(db, doc, line, user_id)


async def _journal_the_hold_async(
    db: AsyncSession, doc: Document, line: DocumentLine, user_id: UUID
) -> None:
    """Say in the audit log how much a receipt held back, and why.

    The new record's journal entry shows no hold or code, so this writes them beside the
    document, in the hold's transaction.
    """
    await core_api.audit_log.log_action_async(
        db,
        organization_id=doc.organization_id,
        user_id=user_id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.DOCUMENT,
        target_id=doc.id,
        snapshot={
            'number': doc.number,
            'product_name': line.name,
            'held_quantity': str(line.held_quantity),
            'discrepancy_code': line.discrepancy_code,
            'discrepancy_reason': line.discrepancy_reason,
        },
    )


async def _hold_the_batch_back_async(
    db: AsyncSession,
    doc: Document,
    line: DocumentLine,
    lot_id: UUID,
    user_id: UUID,
) -> None:
    """Quarantine the batch a held-back line was received under.

    A batch already held, on hold or recalled keeps its state: a recall must not become
    milder. The hold is journaled either way.
    """
    await _journal_the_hold_async(db, doc, line, user_id)
    lot = await core_api.stock.get_lot_async(db, doc.organization_id, lot_id)
    if lot is not None and lot.status != 'active':
        return
    await core_api.stock.set_lot_status_async(
        db,
        doc.organization_id,
        lot_id,
        'quarantined',
        line.discrepancy_reason or line.discrepancy_code,
        user_id=user_id,
    )


async def _land_the_delivery_async(
    db: AsyncSession,
    doc: Document,
    line: DocumentLine,
    user_id: UUID,
    *,
    named: Any,
    stock_template_id: UUID,
    receive_location: UUID,
    quantity: Decimal,
    history: dict[str, str],
    unit_price: Decimal | None,
) -> tuple[Any, UUID | None]:
    """Book one quantity onto one shelf: the record and the movement.

    The reconciliation report compares the two per (template, location), so a line split
    between held and good goods books two passes through here, each with its own record
    and movement. Returns the record and batch.
    """
    row, lot_id, expiry_date = await _row_for_receipt_async(
        db,
        doc,
        line,
        named=named,
        stock_template_id=stock_template_id,
        receive_location=receive_location,
    )

    record_posts: list[RecordPostDTO] = []
    if row is not None:
        _old_qty, record_posts = await _the_number_the_delivery_lands_on(
            db, doc, row, quantity, history
        )
    else:
        row = await _open_received_row(
            db,
            doc,
            line,
            user_id,
            template=await _template_for_new_row(db, doc, stock_template_id),
            location_id=receive_location,
            quantity=quantity,
            history=history,
            unit_price=unit_price,
            expiry_date=expiry_date,
            named=named,
            lot_id=lot_id,
        )

    line.item_id = row.id
    # Where the record stands: one that owns its barcode takes the delivery there, not
    # at the document's target.
    landed_location = row.location_id
    line.executed_location_id = landed_location
    await db.flush()

    await core_api.stock.post_movement_async(
        db,
        doc.organization_id,
        stock_template_id,
        quantity,
        to_location_id=landed_location,
        lot_id=lot_id,
        reference_type='document',
        reference_id=doc.id,
        created_by=user_id,
        records=record_posts,
    )
    return row, lot_id


async def _refuse_a_cost_the_books_cannot_keep(
    db: AsyncSession,
    organization_id: UUID,
    product_template_id: UUID,
    unit_cost: Decimal,
) -> None:
    """Refuse by name a cost per stock unit past the price ceiling.

    Conversion to a larger unit, or delivery cost over a tiny quantity, can exceed it.
    """
    cost = quantise(unit_cost, PRICE_SCALE)
    if cost <= PRICE_MAX:
        return
    template = await core_api.product_templates.get_async(
        db, organization_id, product_template_id
    )
    uom = (
        await core_api.uoms.get_async(db, template.uom_id, organization_id)
        if template is not None and template.uom_id is not None
        else None
    )
    raise ServiceRejectionError(
        'item_price_above_ceiling',
        price=stated_quantity(cost),
        unit=get_unit_label(uom.symbol if uom else '—'),
        ceiling=stated_quantity(PRICE_MAX),
    )


def _receipt_history(doc: Document, *, returned: bool) -> dict[str, str]:
    """What a record's history says about a line received onto it.

    A customer's return buys nothing, so its rows are marked for spend reports.
    """
    history = _base_history(doc)
    if returned:
        history['returned'] = 'true'
    return history


async def _receive_item(
    db: AsyncSession,
    doc: Document,
    line: DocumentLine,
    user_id: UUID,
    surcharge: Decimal = Decimal('0'),
    *,
    planner: ReceiptLocationPlanner,
    returned: bool,
    unit_confirmed_over_template: bool = False,
) -> None:
    """Land one received line: one record, one movement, one shelf.

    Where is settled before which record, so both name one place;
    ``executed_location_id`` records it, which may differ from what the document asked.
    """
    executed_quantity = _executed_quantity(line)
    history = _receipt_history(doc, returned=returned)

    named = (
        await _get_item_or_raise(db, doc.organization_id, line.item_id, lock=True)
        if line.item_id
        else None
    )
    # The line's card, the named record's, or the one adopted below (receipt lines
    # always resolve one). Declared so ``Any`` does not widen it back to ``UUID |
    # None``.
    stock_template_id: UUID | None = line.product_template_id or (
        named.template_id if named is not None else None
    )

    # Adopt the card before writing: the conversion needs it, so old stock and delivery
    # sum in one unit.
    if stock_template_id is None:
        if named is None:
            raise ServiceRejectionError('document_line_needs_identity')
        adopted_id = await _adopt_card_async(
            db,
            doc,
            line,
            named,
            user_id=user_id,
            unit_confirmed_over_template=unit_confirmed_over_template,
        )
        if adopted_id is None:
            raise ServiceRejectionError('item_not_found')
        stock_template_id = adopted_id
        # The opening is what the record held before this delivery, at its own shelf;
        # not yet topped up, so read as it stands.
        await _post_opening_balance_async(
            db,
            doc,
            user_id=user_id,
            item=named,
            template_id=stock_template_id,
            location_id=named.location_id,
        )

    lot_named = line.serial_number or line.batch_number
    if line.expiry_date is None and not expiry_cleared(line):
        line.expiry_date = await proposed_expiry_async(
            db, doc, stock_template_id, lot_named
        )

    # Supplier's unit to stock unit, once, so record, movement and valuation agree.
    executed_quantity = await core_api.uoms.to_stock_uom_async(
        db,
        doc.organization_id,
        stock_template_id,
        executed_quantity,
        line.uom_id,
        moving=True,
    )

    # The price and the line's share of the freight, duty and insurance, both
    # per stock unit, and refused here, before anything of the line is written.
    unit_price = _price_per_stock_unit(line, executed_quantity)
    extra_unit_cost = (
        surcharge / executed_quantity
        if surcharge and executed_quantity > 0
        else Decimal('0')
    )
    await _refuse_a_cost_the_books_cannot_keep(
        db,
        doc.organization_id,
        stock_template_id,
        (unit_price or Decimal('0')) + extra_unit_cost,
    )

    # The planner decides for preview and execution alike.
    decision = await planner.decide(
        named=named,
        stock_template_id=stock_template_id,
        line_target_id=line.target_location_id,
        quantity_stock=executed_quantity,
    )
    # A warehouse that receives in two steps books the goods into its
    # receiving area; the decision is then what the putaway task suggests.
    receive_location = planner.landing(decision)
    if receive_location is None:
        raise ServiceRejectionError('receipt_needs_target_location')
    await _note_a_rule_the_delivery_ignored(
        db, planner, decision, receive_location, history
    )

    # A batchless line books its held part apart, off the planned shelf. A named batch
    # is one record, so the whole batch is held instead.
    held_line_quantity = line.held_quantity or Decimal('0')
    held_quantity = (
        await core_api.uoms.to_stock_uom_async(
            db, doc.organization_id, stock_template_id, held_line_quantity, line.uom_id
        )
        if held_line_quantity > Decimal('0')
        else Decimal('0')
    )
    if held_line_quantity > Decimal('0') and not lot_named:
        quarantine_location = await _quarantine_shelf_async(db, doc)
        good_row = None
        if held_line_quantity < _executed_quantity(line):
            good_row, _lot = await _land_the_delivery_async(
                db,
                doc,
                line,
                user_id,
                named=named,
                stock_template_id=stock_template_id,
                receive_location=receive_location,
                quantity=executed_quantity - held_quantity,
                history=history,
                unit_price=unit_price,
            )
        held_history = _receipt_history(doc, returned=returned)
        held_history['held_back'] = 'true'
        await _land_the_delivery_async(
            db,
            doc,
            line,
            user_id,
            named=named,
            stock_template_id=stock_template_id,
            receive_location=quarantine_location,
            quantity=held_quantity,
            history=held_history,
            unit_price=unit_price,
        )
        await _reserve_the_held_goods_async(
            db,
            doc,
            line,
            stock_template_id=stock_template_id,
            location_id=quarantine_location,
            quantity=held_quantity,
            user_id=user_id,
        )
        # The line points at the record that holds the good part; a delivery
        # held back in full points at the shelf it is waiting on.
        if good_row is not None:
            line.item_id = good_row.id
            line.executed_location_id = good_row.location_id
        else:
            line.executed_location_id = quarantine_location
    else:
        _row, lot_id = await _land_the_delivery_async(
            db,
            doc,
            line,
            user_id,
            named=named,
            stock_template_id=stock_template_id,
            receive_location=receive_location,
            quantity=executed_quantity,
            history=history,
            unit_price=unit_price,
        )
        if held_line_quantity > Decimal('0') and lot_id is not None:
            await _hold_the_batch_back_async(db, doc, line, lot_id, user_id)
    # The layer covers everything the line brought in, held back or not: the
    # goods exist and carry the supplier's cost, wherever they are waiting.
    await _record_receipt_valuation(
        db,
        doc,
        line,
        stock_template_id,
        executed_quantity,
        unit_price,
        extra_unit_cost,
        returned=returned,
    )


async def _record_receipt_valuation(
    db: AsyncSession,
    doc: Document,
    line: DocumentLine,
    product_template_id: UUID,
    stock_quantity: Decimal,
    unit_cost: Decimal | None,
    extra_unit_cost: Decimal,
    *,
    returned: bool,
) -> None:
    """Post the receipt layer, in the unit the stock is kept in.

    *stock_quantity* is the line quantity already converted, and *unit_cost*
    and *extra_unit_cost* are per that unit.
    """
    # An unpriced line still posts a layer (``unit_cost=None``), so reconciliation sees
    # it. A price is the supplier's, with their currency from the line or document.
    #
    # *extra_unit_cost* is the line's share of freight, duty and insurance, or margins
    # would miss it. An unpriced line gets it on top of its default cost, so it does not
    # look like a stated price.
    await core_api.valuation.record_receipt_async(
        db,
        doc.organization_id,
        product_template_id,
        stock_quantity,
        unit_cost,
        document_line_id=line.id,
        currency=line.currency or doc.currency,
        # FIFO consumes in business-date order.
        document_date=doc.scheduled_date,
        # A customer's return comes back at what it cost when it left, not the sale
        # price.
        reverses_line_id=line.corrects_line_id,
        extra_unit_cost=extra_unit_cost,
        # Nothing on a return was spent, a line that reverses no outflow
        # (one added by hand) included.
        internal=returned,
    )
