"""Module-safe access to ValuationService operations."""

from __future__ import annotations

from collections.abc import Iterable
from datetime import date
from decimal import Decimal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import (
    AuditAction,
    AuditTargetType,
    DocumentLineCostDTO,
    UserContextDTO,
)
from app.core.cost_estimates import UnitCostEstimate
from app.core.public_api._access import reads, writes
from app.services.valuation_service import ValuationService


class CoreValuationAPI:
    """Public Core API for inventory valuation operations."""

    @reads
    async def estimate_unit_cost_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        product_template_ids: list[UUID],
    ) -> dict[UUID, UnitCostEstimate]:
        """Estimate stock-unit costs: priced layers, supplier offers, the last
        purchase, a typed price, unknown.

        All prices are in the organization's money and stock units. A stated
        zero is a price, not a missing rate. This is for forecasts only:
        accounting must keep using the costs of the layers actually consumed.
        """
        from app.core.cost_estimates import supplier_rates_async, typed_rates_async
        from app.core.public_api import core_api

        ids = list(dict.fromkeys(product_template_ids))
        if not ids:
            return {}
        org = await core_api.organizations.get_async(db, organization_id)
        currency = org.currency if org else None
        rates = await self.get_rates_batch_async(db, organization_id, ids)
        missing = [tid for tid in ids if rates.get(tid) is None]
        supplier = await supplier_rates_async(db, organization_id, missing, currency)
        unquoted = [tid for tid in missing if tid not in supplier]
        bought = await ValuationService.get_last_purchase_rates_batch_async(
            db, organization_id, unquoted
        )
        typed = await typed_rates_async(
            db, organization_id, [tid for tid in unquoted if tid not in bought]
        )
        estimates = {}
        for tid in ids:
            rate = rates.get(tid)
            if rate is not None:
                estimates[tid] = UnitCostEstimate(rate, currency, 'layers')
            elif tid in supplier:
                estimates[tid] = UnitCostEstimate(supplier[tid], currency, 'supplier')
            elif tid in bought:
                estimates[tid] = UnitCostEstimate(
                    bought[tid], currency, 'last_purchase'
                )
            elif tid in typed:
                estimates[tid] = UnitCostEstimate(typed[tid], currency, 'typed')
            else:
                estimates[tid] = UnitCostEstimate()
        return estimates

    @reads
    async def get_document_line_costs_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        document_line_ids: list[UUID],
    ) -> dict[UUID, DocumentLineCostDTO]:
        """``{document_line_id: cost}`` of what dispatched document lines took off the books.

        The figure is the one the dispatch posted from the layers it consumed,
        with the currency it is in and its cost basis. A line that posted no
        cost layer is absent, and a cost nobody knows is ``value=None``
        (``cost_basis`` ``unknown``): neither is a cost of zero.
        """
        return await ValuationService.get_document_line_costs_async(
            db, organization_id, document_line_ids
        )

    @writes
    async def record_receipt_async(
        self,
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
    ) -> UUID | None:
        """Record a receipt into the cost history; answers the layer it opened.

        Pass ``item_id`` for the record whose stock this receipt holds, so a
        later correction of that record's purchase price reaches this layer
        and no sibling record's of the same product. Receipt lines posted by
        a warehouse document name the record through their line instead.

        Pass ``currency`` when the price came in one — a supplier's, say.
        Left out, the layer is written in the organization's own, which is
        what every reader assumed before there was anywhere to say otherwise.

        Pass ``document_date`` — the document's business date, the scheduled
        date of the delivery — so FIFO consumes in business-date order; a
        booking typed late must not push the goods it describes to the back
        of the queue. Left out, the layer falls back to its write time.

        ``unit_cost=None`` means the price was not stated; see
        ``record_unpriced_receipt_async`` for what happens then. Both spellings
        reach the same policy — a line with no price is not a different kind
        of event from a surplus with no price.

        Pass ``reverses_line_id`` — the outflow line whose goods are coming
        back — where the receipt is a return from a customer or a dispatch
        corrected downwards. The goods then come back at what that outflow
        cost, and ``unit_cost`` is ignored: the price on a return line is
        what the customer paid, not what the goods are worth on the shelf.
        The mirror of the same argument on ``record_delivery_async``.

        Pass ``extra_unit_cost`` for the line's per-unit share of freight, duty
        and insurance. It is added to the cost the line has - the stated price,
        or the organization's rate where nobody stated one - and never turns
        an unpriced line into a stated one.

        Pass ``unpriced_stays_unknown`` where ``unit_cost=None`` should not
        borrow the organization's rate for the product: the layer is posted
        ``unknown`` and waits for the caller to state its cost
        (``add_value_to_layer_async``) — the portion of a production run that
        is filled before the run's cost is known.

        Pass ``internal`` where the goods come out of the organization's own
        books rather than from a supplier -- a production run's output,
        ingredients put back: the layer holds stock and value like any other,
        but what was spent is not counted a second time. A return
        (``reverses_line_id``) is always one.
        """
        layer = await ValuationService.record_receipt_by_id_async(
            db,
            organization_id,
            product_template_id,
            quantity,
            unit_cost,
            document_line_id=document_line_id,
            currency=currency,
            document_date=document_date,
            reverses_line_id=reverses_line_id,
            extra_unit_cost=extra_unit_cost,
            unpriced_stays_unknown=unpriced_stays_unknown,
            internal=internal,
            item_id=item_id,
        )
        return layer.id if layer is not None else None

    @writes
    async def split_open_layers_for_record_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        product_template_id: UUID,
        item_id: UUID,
        remainder_item_id: UUID,
        kept_quantity: Decimal,
        whole_quantity: Decimal,
        *,
        user: UserContextDTO,
    ) -> bool:
        """Split one record's open layers between it and its new remainder.

        Called when a partial movement divides a record into the part that
        moves and the remainder that stays, so each record's later purchase
        price correction restates only its own share of the stock. Answers
        whether any layer was split.
        """
        from app.core.public_api import core_api

        split = await ValuationService.split_open_layers_for_record_async(
            db,
            organization_id,
            product_template_id,
            item_id,
            remainder_item_id,
            kept_quantity,
            whole_quantity,
        )
        if split:
            record = await core_api.items.get_async(db, organization_id, item_id)
            remainder = await core_api.items.get_async(
                db, organization_id, remainder_item_id
            )
            await core_api.audit_log.log_action_async(
                db,
                organization_id=organization_id,
                user_id=user.id,
                action=AuditAction.UPDATE,
                target_type=AuditTargetType.ITEM,
                target_id=item_id,
                snapshot={
                    'name': record.name if record else None,
                    'cost_layers_split': True,
                    'kept_quantity': kept_quantity,
                    'whole_quantity': whole_quantity,
                    'quantity_unit': record.uom_symbol if record else None,
                    'remainder_item_id': str(remainder_item_id),
                    'remainder_item_name': remainder.name if remainder else None,
                },
                reason='document_execution',
            )
        return split

    @writes
    async def add_value_to_layer_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        layer_id: UUID,
        amount: Decimal,
        *,
        user: UserContextDTO,
    ) -> Decimal:
        """Change the value of a receipt layer that is already on the books.

        For a cost that is only known after the goods were received — the
        corks and labour of a production run whose bottles were put on the
        shelf before it closed. *amount* is the value of the whole receipt;
        only the part that belongs to the units still on the layer goes on
        it, because the units that left took their cost with them. A
        negative *amount* is a cost found lower — the run that turned out to
        use less than its bottles were booked at: the units still there give
        up their part, never more than they carry. Answers what was placed
        (negative when taken off) — zero when nothing of the layer is left,
        it was already given a cost this way (a receipt's cost is closed
        once), or the layer is not this organization's.

        The cost dates from now: a report about an earlier instant reads the
        layer as it was. A layer that carried no cost, because nobody priced
        the goods, has a stated one from then on.
        """
        from app.core.public_api import core_api

        placed, template_id = await ValuationService.add_value_to_layer_async(
            db, organization_id, layer_id, amount
        )
        if template_id is not None and placed != 0:
            # The cost of the product's stock changed by an act nobody can read
            # off a receipt: say what was added, and on whose word.
            await core_api.audit_log.log_action_async(
                db,
                organization_id=organization_id,
                user_id=user.id,
                action=AuditAction.UPDATE,
                target_type=AuditTargetType.PRODUCT_TEMPLATE,
                target_id=template_id,
                snapshot={'cost_added': str(placed)},
                reason='receipt_cost_added',
            )
        return placed

    @writes
    async def record_unpriced_receipt_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        product_template_id: UUID,
        quantity: Decimal,
        item_id: UUID | None = None,
    ) -> None:
        """Record stock arriving with nobody having named a price.

        A surplus off a count, a quantity raised by hand, a correction. It
        is never posted at 0.00 — which would dilute the average and understate
        the assets every time — so it is valued at the organization's own
        current rate, and marked ``unknown`` where there is no rate to use.
        *item_id* names the record whose stock it is, as on
        :meth:`record_receipt_async`.
        """
        await ValuationService.record_receipt_by_id_async(
            db,
            organization_id,
            product_template_id,
            quantity,
            None,
            item_id=item_id,
        )

    @reads
    async def lock_open_layers_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        product_template_ids: Iterable[UUID],
    ) -> None:
        """Lock and read the cost layers of these products in one statement.

        For a posting that is about to take stock off several products with
        ``record_delivery_async``: each of those calls then drains the layers
        read here instead of asking for them. Outside a posting this does
        nothing.
        """
        await ValuationService.lock_open_layers_async(
            db, organization_id, product_template_ids
        )

    @writes
    async def record_delivery_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        product_template_id: UUID,
        quantity: Decimal,
        document_line_id: UUID | None = None,
        reason: str | None = None,
        item_id: UUID | None = None,
        reverses_line_id: UUID | None = None,
        reverses_layer_id: UUID | None = None,
    ) -> Decimal | None:
        """Take stock off the receipt layers and post what it was worth.

        Returns what the consumed layers cost, or ``None`` when the layers
        could not say — they did not cover the move, or they disagree on a
        currency. A caller that has to price what the outflow produced (a
        production run valuing its output) needs that figure and needs to
        know when there is none; a caller that only moves stock ignores it.

        *reason* is why the stock left, where the caller knows it — a use, a
        disposal, a scrapping. It lands on the outgoing layer, which is what
        lets the consumption and waste reports tell those apart. Goods
        dispatched to a customer are neither, and pass nothing.

        *reverses_line_id* names the receipt line whose goods are going back,
        where the outflow is a correction or a return. Those goods came in on
        one layer at one price, so that layer is drained before the rest of
        the queue.

        *reverses_layer_id* names the layer itself where no document line
        does — the layer a production run opened for the output being undone.
        The goods leave at what that layer cost, not at whatever layer of the
        product is oldest.
        """
        posting = await ValuationService.post_delivery_by_id_async(
            db,
            organization_id,
            product_template_id,
            quantity,
            document_line_id=document_line_id,
            reason=reason,
            item_id=item_id,
            reverses_line_id=reverses_line_id,
            reverses_layer_id=reverses_layer_id,
        )
        return posting.cost

    @reads
    async def get_current_rate_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        product_template_id: UUID,
    ) -> Decimal | None:
        """Return the template's layer-average valuation rate, or None.

        Stock value is FIFO — layers leave first-in-first-out — and this
        rate is the average cost of the layers still on hand: an indicative
        figure that steps when a layer empties, not a true running average
        (AVCO). Source fields keep the historical ``avco`` label; this is
        the formula a reader is actually getting.

        Tier 2 read for modules that need the rate without mutating
        valuation (e.g. recipes picking undo falls back to current rate
        when consumed_valuation_rate is missing on legacy rows).

        ``None`` also when the organization's layers cannot back a rate in
        its own money — they mix currencies, or all of the stock was bought
        in one foreign currency: a rate is only ever handed out in the
        house currency, never as a bare number to be taken for it.
        """
        return await ValuationService.get_current_valuation_rate_async(
            db, organization_id, product_template_id
        )

    @reads
    async def get_rates_batch_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        product_template_ids: list[UUID],
    ) -> dict[UUID, Decimal | None]:
        """Return ``{template_id: layer-average valuation rate}`` for *product_template_ids*.

        Stock value is FIFO; the rate is the average cost of the layers
        still on hand — an indicative figure, not a true running average
        (see ``get_current_rate_async``). The ``avco`` label in source
        fields predates the honest naming.

        Batch read for multi-level BoM cost computation (maker module):
        one query instead of one per ingredient. Templates without a rate
        map to ``None``; unknown ids are omitted.

        The rate is only ever handed out in the organization's own currency:
        a template whose layers mix currencies, or were all bought in a
        foreign one, maps to ``None`` rather than offering a bare number
        every reader would take for the house's money.
        """
        return await ValuationService.get_valuation_rates_batch_async(
            db, organization_id, product_template_ids
        )
