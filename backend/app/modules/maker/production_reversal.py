"""Taking a completed production run back.

A completed run stays as the record of what happened; the way back from a
mistake is an entry beside it that undoes the stock, as a warehouse correction
undoes a receipt.

What the run took is read back from the movements it wrote (one per shelf,
batch, owner and date), so each ingredient returns to the record it left. The
output comes off the record the run opened for it, at the value the run put
into it: the layer the run or its portion opened, never the product's oldest,
which may hold the cost of an earlier run. Every movement of the reversal names
the run.
"""

from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import (
    AuditAction,
    AuditTargetType,
    ItemCreateDTO,
    ItemDTO,
    RecordPostDTO,
    StockMoveDTO,
    UserContextDTO,
)
from app.core.exceptions import EntityNotFoundError, ServiceRejectionError
from app.core.module_sdk import PRICE_SCALE
from app.core.money import quantise
from app.core.public_api import core_api

from . import batch_events
from ._status_labels import RunStatusRejectionError
from .models import ProductionOrder, ProductionOrderLine, ProductionPortion
from .production_reads import get_order, list_portions

_REFERENCE_TYPE = 'maker_production'


async def reverse_production(
    db: AsyncSession,
    organization_id: UUID,
    order_id: UUID,
    user: UserContextDTO,
) -> ProductionOrder:
    """Put back what a completed run consumed and take off what it made.

    Refused for a run that is not completed, and for one whose output has been
    used or taken off stock: taking other stock in its place would hide the
    use. Moving the output between places is not a use.

    Does not commit; the request owns the transaction, so a refusal halfway
    leaves the run and the stock as they were.
    """
    order = (
        await db.execute(
            select(ProductionOrder)
            .where(
                ProductionOrder.organization_id == organization_id,
                ProductionOrder.id == order_id,
            )
            .with_for_update()
        )
    ).scalar_one_or_none()
    if order is None:
        raise EntityNotFoundError(
            'production_order', f'Production order {order_id} not found'
        )
    if order.status != 'COMPLETED':
        raise RunStatusRejectionError(
            'production_reverse_not_completed',
            status=order.status,
        )
    # The reversal posts today, so today's period has to be open.
    await core_api.periods.check_not_closed_async(
        db,
        organization_id,
        await core_api.organizations.today_async(db, organization_id),
    )

    moves = await _lock_the_run_cards(db, organization_id, order)
    await _take_the_outputs_off(db, organization_id, order, user)
    await put_ingredients_back(db, organization_id, order, user, moves=moves)

    order.status = 'REVERSED'
    await core_api.audit_log.log_action_async(
        db,
        organization_id=organization_id,
        user_id=user.id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.MAKER_PRODUCTION_ORDER,
        target_id=order.id,
        snapshot={
            'name': order.number,
            'old_status': 'COMPLETED',
            'new_status': 'REVERSED',
        },
    )
    await db.flush()
    return order


async def _lock_the_run_cards(
    db: AsyncSession, organization_id: UUID, order: ProductionOrder
) -> list[StockMoveDTO]:
    """The run's movements, with every card they touch locked, sorted.

    Every card the reversal writes is locked before its first write, as the run
    locks them on the way in.
    """
    moves = await core_api.stock_moves.list_by_reference_async(
        db, organization_id, _REFERENCE_TYPE, order.id, limit=10_000
    )
    await core_api.stock.lock_async(
        db,
        organization_id,
        keys=sorted(
            {(move.product_template_id, None) for move in moves}
            | {(order.output_template_id, None)}
        ),
    )
    return moves


async def put_ingredients_back(
    db: AsyncSession,
    organization_id: UUID,
    order: ProductionOrder,
    user: UserContextDTO,
    *,
    moves: list[StockMoveDTO] | None = None,
) -> None:
    """Return every draw of the run to the shelf, batch and date it came from.

    For taking back a completed run and for cancelling one that never finished.
    """
    if moves is None:
        moves = await _lock_the_run_cards(db, organization_id, order)
    history = _history(order)
    rates = await _ingredient_rates(db, order.id)
    for move in still_out(moves, order.output_template_id):
        await _put_the_ingredient_back(
            db, organization_id, order, move, user, history, rates
        )


