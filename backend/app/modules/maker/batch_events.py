"""What production announces about a run: started, a portion added, finished, moved, cancelled.

A trade add-on keeps a log on the batch — smoking temperatures, a gravity
reading, the day a ham is cured until — and needs to hear when the batch
moves. The events ride the run's own transaction (``emit_transactional_async``)
and are published after it commits, so a run that is refused announces
nothing. The add-on never posts stock: it hears what went in and what came
out, and keeps its own record.
"""

from __future__ import annotations

from collections.abc import Iterable

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.public_api import core_api

from . import processing_loss
from .models import ProductionOrder, ProductionOrderLine, ProductionPortion

#: The event names, in the ``maker`` namespace this module owns.
BATCH_STARTED = 'maker.batch_started'
PORTION_ADDED = 'maker.portion_added'
BATCH_FINISHED = 'maker.batch_finished'
BATCH_MOVED = 'maker.batch_moved'
BATCH_CANCELLED = 'maker.batch_cancelled'


def _went_in(lines: Iterable[ProductionOrderLine]) -> list[dict[str, object]]:
    return [
        {
            'template_id': str(line.child_template_id),
            'qty': str(line.consumed_qty),
            'unit': line.unit,
        }
        for line in lines
    ]


def _common(order: ProductionOrder) -> dict[str, object]:
    return {
        'organization_id': str(order.organization_id),
        'batch_id': str(order.id),
        'number': order.number,
        'output_template_id': str(order.output_template_id),
    }


async def started(
    db: AsyncSession, order: ProductionOrder, lines: Iterable[ProductionOrderLine]
) -> None:
    await core_api.events.emit_transactional_async(
        db,
        BATCH_STARTED,
        {
            **_common(order),
            'recipe_id': str(order.recipe_id) if order.recipe_id else None,
            'planned_qty': str(order.planned_qty),
            'went_in': _went_in(lines),
        },
    )


async def portion_added(
    db: AsyncSession, order: ProductionOrder, portion: ProductionPortion
) -> None:
    await core_api.events.emit_transactional_async(
        db,
        PORTION_ADDED,
        {
            **_common(order),
            'portion_id': str(portion.id),
            'qty': str(portion.qty),
            'made_on': portion.made_on.isoformat(),
            'lot_name': portion.lot_name,
        },
    )


async def finished(
    db: AsyncSession, order: ProductionOrder, lines: Iterable[ProductionOrderLine]
) -> None:
    loss = processing_loss.loss_read(order)
    await core_api.events.emit_transactional_async(
        db,
        BATCH_FINISHED,
        {
            **_common(order),
            'recipe_id': str(order.recipe_id) if order.recipe_id else None,
            'planned_qty': str(order.planned_qty),
            'went_in': _went_in(lines),
            'came_out': str(order.actual_qty),
            'loss': loss.model_dump(mode='json') if loss is not None else None,
        },
    )


async def moved(db: AsyncSession, order: ProductionOrder) -> None:
    """A planned run was given another day or another size."""
    await core_api.events.emit_transactional_async(
        db,
        BATCH_MOVED,
        {
            **_common(order),
            'planned_qty': str(order.planned_qty),
            'production_date': order.production_date.isoformat()
            if order.production_date
            else None,
        },
    )


async def cancelled(db: AsyncSession, order: ProductionOrder) -> None:
    await core_api.events.emit_transactional_async(db, BATCH_CANCELLED, _common(order))
