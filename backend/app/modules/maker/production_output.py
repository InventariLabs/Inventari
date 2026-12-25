"""Putting what a run made on the shelf: its batch, record, movement and layer."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import ItemCreateDTO, UserContextDTO
from app.core.public_api import core_api

from . import output_batch
from .models import ProductionOrder
from .production_cost import _refuse_a_unit_cost_a_record_cannot_keep_async
from .production_guards import refuse_a_held_back_output


async def receive_output(
    db: AsyncSession,
    organization_id: UUID,
    order: ProductionOrder,
    actual_qty: Decimal,
    unit_cost: Decimal,
    user: UserContextDTO,
    *,
    run_day: date,
    best_before: date | None,
    lot_name: str | None = None,
    cost_comes_at_the_finish: bool = False,
    a_zero_cost_is_stated: bool = False,
) -> tuple[UUID, UUID | None]:
    """Put the produced goods on the shelf (output = actual), in their batch.

    *lot_name* names a portion's batch; without it the run's own applies.
    *run_day* is the day the goods came out. Returns the record the goods were
    put on and the cost layer they opened.

    *cost_comes_at_the_finish* is for a portion: when nothing it was made of
    carried a price, its layer is posted as not yet known instead of at the rate
    of the product's older stock, and the finish states it.
    *a_zero_cost_is_stated* is for goods known to cost nothing: every consumed
    ingredient carried a price, or the run's portions already carry all of its
    cost. The layer is then posted at a stated zero; "nobody named a price" would
    make Core answer with the rate of the older stock.
    """
    await refuse_a_held_back_output(
        db, organization_id, order.output_storage_location_id
    )
    template = await core_api.product_templates.get_async(
        db, organization_id, order.output_template_id
    )
    await _refuse_a_unit_cost_a_record_cannot_keep_async(
        db, organization_id, order, unit_cost
    )
    # The record's purchase price is what the run cost, in the organization's
    # own money, kept where a person looks for it; the layer posted below is
    # what the stock is worth. A zero leaves the record silent, and the layer
    # says whether it means free or unknown (*a_zero_cost_is_stated*).
    #
    # The output's shelf is locked before its record is opened. The run already
    # holds the card (``consume_ingredients``).
    await core_api.stock.lock_async(
        db,
        organization_id,
        keys=[(order.output_template_id, order.output_storage_location_id)],
    )
    # Filed in the category the product's records carry, as a receipt does. A
    # product with no records yet stays unfiled.
    inherited_category_id = await core_api.items.inherited_category_async(
        db, organization_id, template_id=order.output_template_id
    )
    # Two runs naming the same batch fill one batch, as two receipts do, and a
    # batch that already exists keeps the dates it was opened with. A name nobody
    # gave is made up under the card's lock, so every run's output is a batch a
    # recall can follow.
    #
    # The run's own batch is the first one its output went into: a run filled in
    # portions under names of their own never carries a made-up one that no batch
    # answers to.
    batch_name = lot_name or order.output_lot_name
    if not batch_name:
        batch_name = await output_batch.next_batch_name(
            db, organization_id, order.output_template_id, run_day
        )
    output_lot_id = await core_api.stock.get_or_create_lot_async(
        db,
        organization_id,
        order.output_template_id,
        batch_name,
        production_date=run_day,
        expiry_date=best_before,
    )
    if order.output_lot_id is None:
        order.output_lot_id = output_lot_id
        order.output_lot_name = batch_name
    produced_item = await core_api.items.create_async(
        db,
        organization_id,
        ItemCreateDTO(
            name=template.name if template else 'Production output',
            template_id=order.output_template_id,
            category_id=inherited_category_id,
            location_id=order.output_storage_location_id,
            quantity=actual_qty,
            uom_id=template.uom_id if template else None,
            description=template.description if template else None,
            purchase_price=unit_cost if unit_cost > 0 else None,
            lot_id=output_lot_id,
            # As a receipt writes it: FEFO, the expiry views and To do read it.
            expiry_date=best_before,
        ),
        user=user,
        # Says a run made the record: a report of what was bought leaves it out.
        history_changes={
            'reason': 'production_run',
            'production_order_id': str(order.id),
            'production_order_number': order.number or str(order.id),
        },
        post_the_change=False,
    )
    if order.produced_item_id is None:
        order.produced_item_id = produced_item.id
    await core_api.stock.post_movement_async(
        db,
        organization_id,
        order.output_template_id,
        actual_qty,
        to_location_id=order.output_storage_location_id,
        lot_id=output_lot_id,
        reference_type='maker_production',
        reference_id=order.id,
        created_by=user.id,
    )

    # Posted even when the inputs carry no price: goods on the shelf without a
    # layer would break the equality between the shelf and the sum of the layers.
    # ``unit_cost=None`` tells Core that nobody named a price, and it answers
    # with the organization's own rate or a layer marked ``unknown``.
    layer_id = await core_api.valuation.record_receipt_async(
        db,
        organization_id=organization_id,
        product_template_id=order.output_template_id,
        quantity=actual_qty,
        unit_cost=unit_cost if unit_cost > 0 or a_zero_cost_is_stated else None,
        unpriced_stays_unknown=cost_comes_at_the_finish,
        internal=True,
        item_id=produced_item.id,
    )
    return produced_item.id, layer_id