def still_out(
    moves: list[StockMoveDTO], output_template_id: UUID
) -> list[StockMoveDTO]:
    """The run's draws of its ingredients, less what it has put back since.

    A run that used less than it took gives the rest back when it finishes
    (:func:`give_back`), a move onto the shelf it came from. A draw is out only
    for what is left of it, matched by product, shelf, batch and owner.
    """
    back: dict[tuple[UUID, UUID | None, UUID | None, UUID | None], Decimal] = {}
    for move in moves:
        if (
            move.to_location_id is not None
            and move.from_location_id is None
            and move.product_template_id != output_template_id
        ):
            key = _grain(move, move.to_location_id)
            back[key] = back.get(key, Decimal('0')) + move.quantity
    out: list[StockMoveDTO] = []
    for move in moves:
        if (
            move.from_location_id is None
            or move.to_location_id is not None
            or move.product_template_id == output_template_id
        ):
            continue
        key = _grain(move, move.from_location_id)
        returned = min(back.get(key, Decimal('0')), move.quantity)
        if returned:
            back[key] -= returned
        if move.quantity > returned:
            out.append(move.model_copy(update={'quantity': move.quantity - returned}))
    return out


def _grain(
    move: StockMoveDTO, shelf: UUID
) -> tuple[UUID, UUID | None, UUID | None, UUID | None]:
    return (move.product_template_id, shelf, move.lot_id, move.owner_id)


async def give_back(
    db: AsyncSession,
    organization_id: UUID,
    order: ProductionOrder,
    user: UserContextDTO,
    template_id: UUID,
    qty: Decimal,
) -> Decimal:
    """Return *qty* of an ingredient the run took to the records it came from.

    The latest draw first, each part to the shelf, batch and date it left, at
    what it cost the run. The caller holds the locks. Answers the value that
    went back to the books.
    """
    moves = await core_api.stock_moves.list_by_reference_async(
        db, organization_id, _REFERENCE_TYPE, order.id, limit=10_000
    )
    history = _history(order, 'production_run_unused')
    rates = await _ingredient_rates(db, order.id)
    rate = rates.get(template_id)
    left = qty
    for move in reversed(still_out(moves, order.output_template_id)):
        if left <= 0:
            break
        if move.product_template_id != template_id:
            continue
        part = min(left, move.quantity)
        await _put_the_ingredient_back(
            db,
            organization_id,
            order,
            move.model_copy(update={'quantity': part}),
            user,
            history,
            rates,
        )
        left -= part
    returned = qty - left
    return returned * rate if rate is not None else Decimal('0')


async def _take_the_outputs_off(
    db: AsyncSession,
    organization_id: UUID,
    order: ProductionOrder,
    user: UserContextDTO,
) -> None:
    """Take everything the run put on the shelf off again.

    A run filled in portions opened a record per portion. Every record is
    checked before any comes off: portions may share a batch, and taking the
    first off is a departure the next must not read as stock having left it.
    """
    history = _history(order)
    portions = (
        await db.scalars(
            select(ProductionPortion)
            .where(ProductionPortion.production_order_id == order.id)
            .order_by(ProductionPortion.created_at)
        )
    ).all()
    entries = (
        [
            (portion.item_id, portion.qty, portion.created_at, portion.layer_id)
            for portion in portions
        ]
        if portions
        else [
            (
                order.produced_item_id,
                order.actual_qty or Decimal('0'),
                order.completed_at or order.created_at,
                order.output_layer_id,
            )
        ]
    )
    for item_id, made, since, _layer_id in entries:
        await _check_the_output_is_there(
            db, organization_id, order, item_id=item_id, made=made, since=since
        )
    for item_id, made, _since, layer_id in entries:
        await _take_the_output_off(
            db,
            organization_id,
            order,
            user,
            history,
            item_id=item_id,
            made=made,
            layer_id=layer_id,
        )


def _history(
    order: ProductionOrder, reason: str = 'production_run_reversed'
) -> dict[str, str]:
    return {
        'reason': reason,
        'production_order_id': str(order.id),
        'production_order_number': order.number or str(order.id),
    }


