"""
Stock valuation: FIFO cost layers and an average-cost rate.

Each receipt opens a ``StockValuationLayer`` and a delivery drains the open
ones, oldest first. A rate is sum(remaining_qty * unit_cost) over
sum(remaining_qty).

A Core service writing a Core model, exposed as ``core_api.valuation``, so the
``allow_direct_db_access`` marker does not apply.
"""

import uuid
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any, cast
from uuid import UUID

from sqlalchemy import (
    Date,
    Select,
    and_,
    column,
    distinct,
    func,
    literal,
    or_,
    select,
    table,
)
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import DocumentLineCostDTO
from app.core.db_utils import in_ids
from app.core.exceptions import ServiceRejectionError
from app.core.logging import get_logger
from app.core.money import quantise
from app.core.posting_batch import current_batch, posting_document_date
from app.i18n.service import stated_quantity
from app.models.item import Item
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.stock_valuation_layer import (
    TOTAL_VALUE_MAX,
    UNIT_COST_MAX,
    CostBasis,
    StockValuationLayer,
    layer_dated_at,
)
from app.schemas.validators import PRICE_SCALE

logger = get_logger(__name__)

#: Decimals a cost keeps, those of ``StockValuationLayer.unit_cost``. Coarser
#: moves prices stated per kilogram: at two places 0.0234 a gram reads 0.02,
#: and at four, 6.99 a kilogram is valued at 7.00.
COST_PLACES = PRICE_SCALE


def _refuse_a_cost_past_its_column(
    *,
    product: str,
    unit_cost: Decimal,
    total_value: Decimal,
) -> None:
    """Refuse a cost or a value the layer's columns cannot hold, by name.

    ``unit_cost`` is ``numeric(14, 6)``, ``total_value`` ``numeric(14, 2)``. A
    huge receipt, or a late cost spread over a tiny remainder, would otherwise
    get a server error from the driver.
    """
    if abs(unit_cost) > UNIT_COST_MAX:
        raise ServiceRejectionError(
            'stock_layer_unit_cost_above_ceiling',
            product=product,
            cost=stated_quantity(unit_cost),
            ceiling=stated_quantity(UNIT_COST_MAX),
        )
    if abs(total_value) > TOTAL_VALUE_MAX:
        raise ServiceRejectionError(
            'stock_layer_value_above_ceiling',
            product=product,
            value=stated_quantity(total_value),
            ceiling=stated_quantity(TOTAL_VALUE_MAX),
        )


@dataclass(frozen=True)
class DeliveryPosting:
    """What an outflow took off the books.

    ``cost`` is what the consumed layers were worth, or ``None`` when they could
    not say: they did not cover the move, held unpriced stock, or were not all
    in the organization's currency. A caller pricing what the outflow produced
    needs to know. ``taken`` is how much came off each of ``consumed_layers``.
    """

    consumed_layers: list['StockValuationLayer']
    cost: Decimal | None
    taken: list[Decimal] = field(default_factory=list)


async def _organization_currency(db: AsyncSession, organization_id: UUID) -> str | None:
    """What this organization keeps its books in, or None if it never said."""
    return cast(
        str | None,
        await db.scalar(
            select(Organization.currency).where(Organization.id == organization_id)
        ),
    )


async def _template_for_organization(
    db: AsyncSession, organization_id: UUID, product_template_id: UUID
) -> ProductTemplate | None:
    """The product card, if it is global or the organization's own.

    Inside a posting it is found by identity, saving a statement a line; outside,
    a select also settles the relationships of a card already in the session.
    """
    if current_batch(db) is not None:
        template = await db.get(ProductTemplate, product_template_id)
        if template is None or template.organization_id not in (organization_id, None):
            return None
        return template
    return cast(
        ProductTemplate | None,
        await db.scalar(
            select(ProductTemplate).where(
                ProductTemplate.id == product_template_id,
                (ProductTemplate.organization_id == organization_id)
                | (ProductTemplate.organization_id.is_(None)),
            )
        ),
    )


def _fifo_order() -> tuple[Any, ...]:
    """The order layers are drained in, oldest first.

    By business date (the document's scheduled date), so a late booking cannot
    push its goods back; the write date where a layer has none. ``created_at``
    then ``id`` break same-day ties.
    """
    return (
        func.coalesce(
            StockValuationLayer.document_date,
            func.cast(StockValuationLayer.created_at, Date),
        ).asc(),
        StockValuationLayer.created_at.asc(),
        StockValuationLayer.id.asc(),
    )


def _open_layers(
    organization_id: UUID,
    template_ids: Iterable[UUID],
    reverses_line_id: UUID | None = None,
    reverses_layer_id: UUID | None = None,
) -> Select[Any]:
    """The layers a delivery of these products drains, locked, in drain order."""
    return (
        select(StockValuationLayer)
        .where(
            StockValuationLayer.product_template_id.in_(list(template_ids)),
            # Layers are org-owned even for global templates: delivery
            # must consume only the caller's own layers.
            StockValuationLayer.organization_id == organization_id,
            StockValuationLayer.remaining_qty > 0,
            StockValuationLayer.direction == 'IN',
        )
        .order_by(
            # The product's own queue; across products the order is by product.
            StockValuationLayer.product_template_id,
            # The layer the caller names (a production run's own output) goes
            # first; ``False`` sorts before ``True``.
            (StockValuationLayer.id != reverses_layer_id)
            if reverses_layer_id is not None
            else literal(False),
            # Then the layer of the line being reversed.
            (StockValuationLayer.document_line_id != reverses_line_id)
            if reverses_line_id is not None
            else literal(False),
            *_fifo_order(),
        )
        # Locked while drained: anchor locks are per location and a layer
        # belongs to a product, so two outflows from different shelves could
        # otherwise drain one layer and lose a write. Locking in drain order
        # keeps them from deadlocking; ``of=`` names the table, or an outer
        # join added here would make the query fail.
        #
        # Per product, not per shelf, by choice (ADR-020): a layer has no
        # location, so outflows from two warehouses wait on each other.
        # Narrowing it needs a location on the layer, which changes valuation.
        .with_for_update(of=[StockValuationLayer])
    )


