"""The batch record of a completed run: what was made, of what, by whom.

The page a producer keeps or hands an inspector. The batches come from the
movements the run wrote, so the record says what the shelves gave, not what
the formula asked.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import ProductTemplateDTO, StockLotDTO, StockMoveDTO
from app.core.exceptions import EntityNotFoundError, ServiceRejectionError
from app.core.module_sdk import join_location_path
from app.core.public_api import core_api

from . import (
    output_batch,
    production_attachments,
    production_reversal,
    production_service,
)
from ._schemas_batches import (
    BatchRecordBatch,
    BatchRecordIngredient,
    BatchRecordRead,
    ProductionStepRead,
)
from .models import ProductionOrder, ProductionOrderLine
from .production_journal import unit_symbol
from .production_reads import recipe_name

#: Moves read per page while gathering a run's draw.
_PAGE = 200


async def _all_moves(
    db: AsyncSession, organization_id: UUID, order_id: UUID
) -> list[StockMoveDTO]:
    moves: list[StockMoveDTO] = []
    offset = 0
    while True:
        page = await core_api.stock_moves.list_by_reference_async(
            db,
            organization_id,
            'maker_production',
            order_id,
            limit=_PAGE,
            offset=offset,
        )
        moves.extend(page)
        if len(page) < _PAGE:
            return moves
        offset += _PAGE


def _taken_by_batch(
    moves: list[StockMoveDTO], output_template_id: UUID
) -> dict[UUID, dict[tuple[UUID | None, date | None], Decimal]]:
    """Ingredient -> (batch, date of the goods) -> quantity the run took.

    Only moves off a shelf into the run count; a run taken back also wrote the
    way back. Stock without a batch is grouped by its own expiry date, which
    the move records.
    """
    taken: dict[UUID, dict[tuple[UUID | None, date | None], Decimal]] = {}
    for move in moves:
        if (
            move.product_template_id == output_template_id
            or move.from_location_id is None
            or move.to_location_id is not None
        ):
            continue
        per_lot = taken.setdefault(move.product_template_id, {})
        key = (move.lot_id, None if move.lot_id else move.expiry_date)
        per_lot[key] = per_lot.get(key, Decimal('0')) + move.quantity
    return taken


def _made_by_batch(
    moves: list[StockMoveDTO], output_template_id: UUID
) -> dict[UUID, Decimal]:
    """Batch -> quantity of the run's output that went onto a shelf in it."""
    made: dict[UUID, Decimal] = {}
    for move in moves:
        if (
            move.product_template_id != output_template_id
            or move.lot_id is None
            or move.to_location_id is None
            or move.from_location_id is not None
        ):
            continue
        made[move.lot_id] = made.get(move.lot_id, Decimal('0')) + move.quantity
    return made


async def _lots_named(
    db: AsyncSession,
    organization_id: UUID,
    taken: dict[UUID, dict[tuple[UUID | None, date | None], Decimal]],
) -> dict[UUID, StockLotDTO]:
    """The batches the draws named.

    Only those: an ingredient's whole batch history grows without bound.
    """
    return {
        lot.id: lot
        for lot in await core_api.stock.get_lots_by_ids_async(
            db,
            organization_id,
            [
                lot_id
                for per_lot in taken.values()
                for lot_id, _expiry in per_lot
                if lot_id is not None
            ],
        )
    }


def _material_cost(lines: list[ProductionOrderLine]) -> Decimal | None:
    """What *lines* cost together; None when one of them has no known cost."""
    costs = [
        production_service.line_material_cost(
            line.consumed_qty, line.unit_cost_snapshot
        )
        for line in lines
    ]
    known = [cost for cost in costs if cost is not None]
    return sum(known, Decimal('0')) if len(known) == len(costs) else None


def _batch_read(
    lot_id: UUID | None,
    expiry: date | None,
    quantity: Decimal,
    lots: dict[UUID, StockLotDTO],
) -> BatchRecordBatch:
    lot = lots.get(lot_id) if lot_id is not None else None
    return BatchRecordBatch(
        lot_id=lot_id,
        lot_name=lot.name if lot else None,
        expiry_date=(lot.expiry_date or lot.use_by_date) if lot else expiry,
        quantity=quantity,
    )


def _ingredient_rows(
    lines: list[ProductionOrderLine],
    templates: dict[UUID, ProductTemplateDTO],
    taken: dict[UUID, dict[tuple[UUID | None, date | None], Decimal]],
    lots: dict[UUID, StockLotDTO],
) -> list[BatchRecordIngredient]:
    """One row per ingredient, with the batches it was taken from.

    A recipe may reach one product on several lines, and the movements name the
    product, not the line. One row per product, added up, keeps every batch
    beside the row that accounts for it.
    """
    lines_per_product: dict[UUID, list[ProductionOrderLine]] = {}
    for line in lines:
        lines_per_product.setdefault(line.child_template_id, []).append(line)

    rows: list[BatchRecordIngredient] = []
    for template_id, product_lines in lines_per_product.items():
        first = product_lines[0]
        shortfalls = [
            line.shortfall_qty
            for line in product_lines
            if line.shortfall_qty is not None
        ]
        template = templates.get(template_id)
        rows.append(
            BatchRecordIngredient(
                template_id=template_id,
                template_name=template.name if template else None,
                unit=first.unit,
                consumed_qty=sum(
                    (line.consumed_qty for line in product_lines), Decimal('0')
                ),
                shortfall_qty=sum(shortfalls, Decimal('0')) if shortfalls else None,
                unit_cost=first.unit_cost_snapshot,
                estimated_unit_cost_snapshot=first.estimated_unit_cost_snapshot,
                cost=_material_cost(product_lines),
                batches=[
                    _batch_read(lot_id, expiry, qty, lots)
                    for (lot_id, expiry), qty in taken.get(template_id, {}).items()
                ],
            )
        )
    return rows