async def _check_the_output_is_there(
    db: AsyncSession,
    organization_id: UUID,
    order: ProductionOrder,
    *,
    item_id: UUID | None,
    made: Decimal,
    since: datetime,
) -> None:
    """Refuse the reversal when the run's output has been used or is gone.

    Moving the record to another shelf is not a use. Any other movement off the
    shelves since it was made (a draw, an issue, a stock take) refuses, even
    when later stock replenished the record.
    """
    produced = (
        await core_api.items.get_for_update_async(db, organization_id, item_id)
        if item_id is not None
        else None
    )
    if produced is None or (produced.quantity or Decimal('0')) < made:
        raise ServiceRejectionError('production_reverse_output_used')
    if await core_api.stock_moves.any_departure_async(
        db,
        organization_id,
        product_template_id=order.output_template_id,
        lot_id=produced.lot_id,
        owner_id=None,
        since=since,
        excluded_reference_ids=[order.id],
        transfers_are_departures=False,
    ):
        raise ServiceRejectionError('production_reverse_output_used')


async def _take_the_output_off(
    db: AsyncSession,
    organization_id: UUID,
    order: ProductionOrder,
    user: UserContextDTO,
    history: dict[str, str],
    *,
    item_id: UUID | None,
    made: Decimal,
    layer_id: UUID | None,
) -> None:
    """Take a quantity of the run's output off the record the run opened for it.

    It leaves the shelf the record stands on now, not the one the run used.

    *layer_id* is the cost layer the goods came in on, the run's or the
    portion's, so the books give up what the run put in and not the product's
    oldest layer.
    """
    produced = (
        await core_api.items.get_for_update_async(db, organization_id, item_id)
        if item_id is not None
        else None
    )
    if produced is None:
        raise ServiceRejectionError('production_reverse_output_used')
    await core_api.stock.post_movement_async(
        db,
        organization_id,
        order.output_template_id,
        made,
        from_location_id=produced.location_id,
        lot_id=produced.lot_id,
        require_active_lot=False,
        reference_type=_REFERENCE_TYPE,
        reference_id=order.id,
        created_by=user.id,
        records=[
            RecordPostDTO(
                item_id=produced.id,
                new_quantity=(produced.quantity or Decimal('0')) - made,
                history=history,
                file_when_emptied=True,
            )
        ],
    )
    await core_api.valuation.record_delivery_async(
        db,
        organization_id,
        order.output_template_id,
        made,
        item_id=produced.id,
        reverses_layer_id=layer_id,
    )


async def _ingredient_rates(
    db: AsyncSession, order_id: UUID
) -> dict[UUID, Decimal | None]:
    """What one unit the run took off the records cost it, per ingredient.

    A line's rate also covers its shortfall, valued at the estimate; that part
    never left the records, so it is taken out of what goes back.
    """
    lines = (
        await db.scalars(
            select(ProductionOrderLine).where(
                ProductionOrderLine.production_order_id == order_id
            )
        )
    ).all()
    rates = {line.child_template_id: line.unit_cost_snapshot for line in lines}
    for template_id, rate in rates.items():
        own = [line for line in lines if line.child_template_id == template_id]
        short = sum((line.shortfall_qty or Decimal('0') for line in own), Decimal('0'))
        drawn = sum((line.consumed_qty for line in own), Decimal('0')) - short
        if rate is None or not short or drawn <= 0:
            continue
        missing = sum(
            (
                (line.shortfall_qty or Decimal('0'))
                * (line.estimated_unit_cost_snapshot or Decimal('0'))
                for line in own
            ),
            Decimal('0'),
        )
        # An ingredient with no estimate has a rate of what was drawn alone.
        if missing:
            value = rate * (drawn + short) - missing
            rates[template_id] = quantise(max(value, Decimal('0')) / drawn, PRICE_SCALE)
    return rates


async def _find_the_record_it_left(
    db: AsyncSession,
    organization_id: UUID,
    move: StockMoveDTO,
    shelf: UUID,
) -> ItemDTO | None:
    """The record a draw took from *shelf*, standing there or filed as used up."""
    for on_shelf, emptied_from in ((shelf, None), (None, shelf)):
        record = await core_api.items.find_stock_row_async(
            db,
            organization_id,
            template_id=move.product_template_id,
            expiry_date=move.expiry_date,
            storage_location_id=on_shelf,
            emptied_from=emptied_from,
            lot_id=move.lot_id,
            owner_id=move.owner_id,
        )
        if record is None and move.lot_id is not None and move.expiry_date is not None:
            # A batch keeps its date on the batch; its records may carry none.
            record = await core_api.items.find_stock_row_async(
                db,
                organization_id,
                template_id=move.product_template_id,
                storage_location_id=on_shelf,
                emptied_from=emptied_from,
                lot_id=move.lot_id,
                owner_id=move.owner_id,
            )
        if record is not None:
            return record
    return None