#: The warehouse's document lines, which name the record a delivery landed on.
#: Core cannot import the module's model.
_DOCUMENT_LINES = table(
    'document_lines',
    column('id'),
    column('item_id'),
)


def _open_layers_of_record(
    organization_id: UUID,
    product_template_id: UUID,
    item_id: UUID,
) -> Select[tuple[StockValuationLayer]]:
    """The open receipt layers on one record's stock, locked.

    A record's own receipt carries its ``item_id``; a delivery document's layer
    carries only its line, which names the record.
    """
    return (
        select(StockValuationLayer)
        .outerjoin(
            _DOCUMENT_LINES,
            _DOCUMENT_LINES.c.id == StockValuationLayer.document_line_id,
        )
        .where(
            StockValuationLayer.organization_id == organization_id,
            StockValuationLayer.product_template_id == product_template_id,
            StockValuationLayer.remaining_qty > 0,
            StockValuationLayer.direction == 'IN',
            or_(
                StockValuationLayer.item_id == item_id,
                and_(
                    StockValuationLayer.item_id.is_(None),
                    _DOCUMENT_LINES.c.item_id == item_id,
                ),
            ),
        )
        .order_by(StockValuationLayer.id)
        .with_for_update(of=[StockValuationLayer])
    )


def _unlinked_layers_of_product(
    organization_id: UUID,
    product_template_id: UUID,
) -> Select[tuple[StockValuationLayer]]:
    """The open receipt layers of a product that name no record and no line.

    Older receipts carry neither link; only product and price attribute them.
    """
    return (
        select(StockValuationLayer)
        .where(
            StockValuationLayer.organization_id == organization_id,
            StockValuationLayer.product_template_id == product_template_id,
            StockValuationLayer.remaining_qty > 0,
            StockValuationLayer.direction == 'IN',
            StockValuationLayer.item_id.is_(None),
            StockValuationLayer.document_line_id.is_(None),
        )
        .order_by(StockValuationLayer.id)
        .with_for_update(of=[StockValuationLayer])
    )


def _carve_layer(
    layer: StockValuationLayer, remaining: Decimal, item_id: UUID
) -> StockValuationLayer:
    """Take *remaining* units off an open layer, as a layer of record *item_id*.

    Quantity and value go in proportion. The rest is copied: the shared
    ``created_at`` keeps both at one place in the FIFO queue and is what
    :func:`_layers_of_one_receipt` knows them by.
    """
    quantity = quantise(layer.quantity * remaining / layer.remaining_qty, 3)
    value = quantise(layer.total_value * remaining / layer.remaining_qty)
    layer.quantity -= quantity
    layer.remaining_qty -= remaining
    layer.total_value -= value
    return StockValuationLayer(
        organization_id=layer.organization_id,
        product_template_id=layer.product_template_id,
        document_line_id=layer.document_line_id,
        item_id=item_id,
        quantity=quantity,
        remaining_qty=remaining,
        unit_cost=layer.unit_cost,
        total_value=value,
        document_date=layer.document_date,
        currency=layer.currency,
        direction=layer.direction,
        cost_basis=layer.cost_basis,
        reason=layer.reason,
        created_at=layer.created_at,
        internal=layer.internal,
        revalued_at=layer.revalued_at,
        unit_cost_before=layer.unit_cost_before,
        cost_basis_before=layer.cost_basis_before,
    )


def _layers_of_one_receipt(
    layer: StockValuationLayer,
) -> Select[tuple[StockValuationLayer]]:
    """The layer and every layer carved from the same receipt, locked.

    Drained ones too: the received quantity is the sum over them all.
    """
    return (
        select(StockValuationLayer)
        .where(
            StockValuationLayer.organization_id == layer.organization_id,
            StockValuationLayer.product_template_id == layer.product_template_id,
            StockValuationLayer.direction == 'IN',
            StockValuationLayer.created_at == layer.created_at,
            StockValuationLayer.document_line_id.is_not_distinct_from(
                layer.document_line_id
            ),
        )
        .order_by(StockValuationLayer.id)
        .with_for_update(of=[StockValuationLayer])
    )