async def _people_of(
    db: AsyncSession, organization_id: UUID, order: ProductionOrder
) -> dict[UUID | None, str]:
    """Who opened and who closed the run, by name."""
    return {
        user.id: user.full_name or user.email
        for user in await core_api.users.get_by_ids_async(
            db,
            organization_id,
            [uid for uid in (order.created_by, order.completed_by) if uid],
        )
    }


async def _path_of(
    db: AsyncSession, organization_id: UUID, location_id: UUID
) -> str | None:
    """The shelf the output went on, with the places it stands in."""
    location = await core_api.locations.get_async(db, organization_id, location_id)
    if location is None:
        return None
    _, ancestors = await core_api.locations.subtree_and_ancestors_async(
        db, organization_id, location.id
    )
    return join_location_path(
        [*(node.name for node in reversed(ancestors)), location.name]
    )


def _unit_cost(order: ProductionOrder) -> Decimal | None:
    """The unit cost kept at closing, else the total over what came out."""
    if order.unit_cost_snapshot is not None:
        return order.unit_cost_snapshot
    if order.total_cost is None or not order.actual_qty:
        return None
    return order.total_cost / order.actual_qty


async def build_batch_record(
    db: AsyncSession, organization_id: UUID, order_id: UUID
) -> BatchRecordRead:
    """The record of one run; refused for a run that never completed."""
    order = await production_service.get_order(db, organization_id, order_id)
    if order is None:
        raise EntityNotFoundError('production_order', str(order_id))
    if order.completed_at is None:
        raise ServiceRejectionError('production_record_not_completed')

    # A line that consumed nothing is there for the cost comparison only.
    lines = [
        line
        for line in await production_service.list_lines(db, organization_id, order_id)
        if line.consumed_qty > 0
    ]
    template_ids = list({line.child_template_id for line in lines})
    templates = await core_api.product_templates.get_many_async(
        db, organization_id, [*template_ids, order.output_template_id]
    )
    moves = await _all_moves(db, organization_id, order_id)
    # A standing run kept its draws less what its finish gave back; a run taken
    # back reads its draws as they were made.
    taken = _taken_by_batch(
        production_reversal.still_out(moves, order.output_template_id)
        if order.status == 'COMPLETED'
        else moves,
        order.output_template_id,
    )
    ingredients = _ingredient_rows(
        lines, templates, taken, await _lots_named(db, organization_id, taken)
    )

    # The run's own batch comes first; single-value fields speak of it.
    output_lots = await output_batch.lots_of_run_async(db, organization_id, order)
    output_lot = output_lots[0] if output_lots else None
    people = await _people_of(db, organization_id, order)
    output = templates.get(order.output_template_id)
    attachments = await production_attachments.list_attachments(
        db, organization_id, order_id
    )
    return BatchRecordRead(
        order_id=order.id,
        number=order.number,
        status=order.status,
        output_template_name=output.name if output else None,
        recipe_name=await recipe_name(db, organization_id, order.recipe_id),
        output_uom_symbol=await unit_symbol(db, organization_id, output),
        planned_qty=order.planned_qty,
        actual_qty=order.actual_qty,
        scrap_qty=order.scrap_qty,
        output_lot_name=order.output_lot_name,
        output_lot_status=output_lot.status if output_lot else None,
        output_batches=output_batch.run_batch_reads(
            output_lots, _made_by_batch(moves, order.output_template_id)
        ),
        production_date=order.production_date,
        best_before=(
            (output_lot.expiry_date or output_lot.use_by_date) if output_lot else None
        ),
        output_location_name=await _path_of(
            db, organization_id, order.output_storage_location_id
        ),
        ingredients=ingredients,
        steps=[ProductionStepRead.model_validate(step) for step in order.steps or []],
        material_cost=(
            sum((row.cost or Decimal('0') for row in ingredients), Decimal('0'))
            if lines
            else None
        ),
        uncosted_ingredients=sum(1 for row in ingredients if row.unit_cost is None),
        total_cost=order.total_cost,
        estimated_total_cost=order.estimated_total_cost,
        unit_cost=_unit_cost(order),
        created_by_name=people.get(order.created_by),
        created_at=order.created_at,
        completed_by_name=people.get(order.completed_by),
        completed_at=order.completed_at,
        notes=order.notes,
        attachments=[
            production_attachments.to_read(organization_id, row) for row in attachments
        ],
    )
