"""Goods made for an order that the shelf never held: what is missing, and their receipt.

A home baker makes the cake the day it is picked up: nothing is ever counted into stock,
so nothing can go out. What the order's dispatch place lacks is brought in on an ordinary
receipt, and the hand-over takes it out on an ordinary goods issue, both in the caller's
transaction.

A product with a recipe is left to production, which also takes the ingredients, and goods
promised from a run or a delivery are left to that source.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from decimal import Decimal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.module_sdk import (
    ConflictRejectionError,
    ServiceRejectionError,
    keeps_until,
)
from app.core.public_api import core_api
from app.modules.warehouse.schemas import DocumentCreate, DocumentLineCreate
from app.modules.warehouse.warehouse_api import warehouse_api

from ._orders import MODULE
from ._promises import products_with_recipe
from ._reserve import (
    DocumentRead,
    allocate_lines,
    dispatch_location,
    line_expires_from,
    read_documents,
    recompute,
)
from ._state import covered
from .models import SalesOrder, SalesOrderDocument, SalesOrderLine
from .schemas import LineToMake, MadeLine

ZERO = Decimal('0')


async def _missing(
    db: AsyncSession,
    org_id: UUID,
    order: SalesOrder,
    place: UUID | None,
    held: Mapping[UUID, Decimal],
) -> dict[UUID, Decimal]:
    """Per line, what is neither delivered, held nor on the dispatch place's shelves.

    Planned for the whole order at once, so two lines of one product never count the
    same piece on the shelf twice.
    """

    wanted = {
        line.id: need
        for line in order.lines
        if line.is_stock
        and line.product_template_id is not None
        and (need := line.quantity - line.quantity_delivered - held.get(line.id, ZERO))
        > ZERO
    }
    if not wanted:
        return {}
    planned = await allocate_lines(db, org_id, order, place, wanted)
    left = {
        line_id: need - sum((part for _, part in planned.get(line_id, ())), ZERO)
        for line_id, need in wanted.items()
    }
    return {line_id: quantity for line_id, quantity in left.items() if quantity > ZERO}


def _blocked(order: SalesOrder, line: SalesOrderLine, recipes: set[UUID]) -> str | None:
    if any(
        promise.line_id == line.id and promise.status == 'open'
        for promise in order.promises
    ):
        return 'promise'
    return 'recipe' if line.product_template_id in recipes else None


async def lines_to_make(
    db: AsyncSession,
    org_id: UUID,
    order: SalesOrder,
    documents: Sequence[DocumentRead],
    place: UUID | None,
    held: Mapping[UUID, Decimal],
) -> dict[UUID, LineToMake]:
    """What a confirmed order still lacks, by line, for the step that says it was made.

    ``held`` is what each line's documents hold as they stand now.

    Empty while a goods issue of the order is back in draft or waits for approval: that
    decision comes first.
    """

    if (
        place is None
        or order.status != 'CONFIRMED'
        or any(doc.undecided for doc in documents)
    ):
        return {}
    missing = await _missing(db, org_id, order, place, held)
    if not missing:
        return {}
    lines = [line for line in order.lines if line.id in missing]
    recipes = await products_with_recipe(db, org_id)
    cards = await core_api.product_templates.get_many_async(
        db,
        org_id,
        [line.product_template_id for line in lines if line.product_template_id],
    )
    today = await core_api.organizations.today_async(db, org_id)
    found: dict[UUID, LineToMake] = {}
    for line in lines:
        assert line.product_template_id is not None
        card = cards.get(line.product_template_id)
        dated = (
            core_api.stock.resolve_removal_strategy(card) == 'FEFO'
            or await line_expires_from(db, org_id, order, line) is not None
        )
        found[line.id] = LineToMake(
            quantity=missing[line.id],
            blocked=_blocked(order, line, recipes),
            needs_expiry=dated,
            expiry_date=keeps_until(card.shelf_life_days, today)
            if dated and card
            else None,
        )
    return found


async def receive_made(
    db: AsyncSession,
    org_id: UUID,
    order: SalesOrder,
    made: Sequence[MadeLine],
    user_id: UUID,
) -> None:
    """Bring what was made for the order into its dispatch place, on one receipt.

    ``made`` is what the person was shown and agreed to; anything else missing by now
    refuses, so nobody records goods they did not make. The receipt names no price: what
    the goods cost to make is not known here.
    """

    documents = await read_documents(db, org_id, order)
    if any(doc.blocks_reserving for doc in documents):
        raise ServiceRejectionError('sales_issue_sent_back')
    if any(doc.undecided for doc in documents):
        raise ServiceRejectionError('sales_issue_waiting_approval')
    await recompute(db, org_id, order)
    place = await dispatch_location(db, org_id, order)
    if place is None:
        raise ServiceRejectionError('sales_no_dispatch_location')
    await core_api.stock.lock_async(
        db,
        org_id,
        keys=[
            (line.product_template_id, None)
            for line in order.lines
            if line.is_stock and line.product_template_id is not None
        ],
    )
    held = {line.id: line.quantity_reserved for line in order.lines}
    missing = await _missing(db, org_id, order, place, held)
    if sorted((item.line_id, item.quantity) for item in made) != sorted(
        missing.items()
    ):
        raise ConflictRejectionError('sales_made_changed')
    recipes = await products_with_recipe(db, org_id)
    dates = {item.line_id: item.expiry_date for item in made}
    lines = [line for line in order.lines if line.id in missing]
    for line in lines:
        blocked = _blocked(order, line, recipes)
        if blocked == 'promise':
            raise ServiceRejectionError('sales_made_promised', line=line.name)
        if blocked == 'recipe':
            raise ServiceRejectionError('sales_made_has_recipe', line=line.name)
    receipt = await warehouse_api.create_and_confirm_document_async(
        db,
        org_id,
        DocumentCreate(
            type='INTERNAL_IN',
            target_location_id=place,
            external_reference=order.number[:100],
            meta_data={MODULE: {'order_id': str(order.id), 'number': order.number}},
            lines=[
                DocumentLineCreate(
                    product_template_id=line.product_template_id,
                    name=line.name,
                    expected_quantity=missing[line.id],
                    uom_id=line.uom_id,
                    expiry_date=dates[line.id],
                    # A line that names its shelf is not sent elsewhere by put-away.
                    target_location_id=place,
                    # Not ``order_line_id``: that key says what a line ships.
                    meta_data={MODULE: {'made_for': str(line.id)}},
                )
                for line in lines
            ],
        ),
        user_id,
        module=MODULE,
    )
    if receipt.status != 'CONFIRMED':
        raise ServiceRejectionError('sales_made_needs_approval')
    await warehouse_api.complete_document_async(db, org_id, receipt.id, MODULE, user_id)
    order.documents.append(SalesOrderDocument(document_id=receipt.id))
    await db.flush()


def refuse_unless_covered(order: SalesOrder, documents: Sequence[DocumentRead]) -> None:
    """After the receipt, every line must be held for the goods issue, or nothing stays.

    The refusal takes the receipt back with it: goods recorded as made for an order that
    did not leave would stand in stock with nobody having asked for them there.
    """

    if any(doc.undecided for doc in documents):
        raise ServiceRejectionError('sales_made_needs_approval')
    for line in order.lines:
        if line.is_stock and not covered(line):
            raise ServiceRejectionError('sales_made_not_covered', line=line.name)