async def _layers_of_record(
    db: AsyncSession,
    organization_id: UUID,
    product_template_id: UUID,
    item_id: UUID,
    *,
    price: Decimal | None,
    currency: str | None,
    held: Decimal,
    remainder_item_id: UUID | None = None,
) -> tuple[list[StockValuationLayer], bool]:
    """The open receipt layers of one record, including older unlinked ones.

    Layers with no item id and no document line all go to a product's only live
    record. Among several, the record claims those opened at its *price* and
    currency, up to the part of *held* its own layers do not cover; a sibling
    bought at that price keeps the rest. Claiming writes the record id onto the
    layer. Also answers whether any was claimed.

    *remainder_item_id*, the record being split off this one, holds no stock
    yet, so it is no sibling.
    """
    linked = list(
        (
            await db.scalars(
                _open_layers_of_record(organization_id, product_template_id, item_id)
            )
        ).all()
    )
    unlinked = sorted(
        (
            await db.scalars(
                _unlinked_layers_of_product(organization_id, product_template_id)
            )
        ).all(),
        key=lambda layer: (
            layer.document_date or layer.created_at.date(),
            layer.created_at,
            layer.id,
        ),
    )
    if not unlinked:
        return linked, False
    own = [item_id] if remainder_item_id is None else [item_id, remainder_item_id]
    sibling = await db.scalar(
        select(Item.id)
        .where(
            Item.organization_id == organization_id,
            Item.template_id == product_template_id,
            Item.is_deleted.is_(False),
            Item.id.not_in(own),
        )
        .limit(1)
    )
    claimed: list[StockValuationLayer] = []
    if sibling is None:
        claimed = unlinked
    elif price is not None:
        rate = quantise(price, COST_PLACES)
        house = await _organization_currency(db, organization_id)
        uncovered = held - sum((layer.remaining_qty for layer in linked), Decimal('0'))
        for layer in unlinked:
            if uncovered <= 0:
                break
            if layer.unit_cost != rate or (layer.currency or house) != (
                currency or house
            ):
                continue
            if layer.remaining_qty > uncovered:
                layer = _carve_layer(layer, uncovered, item_id)
                db.add(layer)
            uncovered -= layer.remaining_qty
            claimed.append(layer)
    for layer in claimed:
        layer.item_id = item_id
    return [*linked, *claimed], bool(claimed)


async def _add_value_to_part(
    db: AsyncSession,
    organization_id: UUID,
    layer: StockValuationLayer,
    share: Decimal,
) -> Decimal:
    """Put *share* on what is left of one layer; answers what was placed.

    A negative *share* takes off no more than the units carry. The caller
    flushes.
    """
    placed = max(share, -quantise(layer.unit_cost * layer.remaining_qty))
    if placed == 0:
        return placed
    new_unit_cost = max(
        Decimal('0'),
        quantise(layer.unit_cost + placed / layer.remaining_qty, COST_PLACES),
    )
    new_total_value = max(Decimal('0'), layer.total_value + placed)
    if abs(new_unit_cost) > UNIT_COST_MAX or abs(new_total_value) > TOTAL_VALUE_MAX:
        template = await _template_for_organization(
            db, organization_id, layer.product_template_id
        )
        _refuse_a_cost_past_its_column(
            product=(
                template.name
                if template is not None
                else str(layer.product_template_id)
            ),
            unit_cost=new_unit_cost,
            total_value=new_total_value,
        )
    layer.revalued_at = datetime.now(UTC)
    layer.unit_cost_before = layer.unit_cost
    layer.cost_basis_before = layer.cost_basis
    layer.unit_cost = new_unit_cost
    layer.total_value = new_total_value
    if layer.cost_basis == CostBasis.UNKNOWN:
        layer.cost_basis = CostBasis.STATED
    return placed


def _drain_order(
    queue: list[StockValuationLayer],
    reverses_line_id: UUID | None,
    reverses_layer_id: UUID | None,
) -> list[StockValuationLayer]:
    """A product's prefetched layers still open, in the order a delivery drains them.

    The order of the :func:`_open_layers` statement: the named layer, then the
    reversed line's, then FIFO. A layer with no line sorts last, as ``NULL``
    does there.
    """
    left = [layer for layer in queue if layer.remaining_qty > 0]
    if reverses_line_id is None and reverses_layer_id is None:
        return left

    def line_rank(layer: StockValuationLayer) -> int:
        if reverses_line_id is None:
            return 0
        if layer.document_line_id is None:
            return 2
        return 0 if layer.document_line_id == reverses_line_id else 1

    def rank(layer: StockValuationLayer) -> tuple[int, int]:
        named = (
            0 if reverses_layer_id is not None and layer.id == reverses_layer_id else 1
        )
        return (named, line_rank(layer))

    return sorted(left, key=rank)


