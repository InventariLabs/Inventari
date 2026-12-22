"""Taking a completed production run back.

A completed run stays as it was — its lines, its cost and its number are the
record of what happened — and the way back from a mistake is the entry beside
it that undoes the stock, the same way a receipt or an issue is undone by the
correction the warehouse writes for it. A run typed as 20 instead of 2 took
ten times its ingredients out of stock; by hand, putting them back is one
correction per ingredient and shelf by someone who knows where each came from.

What the run took is read back from the movements it wrote: one per shelf,
batch, owner and date it drew on, so each ingredient returns to the record it
left, with its batch and its expiry. The output comes off the record the run
opened for it, at the value that run put into it — the layer the run or its
portion opened, never the product's oldest layer, which may hold the cost of
an earlier run. Every movement of the reversal names the run, so the run's own
moves list and the moves register show the way out and the way back together.
"""

from __future__ import annotations

from datetime import datetime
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
from app.core.public_api import core_api

from ._status_labels import RunStatusRejectionError
from .models import ProductionOrder, ProductionOrderLine, ProductionPortion

_REFERENCE_TYPE = 'maker_production'


async def reverse_production(
    db: AsyncSession,
    organization_id: UUID,
    order_id: UUID,
    user: UserContextDTO,
) -> ProductionOrder:
    """Put back what a completed run consumed and take off what it made.

    Refused for a run that is not completed, and for a run whose output has
    been used or taken off stock: less than the run made stands to take back,
    and taking other stock in its place would hide the use. Moving the output
    between places is not a use — the reversal takes it off the shelf it stands
    on.

    Nothing commits here; the request owns the transaction, so a refusal
    halfway leaves the run and the stock as they were.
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
    # The reversal posts today, so today's period is the one that has to be
    # open — the same guard every stock-writing path asks first.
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

    The discipline the run itself follows on the way in: every card the
    reversal writes is locked before its first write.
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

    Read back from the movements the run wrote. Used by the way back from a
    completed run and by cancelling a run that never finished.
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

    A run in progress that used less than it took gives the rest back when it
    finishes (:func:`give_back`): that return is a move onto the shelf it came
    from, and the draw it answers is out only for what is left of it. Matched
    by product, shelf, batch and owner.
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

    The latest draw first, each part to the shelf, batch and date it left,
    at what it cost the run. The caller holds the locks. Answers the value
    that went back to the books.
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

    A run filled in portions opened a record per portion; each comes off its
    own. A run completed in one step has the one record it opened.

    Every record is checked before any comes off: portions share the batch
    they were filed under, and taking the first one off is a departure from
    that batch that the next one must not read as stock having left it.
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

    The record may stand on another shelf than the one the run put it on:
    moving it is not a use. A movement off the shelves since it was made — a
    draw, an issue, a stock take taking it down — refuses the reversal even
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

    The output leaves the shelf the record stands on now: moving the record
    between places carries the goods with it, and the reversal takes them off
    where they are.

    *layer_id* is the cost layer that record's goods came in on — the run's
    own, or the portion's — so the books give up what the run put in and not
    the product's oldest layer, which may belong to an earlier, differently
    priced run.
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
        # The batch the run put the output into: the movement says the same
        # batch the record it takes from is in.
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
    """What each ingredient cost the run per unit, as its line recorded."""
    lines = (
        await db.scalars(
            select(ProductionOrderLine).where(
                ProductionOrderLine.production_order_id == order_id
            )
        )
    ).all()
    return {line.child_template_id: line.unit_cost_snapshot for line in lines}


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

    The record it left is still there, at what the run left of it — on the
    shelf, or in the Consumed place when the run used it up, from where
    the goods return it to the shelf — unless somebody removed it since;
    then the goods come back as a record of their own with the same batch
    and date. A batch the run took from may
    have been put on hold since — the goods still go back into it, held.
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
    # Back at what it cost the run when it left, not at whatever the newest
    # layer of the product says today.
    await core_api.valuation.record_receipt_async(
        db,
        organization_id,
        move.product_template_id,
        move.quantity,
        rates.get(move.product_template_id),
        internal=True,
        item_id=restored_item_id,
    )