async def _put_the_ingredient_back(
    db: AsyncSession,
    organization_id: UUID,
    order: ProductionOrder,
    move: StockMoveDTO,
    user: UserContextDTO,
    history: dict[str, str],
    rates: dict[UUID, Decimal | None],
) -> None:
    """Return one draw of the run to the shelf, batch and date it came from.

    The record it left is on the shelf, or in the Consumed place when the run
    used it up; if somebody removed it since, the goods come back as a new
    record with the same batch and date. A batch put on hold since still takes
    its goods back, held.
    """
    shelf = move.from_location_id
    if shelf is None:
        return
    record = await _find_the_record_it_left(db, organization_id, move, shelf)
    posts: list[RecordPostDTO] = []
    restored_item_id: UUID | None = None
    if record is not None:
        locked = await core_api.items.get_for_update_async(
            db, organization_id, record.id
        )
        if locked is not None:
            restored_item_id = locked.id
            posts.append(
                RecordPostDTO(
                    item_id=locked.id,
                    new_quantity=(locked.quantity or Decimal('0')) + move.quantity,
                    history=history,
                )
            )
    if not posts:
        template = await core_api.product_templates.get_async(
            db, organization_id, move.product_template_id
        )
        restored = await core_api.items.create_async(
            db,
            organization_id,
            ItemCreateDTO(
                name=template.name if template else 'Production ingredient',
                template_id=move.product_template_id,
                location_id=shelf,
                quantity=move.quantity,
                uom_id=template.uom_id if template else None,
                expiry_date=move.expiry_date,
                lot_id=move.lot_id,
                owner_id=move.owner_id,
            ),
            user=user,
            history_changes=history,
            post_the_change=False,
        )
        restored_item_id = restored.id
    await core_api.stock.post_movement_async(
        db,
        organization_id,
        move.product_template_id,
        move.quantity,
        to_location_id=shelf,
        lot_id=move.lot_id,
        owner_id=move.owner_id,
        require_active_lot=False,
        reference_type=_REFERENCE_TYPE,
        reference_id=order.id,
        created_by=user.id,
        records=posts,
    )
    # At what it cost the run when it left, not at the newest layer's rate.
    await core_api.valuation.record_receipt_async(
        db,
        organization_id,
        move.product_template_id,
        move.quantity,
        rates.get(move.product_template_id),
        internal=True,
        item_id=restored_item_id,
    )


async def cancel_order(
    db: AsyncSession,
    organization_id: UUID,
    order_id: UUID,
    user: UserContextDTO,
    *,
    reason: str | None = None,
) -> ProductionOrder:
    """Cancel a DRAFT order or one that is in progress. COMPLETED orders are immutable.

    Cancelling a run in progress puts its ingredients back on the records and in
    the batches they came from
    (:func:`put_ingredients_back`). A run that has already put
    portions on the shelf is refused: what it made would have to be taken off
    first.

    ``reason`` is mirrored to the audit log, so it survives the order row.
    """
    order = await get_order(db, organization_id, order_id)
    if order is None:
        raise EntityNotFoundError(
            'production_order', f'Production order {order_id} not found'
        )
    # The row lock a completion takes, so a cancel arriving mid-completion waits
    # and sees the run past its draft.
    await db.refresh(order, with_for_update=True)
    if order.status not in ('DRAFT', 'IN_PROGRESS'):
        raise RunStatusRejectionError(
            'production_cancel_not_draft', status=order.status
        )
    old_status = order.status
    if old_status == 'IN_PROGRESS':
        if await list_portions(db, organization_id, order.id):
            raise ServiceRejectionError('production_cancel_has_portions')
        await put_ingredients_back(db, organization_id, order, user)
    order.status = 'CANCELLED'
    order.completed_at = datetime.now(tz=UTC)
    order.completed_by = user.id
    order.cancel_reason = reason
    await core_api.audit_log.log_action_async(
        db,
        organization_id=organization_id,
        user_id=user.id,
        action=AuditAction.UPDATE,
        target_type=AuditTargetType.MAKER_PRODUCTION_ORDER,
        target_id=order.id,
        snapshot={
            'name': order.number,
            'old_status': old_status,
            'new_status': 'CANCELLED',
        },
        reason=reason,
    )
    await db.flush()
    await batch_events.cancelled(db, order)
    return order