class ValuationService:
    """Service for AVCO inventory valuation."""

    @staticmethod
    async def record_receipt_by_id_async(
        db: AsyncSession,
        organization_id: UUID,
        product_template_id: UUID,
        quantity: Decimal,
        unit_cost: Decimal | None,
        document_line_id: UUID | None = None,
        currency: str | None = None,
        document_date: date | None = None,
        reverses_line_id: UUID | None = None,
        extra_unit_cost: Decimal = Decimal('0'),
        unpriced_stays_unknown: bool = False,
        internal: bool = False,
        item_id: UUID | None = None,
    ) -> StockValuationLayer | None:
        """Async: record receipt by template_id (Public API helper).

        Returns ``None`` for a template that is neither global nor the
        organization's own. *item_id* names the record whose stock this is, so a
        later correction of its purchase price reaches this layer and no
        sibling's.
        """
        template = await _template_for_organization(
            db, organization_id, product_template_id
        )
        if template is None:
            return None
        return await ValuationService._record_receipt_async(
            db,
            template,
            quantity,
            unit_cost,
            organization_id,
            document_line_id,
            currency,
            document_date,
            reverses_line_id=reverses_line_id,
            extra_unit_cost=extra_unit_cost,
            unpriced_stays_unknown=unpriced_stays_unknown,
            internal=internal,
            item_id=item_id,
        )

    @staticmethod
    async def _reversed_outflow(
        db: AsyncSession,
        template: ProductTemplate,
        organization_id: UUID,
        reverses_line_id: UUID,
    ) -> StockValuationLayer | None:
        """The outflow layer *reverses_line_id* posted, if it posted one.

        ``None`` for a receipt line, whose stated price stands. The whole layer,
        as the returning receipt also takes its record and reason.
        """
        return cast(
            StockValuationLayer | None,
            await db.scalar(
                select(StockValuationLayer)
                .where(
                    StockValuationLayer.product_template_id == template.id,
                    StockValuationLayer.organization_id == organization_id,
                    StockValuationLayer.document_line_id == reverses_line_id,
                    StockValuationLayer.direction == 'OUT',
                )
                .order_by(StockValuationLayer.created_at.asc())
                .limit(1)
            ),
        )

    @staticmethod
    async def _record_receipt_async(
        db: AsyncSession,
        template: ProductTemplate,
        quantity: Decimal,
        unit_cost: Decimal | None,
        organization_id: UUID,
        document_line_id: UUID | None = None,
        currency: str | None = None,
        document_date: date | None = None,
        reverses_line_id: UUID | None = None,
        extra_unit_cost: Decimal = Decimal('0'),
        unpriced_stays_unknown: bool = False,
        internal: bool = False,
        item_id: UUID | None = None,
    ) -> StockValuationLayer | None:
        """Post a receipt layer. ``unit_cost=None`` means nobody named a price.

        A priceless inflow is valued at the organization's current rate: zero
        would dilute the average, and no layer would leave the shelf and the
        layers unequal. With no rate the layer is still posted, ``unknown``.

        *unpriced_stays_unknown* posts it ``unknown`` whatever the rate, for a
        caller that will add the cost by revaluing this layer and would
        otherwise count it twice.

        *extra_unit_cost* is the line's per-unit share of freight, duty and
        insurance. It is added to whatever cost the line has and leaves the cost
        basis alone. A return takes none.

        *reverses_line_id* names the outflow line whose goods are coming back (a
        customer return, a dispatch corrected down). They come back at what they
        left the books at, not at the return line's price, which is what the
        customer paid. The layer takes the outflow's record and reason, so
        reports net it against them. A line that posted no outflow is not a
        reversal, and its price stands.

        *internal* marks goods from the organization's own books (production
        output, ingredients put back) and receipts correcting a record (a
        quantity raised by hand or by a count), so that nothing is counted as
        bought. A reversal is always internal.
        """
        if quantity <= 0:
            return None

        reversed_outflow = (
            await ValuationService._reversed_outflow(
                db, template, organization_id, reverses_line_id
            )
            if reverses_line_id is not None
            else None
        )
        if reversed_outflow is not None:
            if reversed_outflow.carries_a_cost and reversed_outflow.quantity > 0:
                # The exact per-unit figure, off what the layers gave up; that
                # row's ``unit_cost`` is rounded.
                unit_cost = reversed_outflow.total_value / reversed_outflow.quantity
                currency = reversed_outflow.currency
            else:
                # The goods are coming back, and a cost nobody knows is still
                # not the sales price.
                unit_cost = None
                currency = None

        if reversed_outflow is not None and unit_cost is not None:
            # Valued at what the outflow it undoes took off the books.
            cost_basis = CostBasis.FIFO
        elif unit_cost is not None:
            cost_basis = CostBasis.STATED
        else:
            # The fallback rate is in the organization's own money, whatever
            # currency the document was written in.
            currency = None
            unit_cost = (
                None
                if unpriced_stays_unknown
                else await ValuationService._avco_rate_async(
                    db, template, organization_id
                )
            )
            if unit_cost is None:
                unit_cost = Decimal('0')
                cost_basis = CostBasis.UNKNOWN
            else:
                cost_basis = CostBasis.AVERAGE

        if extra_unit_cost and reversed_outflow is None:
            unit_cost += extra_unit_cost

        # Resolved here, so no reader has to guess what a NULL meant.
        currency = currency or await _organization_currency(db, organization_id)

        # Rounded here, not by the columns, and the total first, off the exact
        # cost: rounding 33.333... and then multiplying by 3 loses a cent of a
        # 100.00 bill, and the layers must add up to what was paid.
        total_value = quantise(quantity * unit_cost)
        unit_cost = quantise(unit_cost, COST_PLACES)
        _refuse_a_cost_past_its_column(
            product=template.name, unit_cost=unit_cost, total_value=total_value
        )
        svl = StockValuationLayer(
            organization_id=organization_id,
            product_template_id=template.id,
            document_line_id=document_line_id,
            quantity=quantity,
            remaining_qty=quantity,
            unit_cost=unit_cost,
            total_value=total_value,
            direction='IN',
            reason=(reversed_outflow.reason if reversed_outflow is not None else None),
            item_id=(
                reversed_outflow.item_id
                if reversed_outflow is not None and reversed_outflow.item_id is not None
                else item_id
            ),
            currency=currency,
            cost_basis=cost_basis,
            document_date=document_date or posting_document_date(db),
            internal=internal or reversed_outflow is not None,
        )
        batch = current_batch(db)
        if batch is not None:
            # A layer the prefetched queue lacks: the next delivery reads again.
            batch.open_layers.pop((organization_id, template.id), None)
            # Written with the posting's other rows: a reader of the layers
            # asks for the batch to be written first.
            svl.id = uuid.uuid4()
            batch.add(svl)
            return svl
        db.add(svl)
        await db.flush()

        return svl

    @staticmethod
    async def add_value_to_layer_async(
        db: AsyncSession,
        organization_id: UUID,
        layer_id: UUID,
        amount: Decimal,
    ) -> tuple[Decimal, UUID | None]:
        """Change the cost of what is left of a receipt layer by its share of *amount*.

        *amount*, negative for a cost found lower, is for the whole receipt,
        layers split off it included. Units already drained keep their cost;
        those left carry their share on the per-unit cost, never giving up more
        than they carry. Answers the value placed and the layer's product, or
        ``(0, None)`` when nothing was: the layer is empty, already revalued or
        not in this organization.

        A receipt's cost is closed once: the layer keeps what it read before and
        when it changed, for reports about an earlier instant. An ``unknown``
        layer that takes a cost is ``stated`` from then on.
        """
        layer = await db.scalar(
            select(StockValuationLayer)
            .where(
                StockValuationLayer.id == layer_id,
                StockValuationLayer.organization_id == organization_id,
                StockValuationLayer.direction == 'IN',
            )
            .with_for_update()
        )
        if layer is None:
            return Decimal('0'), None
        receipt = (await db.scalars(_layers_of_one_receipt(layer))).all()
        received = sum((part.quantity for part in receipt), Decimal('0'))
        if received <= 0:
            return Decimal('0'), None
        placed = Decimal('0')
        reached = Decimal('0')
        stated = Decimal('0')
        for part in receipt:
            if part.remaining_qty <= 0 or part.revalued_at is not None:
                continue
            # Rounded on the running total, so the parts add up to the cent.
            reached += part.remaining_qty
            share = quantise(amount * reached / received) - stated
            stated += share
            placed += await _add_value_to_part(db, organization_id, part, share)
        if placed == 0:
            return Decimal('0'), None
        await db.flush()
        return placed, layer.product_template_id

    @staticmethod
    async def restate_open_layers_for_price_change_async(
        db: AsyncSession,
        organization_id: UUID,
        product_template_id: UUID,
        item_id: UUID,
        old_price: Decimal | None,
        new_price: Decimal,
        *,
        held: Decimal,
        currency: str | None = None,
    ) -> Decimal:
        """Move the open receipt layers of one record by a purchase-price change.

        The layers move by the difference between the prices, so value and the
        estimates read from layers follow while freight or other added cost
        stays; with no *old_price* they take *new_price*. Only this record's
        layers move, and it may claim older unlinked ones up to *held*
        (``_layers_of_record``). Units already gone keep their cost, and layers
        in another currency are left alone. The change is dated now, as in
        ``add_value_to_layer_async``: the layer remembers the first cost it
        replaced, for reports about an earlier instant.

        Answers the value placed on the open layers, negative when the price was
        lowered.
        """
        template = await _template_for_organization(
            db, organization_id, product_template_id
        )
        if template is None:
            return Decimal('0')
        new_rate = quantise(new_price, COST_PLACES)
        price_delta = (
            quantise(new_price - old_price, COST_PLACES)
            if old_price is not None
            else None
        )
        house = await _organization_currency(db, organization_id)
        target_currency = currency or house
        layers, claimed = await _layers_of_record(
            db,
            organization_id,
            product_template_id,
            item_id,
            price=old_price,
            currency=target_currency,
            held=held,
        )
        now = datetime.now(UTC)
        placed_total = Decimal('0')
        changed = claimed
        for layer in layers:
            if (layer.currency or house) != target_currency:
                continue
            old_unit_cost = layer.unit_cost
            old_basis = layer.cost_basis
            new_unit_cost = (
                new_rate
                if price_delta is None
                else max(
                    Decimal('0'),
                    quantise(old_unit_cost + price_delta, COST_PLACES),
                )
            )
            if new_unit_cost == old_unit_cost and old_basis != CostBasis.UNKNOWN:
                continue
            placed = quantise((new_unit_cost - old_unit_cost) * layer.remaining_qty)
            new_total_value = max(Decimal('0'), layer.total_value + placed)
            _refuse_a_cost_past_its_column(
                product=template.name,
                unit_cost=new_unit_cost,
                total_value=new_total_value,
            )
            if layer.revalued_at is None:
                layer.revalued_at = now
                layer.unit_cost_before = old_unit_cost
                layer.cost_basis_before = old_basis
            layer.unit_cost = new_unit_cost
            layer.total_value = new_total_value
            layer.cost_basis = CostBasis.STATED
            placed_total += placed
            changed = True
        if changed:
            batch = current_batch(db)
            if batch is not None:
                batch.open_layers.pop((organization_id, product_template_id), None)
            await db.flush()
        return placed_total

    @staticmethod
    async def split_open_layers_for_record_async(
        db: AsyncSession,
        organization_id: UUID,
        product_template_id: UUID,
        item_id: UUID,
        remainder_item_id: UUID,
        kept_quantity: Decimal,
        whole_quantity: Decimal,
    ) -> bool:
        """Divide one record's open receipt layers between it and its remainder.

        For a split record (a partial transfer, one package opened out of
        several), so that correcting either price restates only its own stock.
        Quantity, remaining quantity and value are divided in proportion. A
        layer that gives back an outflow stays whole with its record, which the
        waste and consumption reports net it against. Answers whether any layer
        was split.
        """
        if not 0 < kept_quantity < whole_quantity:
            return False
        record = (
            await db.execute(
                select(Item.purchase_price, Item.currency).where(
                    Item.id == item_id,
                    Item.organization_id == organization_id,
                    Item.template_id == product_template_id,
                )
            )
        ).one_or_none()
        if record is None:
            return False
        layers, changed = await _layers_of_record(
            db,
            organization_id,
            product_template_id,
            item_id,
            price=record.purchase_price,
            currency=record.currency,
            held=whole_quantity,
            remainder_item_id=remainder_item_id,
        )
        remainder_quantity = whole_quantity - kept_quantity
        split_any = False
        for layer in layers:
            share = quantise(
                layer.remaining_qty * remainder_quantity / whole_quantity, 3
            )
            if share <= 0 or layer.reason is not None:
                continue
            if share >= layer.remaining_qty:
                layer.item_id = remainder_item_id
            else:
                layer.item_id = item_id
                db.add(_carve_layer(layer, share, remainder_item_id))
            split_any = True
        if changed or split_any:
            batch = current_batch(db)
            if batch is not None:
                batch.open_layers.pop((organization_id, product_template_id), None)
            await db.flush()
        return split_any

    @staticmethod
    async def _avco_rate_async(
        db: AsyncSession, template: ProductTemplate, organization_id: UUID
    ) -> Decimal | None:
        """This organization's average cost for *template*, or None.

        Stock leaves FIFO; this is the average of the layers still on hand, an
        indicative figure, not the running average the ``avco`` name suggests.

        Computed per read, not cached on
        ``ProductTemplate.current_valuation_rate``: organizations share a global
        template's row.

        ``None`` when the layers disagree on a currency or agree on a foreign
        one: readers take the bare number for the organization's money. Layers
        with no cost are left out, or their 0.00 would be averaged and written
        down as ``average``.
        """
        result = await db.scalars(
            select(StockValuationLayer).where(
                StockValuationLayer.product_template_id == template.id,
                StockValuationLayer.organization_id == organization_id,
                StockValuationLayer.remaining_qty > 0,
                StockValuationLayer.direction == 'IN',
                StockValuationLayer.carries_a_cost,
            )
        )
        layers = result.all()
        if not layers:
            return None

        house = await _organization_currency(db, organization_id)
        currencies = {layer.currency for layer in layers}
        if len(currencies) > 1 and None in currencies:
            # NULL means the organization's own currency; resolved only where it
            # decides whether the layers disagree.
            currencies = {house if c is None else c for c in currencies}
        if len(currencies) > 1:
            return None

        # A unanimous foreign currency is refused too: the rate leaves here bare
        # and is read as the organization's money.
        (currency,) = currencies
        if currency is not None and currency != house:
            return None

        total_value = sum(
            (layer.remaining_qty * layer.unit_cost for layer in layers), Decimal('0')
        )
        total_qty = sum((layer.remaining_qty for layer in layers), Decimal('0'))
        if total_qty <= 0:
            return None
        return quantise(total_value / total_qty, COST_PLACES)

    @staticmethod
    async def lock_open_layers_async(
        db: AsyncSession,
        organization_id: UUID,
        product_template_ids: Iterable[UUID],
    ) -> None:
        """Lock and read the layers of these products once, for a posting's deliveries.

        The posting's deliveries then drain these objects. A later receipt of a
        product drops its queue and a rollback drops them all, so no delivery
        drains a stale one. Outside a posting nothing is read.
        """
        batch = current_batch(db)
        if batch is None:
            return
        wanted = {
            t
            for t in product_template_ids
            if (organization_id, t) not in batch.open_layers
        }
        if not wanted:
            return
        queues: dict[UUID, list[StockValuationLayer]] = {t: [] for t in wanted}
        for layer in (await db.scalars(_open_layers(organization_id, wanted))).all():
            queues[layer.product_template_id].append(layer)
        for template_id, queue in queues.items():
            batch.open_layers[(organization_id, template_id)] = queue

    @staticmethod
    async def post_delivery_by_id_async(
        db: AsyncSession,
        organization_id: UUID,
        product_template_id: UUID,
        quantity: Decimal,
        document_line_id: UUID | None = None,
        reason: str | None = None,
        item_id: UUID | None = None,
        reverses_line_id: UUID | None = None,
        reverses_layer_id: UUID | None = None,
    ) -> DeliveryPosting:
        """Async: record delivery by template_id (Public API helper).

        A foreign template returns no consumed layers and touches no stock.
        *reason* (a use, a disposal) goes onto the outgoing layer, for the
        consumption and waste reports; a dispatch against a document passes
        none.
        """
        template = await _template_for_organization(
            db, organization_id, product_template_id
        )
        if template is None:
            return DeliveryPosting([], None)
        return await ValuationService._post_delivery_async(
            db,
            template,
            quantity,
            organization_id,
            document_line_id,
            reason=reason,
            item_id=item_id,
            reverses_line_id=reverses_line_id,
            reverses_layer_id=reverses_layer_id,
        )

    @staticmethod
    async def get_current_valuation_rate_async(
        db: AsyncSession,
        organization_id: UUID,
        product_template_id: UUID,
    ) -> Decimal | None:
        """Return *organization_id*'s AVCO rate for a template, or None.

        ``None`` when the template is not visible or nothing backs a rate: no
        priced layers, or money other than the organization's (see
        :meth:`_avco_rate_async`).
        """
        template = await db.scalar(
            select(ProductTemplate).where(
                ProductTemplate.id == product_template_id,
                (ProductTemplate.organization_id == organization_id)
                | (ProductTemplate.organization_id.is_(None)),
            )
        )
        if template is None:
            return None
        return await ValuationService._avco_rate_async(db, template, organization_id)

    @staticmethod
    async def get_valuation_rates_batch_async(
        db: AsyncSession,
        organization_id: UUID,
        product_template_ids: list[UUID],
    ) -> dict[UUID, Decimal | None]:
        """Return ``{template_id: this organization's AVCO rate}``.

        :meth:`get_current_valuation_rate_async` for many templates in one
        query, with the rules of :meth:`_avco_rate_async`: priced layers only,
        ``NULL`` currency read as the organization's, no rate for mixed or
        foreign money. A template without a rate maps to ``None``.
        """
        if not product_template_ids:
            return {}

        house = await _organization_currency(db, organization_id)
        currency = func.coalesce(StockValuationLayer.currency, house)
        rows = (
            await db.execute(
                select(
                    StockValuationLayer.product_template_id,
                    func.sum(
                        StockValuationLayer.remaining_qty
                        * StockValuationLayer.unit_cost
                    ).label('total_value'),
                    func.sum(StockValuationLayer.remaining_qty).label('total_qty'),
                    func.count(distinct(currency)).label('currencies'),
                    # The one currency behind the rate when ``currencies`` is 1;
                    # NULL where neither layers nor organization name one.
                    func.min(currency).label('currency'),
                )
                .where(
                    StockValuationLayer.product_template_id.in_(
                        set(product_template_ids)
                    ),
                    StockValuationLayer.organization_id == organization_id,
                    StockValuationLayer.remaining_qty > 0,
                    StockValuationLayer.direction == 'IN',
                    StockValuationLayer.carries_a_cost,
                )
                .group_by(StockValuationLayer.product_template_id)
            )
        ).all()

        rates: dict[UUID, Decimal | None] = dict.fromkeys(
            set(product_template_ids), None
        )
        for row in rows:
            if row.currencies > 1 or not row.total_qty or row.total_qty <= 0:
                continue
            # A unanimous foreign currency is refused too.
            if row.currency is not None and row.currency != house:
                continue
            rates[row.product_template_id] = quantise(
                Decimal(str(row.total_value)) / Decimal(str(row.total_qty)),
                COST_PLACES,
            )
        return rates

    @staticmethod
    async def get_last_purchase_rates_batch_async(
        db: AsyncSession,
        organization_id: UUID,
        product_template_ids: list[UUID],
    ) -> dict[UUID, Decimal]:
        """Return ``{template_id: what the latest priced purchase cost}``.

        Whether or not any of those goods remain. ``internal`` and priceless
        arrivals are not purchases, and only the organization's own money
        counts. A product with no such receipt is absent.
        """
        if not product_template_ids:
            return {}
        house = await _organization_currency(db, organization_id)
        rows = await db.execute(
            select(
                StockValuationLayer.product_template_id,
                StockValuationLayer.unit_cost,
            )
            .where(
                StockValuationLayer.product_template_id.in_(set(product_template_ids)),
                StockValuationLayer.organization_id == organization_id,
                StockValuationLayer.direction == 'IN',
                StockValuationLayer.cost_basis == CostBasis.STATED,
                StockValuationLayer.internal.is_(False),
                func.coalesce(StockValuationLayer.currency, house).is_not_distinct_from(
                    house
                ),
            )
            .distinct(StockValuationLayer.product_template_id)
            .order_by(
                StockValuationLayer.product_template_id,
                layer_dated_at().desc(),
                StockValuationLayer.created_at.desc(),
                StockValuationLayer.id,
            )
        )
        rates: dict[UUID, Decimal] = {}
        for template_id, unit_cost in rows.all():
            rates[template_id] = unit_cost
        return rates

    @staticmethod
    async def get_document_line_costs_async(
        db: AsyncSession,
        organization_id: UUID,
        document_line_ids: list[UUID],
    ) -> dict[UUID, DocumentLineCostDTO]:
        """What each dispatched line had cost, read from the outgoing layers it wrote.

        A line with no layer is absent: nothing says what its goods cost. Where
        any layer of a line carries no cost, or two are in different money,
        the line's cost is unknown and its value ``None``.
        """
        if not document_line_ids:
            return {}
        rows = await db.execute(
            select(
                StockValuationLayer.document_line_id,
                StockValuationLayer.total_value,
                StockValuationLayer.currency,
                StockValuationLayer.cost_basis,
            ).where(
                StockValuationLayer.organization_id == organization_id,
                StockValuationLayer.direction == 'OUT',
                in_ids(StockValuationLayer.document_line_id, document_line_ids),
            )
        )
        costs: dict[UUID, DocumentLineCostDTO] = {}
        for line_id, value, currency, basis in rows.all():
            known = basis != CostBasis.UNKNOWN
            seen = costs.get(line_id)
            if seen is not None:
                known = known and seen.value is not None and seen.currency == currency
                value += seen.value or Decimal('0')
            costs[line_id] = DocumentLineCostDTO(
                value=value if known else None,
                currency=currency,
                cost_basis=basis if known else CostBasis.UNKNOWN,
            )
        return costs

    @staticmethod
    async def _post_delivery_async(
        db: AsyncSession,
        template: ProductTemplate,
        quantity: Decimal,
        organization_id: UUID,
        document_line_id: UUID | None = None,
        reason: str | None = None,
        item_id: UUID | None = None,
        reverses_line_id: UUID | None = None,
        reverses_layer_id: UUID | None = None,
    ) -> DeliveryPosting:
        """Take *quantity* off the receipt layers and post what it was worth.

        The outgoing layer is posted at what the consumed layers cost, so cost
        in and cost out follow one formula (FIFO) and the books reconcile with
        purchases. It is never recomputed: a report about March reads the same
        in December.

        *reverses_line_id* names the receipt line whose goods go back (a
        corrected delivery, a return to the supplier): its layer is drained
        first, or strict FIFO would take a cheaper delivery off the books.

        *reverses_layer_id* does the same for a layer no document line names: a
        production run's output, undone at what the run put in.
        """
        if quantity <= 0:
            return DeliveryPosting([], None)

        remaining_to_deliver = quantity
        consumed_layers = []
        taken_from_each: list[Decimal] = []
        # Full precision: rounding the parts before summing makes a total miss
        # its lines.
        consumed_value = Decimal('0')
        # Layers drain by age, so they may be in different currencies.
        consumed_currencies: set[str | None] = set()
        # The 0.00 of a layer nobody priced is not what the goods cost.
        consumed_only_costs = True

        batch = current_batch(db)
        queue = (
            batch.open_layers.get((organization_id, template.id))
            if batch is not None
            else None
        )
        if queue is not None:
            # Read and locked by ``lock_open_layers_async``: earlier lines have
            # drained these objects, and they are in FIFO order.
            layers = _drain_order(queue, reverses_line_id, reverses_layer_id)
        else:
            layers = list(
                (
                    await db.scalars(
                        _open_layers(
                            organization_id,
                            [template.id],
                            reverses_line_id,
                            reverses_layer_id,
                        )
                    )
                ).all()
            )

        for layer in layers:
            if remaining_to_deliver <= 0:
                break

            taken = min(layer.remaining_qty, remaining_to_deliver)
            consumed_value += taken * layer.unit_cost
            consumed_currencies.add(layer.currency)
            consumed_only_costs = consumed_only_costs and layer.carries_a_cost
            layer.remaining_qty = layer.remaining_qty - taken
            remaining_to_deliver = remaining_to_deliver - taken
            consumed_layers.append(layer)
            taken_from_each.append(taken)

        if batch is None:
            # Inside a posting the changed layers are written by its next read
            # or its end, as one set of updates.
            await db.flush()

        if remaining_to_deliver > 0:
            # Not refused: the goods have already left, and stock older than the
            # cost history is a blameless case. Logged, and the outgoing layer
            # below says unknown.
            logger.warning(
                'Outflow of %s for template %s in organization %s is not '
                'covered by the cost history: %s without a layer behind it',
                quantity,
                template.id,
                organization_id,
                remaining_to_deliver,
            )

        # ``remaining_qty`` is zero: an outgoing layer is not stock, and rate
        # queries read ``direction == 'IN'`` only. It is posted even when the
        # layers held nothing, or the move would leave no trace in the books.
        #
        # The value is what the layers gave up. Where that is not the whole cost
        # (the move not covered, a layer with no cost) the basis is ``unknown``.
        # Layers not all in the organization's currency have no sum to write, so
        # the value is zero.
        house = await _organization_currency(db, organization_id)
        priced_in_house = {house if c is None else c for c in consumed_currencies} <= {
            house
        }
        if not priced_in_house:
            consumed_value = Decimal('0')
        covered = remaining_to_deliver <= 0 and consumed_only_costs and priced_in_house
        outgoing_unit_cost = quantise(consumed_value / quantity, COST_PLACES)
        outgoing_total_value = quantise(consumed_value)
        _refuse_a_cost_past_its_column(
            product=template.name,
            unit_cost=outgoing_unit_cost,
            total_value=outgoing_total_value,
        )
        outgoing = StockValuationLayer(
            organization_id=organization_id,
            product_template_id=template.id,
            document_line_id=document_line_id,
            quantity=quantity,
            remaining_qty=Decimal('0'),
            unit_cost=outgoing_unit_cost,
            total_value=outgoing_total_value,
            direction='OUT',
            reason=reason,
            item_id=item_id,
            # A sum is kept only when every layer behind it is in this currency;
            # otherwise the amount is zero and the basis unknown.
            currency=house,
            cost_basis=CostBasis.FIFO if covered else CostBasis.UNKNOWN,
            document_date=posting_document_date(db),
            drawn_from_line_id=reverses_line_id,
            drawn_from_layer_id=reverses_layer_id,
        )
        batch = current_batch(db)
        if batch is not None:
            # Added unread, so no statement writes it early: nothing in a
            # posting reads an outgoing layer. One that came to would have to
            # add it without ``unread``.
            outgoing.id = uuid.uuid4()
            batch.add(outgoing, unread=True)
        else:
            db.add(outgoing)
            await db.flush()

        return DeliveryPosting(
            consumed_layers, consumed_value if covered else None, taken_from_each
        )
