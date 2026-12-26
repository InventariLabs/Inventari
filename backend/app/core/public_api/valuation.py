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
        """Estimate stock-unit costs: priced layers, supplier offers, the last purchase,
        a typed price, unknown.

        All prices are in the organization's money and stock units. A stated zero is a
        price, not a missing rate. For forecasts only: accounting must keep using the
        costs of the layers actually consumed.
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
        """``{document_line_id: cost}`` of what dispatched document lines took off the
        books.

        The figure the dispatch posted from the layers it consumed, with its currency
        and cost basis. A line that posted no cost layer is absent, and an unknown cost
        is ``value=None`` (``cost_basis`` ``unknown``): neither is a cost of zero.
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

        *item_id* names the record whose stock this is, so a later correction of its
        purchase price reaches this layer and no other record's. A warehouse document's
        lines name the record through the line instead.

        *currency* is the one *unit_cost* is in; left out, the organization's own.

        *document_date* is the business date FIFO consumes by, so a delivery typed late
        does not go to the back of the queue. Left out, the write time counts.

        *unit_cost* None means no price was stated: see
        ``record_unpriced_receipt_async``.

        *reverses_line_id* is the outflow line whose goods come back (a customer return,
        a dispatch corrected downwards). They return at what that outflow cost and
        *unit_cost* is ignored: a return line's price is what the customer paid.

        *extra_unit_cost* is the line's per-unit share of freight, duty and insurance.
        It is added to the stated price, or to the organization's rate where none was
        stated, and never turns an unpriced line into a stated one.

        *unpriced_stays_unknown* posts a layer with no *unit_cost* as ``unknown``
        instead of borrowing the organization's rate, until ``add_value_to_layer_async``
        states its cost.

        *internal* marks goods from the organization's own books (a production run's
        output, ingredients put back), so what was spent is not counted twice. A return
        (*reverses_line_id*) is always internal.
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

        For a partial movement that divides a record: a later purchase price correction
        then restates only that record's share. Answers whether any layer was split.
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

        For a cost known only after the goods were received, such as a production run's.
        *amount* is for the whole receipt; only the share of the units still on the
        layer is placed, because those that left took their cost with them. A negative
        *amount* takes value off, never more than the units carry.

        Answers what was placed (negative when taken off). Zero when nothing of the
        layer is left, when it was already given a cost this way (that happens once), or
        when the layer is not this organization's.

        The cost dates from now: a report about an earlier instant reads the layer as it
        was. A layer nobody priced has a stated cost from then on.
        """
        from app.core.public_api import core_api

        placed, template_id = await ValuationService.add_value_to_layer_async(
            db, organization_id, layer_id, amount
        )
        if template_id is not None and placed != 0:
            # No receipt shows this change of the product's cost, so the log does.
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

        A surplus off a count, a quantity raised by hand, a correction. It is valued at
        the organization's current rate, or marked ``unknown`` where there is none;
        never at 0.00, which would dilute the average. *item_id* is as on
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

        For a posting about to call ``record_delivery_async`` for several products:
        those calls then drain the layers read here. Outside a posting this does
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

        Returns what the consumed layers cost, or ``None`` when they could not say: they
        did not cover the move, or disagree on a currency.

        *reason* is why the stock left (a use, a disposal, a scrapping); the consumption
        and waste reports tell those apart by it. Goods dispatched to a customer pass
        nothing.

        *reverses_line_id* names the receipt line whose goods go back (a correction or a
        return): its layer is drained before the rest of the queue. *reverses_layer_id*
        names that layer itself where no document line does, such as the output of a
        production run being undone.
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

        Stock value is FIFO; this is the average cost of the layers still on hand, which
        steps when a layer empties. It is not a running average (AVCO); source fields
        keep the legacy ``avco`` label.

        The rate is only given in the organization's own currency: ``None`` when the
        layers mix currencies or were all bought in a foreign one.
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
        """Return ``{template_id: layer-average valuation rate}`` for
        *product_template_ids*.

        The rate is ``get_current_rate_async``'s, read in one query. A template without
        a rate, or whose layers mix currencies or are all in a foreign one, maps to
        ``None``; unknown ids are omitted.
        """
        return await ValuationService.get_valuation_rates_batch_async(
            db, organization_id, product_template_ids
        )
