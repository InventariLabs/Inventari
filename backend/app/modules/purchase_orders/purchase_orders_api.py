"""Public API for the purchase_orders module.

Exposes stable read/write access to reorder rules + supplier pricelist
so other modules (documents, equipment, recipes) can decide whether
to trigger a PO or compute a fallback price without importing
internal models.  Follows the ``approvals_api`` / ``warehouse_api``
singleton pattern.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Any, Literal
from uuid import UUID

from sqlalchemy import ColumnElement, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import (
    IncomingSupplyDTO,
    OpenOrderLineDTO,
    PartnerPricelistDTO,
    ProductTemplateDTO,
    PurchaseOrderCreateInput,
    PurchaseOrderDTO,
    ReorderRuleDTO,
    ReplenishmentAlertDTO,
    ReplenishmentProposalDTO,
    UomDTO,
    WorkItemDTO,
    WorkItemQueryDTO,
)
from app.core.db_utils import ensure_org_visible_ids_async
from app.core.exceptions import ServiceRejectionError
from app.core.public_api import core_api
from app.modules.purchase_orders import reorder_service
from app.modules.purchase_orders._service_crud import create_purchase_order
from app.modules.purchase_orders._service_po_completion import recalculate_po_quantities
from app.modules.purchase_orders._service_workflow import po_net_total
from app.modules.purchase_orders.models import PurchaseOrder, PurchaseOrderLine
from app.modules.purchase_orders.pricelist_service import (
    get_best_price_async,
    list_for_partner_async,
    list_for_template_async,
)
from app.modules.purchase_orders.reorder_service import create_async, list_for_org_async
from app.modules.purchase_orders.replenishment_service import (
    get_replenishment_alerts,
    get_reserve_move_plan_async,
    replenishment_work_items_async,
)
from app.modules.purchase_orders.schemas import (
    PurchaseOrderCreate,
    PurchaseOrderLineCreate,
    PurchaseOrderTargetSummaryDTO,
)
from app.modules.warehouse.warehouse_api import warehouse_api


@dataclass(frozen=True)
class SupplierOffer:
    """One supplier's price for a quantity, in the unit it is ordered in."""

    partner_id: UUID
    unit_price: Decimal
    currency: str
    uom_id: UUID | None
    quantity: Decimal  # what to order, in the offer's unit
    per_stock_unit: Decimal  # price per one stock unit, to compare offers
    reached: bool = True  # the shortage reaches the offer's minimum quantity

    @property
    def total(self) -> Decimal:
        return self.quantity * self.unit_price


def best_offer(
    missing: Decimal,
    template: ProductTemplateDTO,
    prices: list[PartnerPricelistDTO],
    uoms: dict[UUID, UomDTO],
    house_currency: str,
) -> SupplierOffer | None:
    """The cheapest supplier price, compared per stock unit, stated in its own unit.

    Prices are only comparable within one currency, and no rate is held: an
    offer in the organization's own currency comes first, and when nothing is
    quoted in it one other currency is chosen whole (alphabetically), so a
    4.00 in euros never beats 5.00 in zloty on the strength of the number.

    A volume price the shortage does not reach is no price for it: it is
    passed over for the cheapest offer the shortage does reach, and taken
    only when the whole order it forces costs less than that one (or when
    no offer is reached, then the cheapest order in total).

    A supplier sells in its own unit (a 25 kg sack), and the quantity to order
    is the missing quantity expressed in it, put up to a whole step of that
    unit and to the supplier's minimum. An offer in a unit that has no bridge
    to the product's stock unit cannot be compared or ordered and is passed
    over.
    """
    stock_uom = uoms.get(template.uom_id) if template.uom_id else None
    offers: list[SupplierOffer] = []
    for entry in prices:
        offer_uom = uoms.get(entry.uom_id) if entry.uom_id else None
        if offer_uom is None or stock_uom is None or offer_uom.id == stock_uom.id:
            # A price that names no unit of its own is a price per the stock
            # unit, and the order line says which unit that is.
            quantity, per_stock, unit_uom = (
                missing,
                entry.unit_price,
                entry.uom_id or template.uom_id,
            )
        else:
            converted, ok = core_api.uoms.convert_for_product(
                missing, stock_uom, offer_uom, template, uoms
            )
            one, one_ok = core_api.uoms.convert_for_product(
                Decimal('1'), offer_uom, stock_uom, template, uoms
            )
            if not ok or not one_ok or one <= 0:
                continue
            quantity, per_stock, unit_uom = (
                converted,
                entry.unit_price / one,
                entry.uom_id,
            )
        quantity = core_api.uoms.round_up(quantity, offer_uom or stock_uom)
        reached = entry.min_quantity is None or quantity >= entry.min_quantity
        if entry.min_quantity is not None:
            quantity = max(quantity, entry.min_quantity)
        offers.append(
            SupplierOffer(
                entry.partner_id,
                entry.unit_price,
                entry.currency,
                unit_uom,
                quantity,
                per_stock,
                reached,
            )
        )
    if not offers:
        return None
    # One currency whole: the house one if anyone quotes in it.
    currency = min((o.currency for o in offers), key=lambda c: (c != house_currency, c))
    pool = [o for o in offers if o.currency == currency]
    within_reach = [o for o in pool if o.reached]
    best = min(within_reach, key=lambda o: o.per_stock_unit) if within_reach else None
    cheaper = [
        o for o in pool if not o.reached and (best is None or o.total < best.total)
    ]
    return min(cheaper, key=lambda o: o.total) if cheaper else best


class PurchaseOrdersAPI:
    """Public Core API surface for the purchase_orders module."""

    async def list_reorder_rules_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        *,
        product_template_id: UUID | None = None,
        storage_location_id: UUID | None = None,
    ) -> list[ReorderRuleDTO]:
        rules = await list_for_org_async(
            db,
            organization_id,
            product_template_id=product_template_id,
            storage_location_id=storage_location_id,
        )
        return [ReorderRuleDTO.model_validate(r) for r in rules]

    async def create_reorder_rule_async(
        self,
        db: AsyncSession,
        *,
        organization_id: UUID,
        product_template_id: UUID,
        storage_location_id: UUID,
        min_quantity: Decimal,
        max_quantity: Decimal,
        safety_stock: Decimal = Decimal('0'),
        preferred_partner_id: UUID | None = None,
        notes: str | None = None,
    ) -> ReorderRuleDTO:
        rule = await create_async(
            db,
            organization_id=organization_id,
            product_template_id=product_template_id,
            storage_location_id=storage_location_id,
            min_quantity=min_quantity,
            max_quantity=max_quantity,
            safety_stock=safety_stock,
            preferred_partner_id=preferred_partner_id,
            notes=notes,
        )
        return ReorderRuleDTO.model_validate(rule)

    async def list_pricelist_for_partner_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        partner_id: UUID,
        *,
        active_on: date | None = None,
        product_template_id: UUID | None = None,
    ) -> list[PartnerPricelistDTO]:
        """Return all supplier offers for one partner (optionally filtered).

        Args:
            organization_id: Org scope.
            partner_id: Supplier partner id.
            active_on: If set, only entries valid on that date.
            product_template_id: Optional template filter.
        """

        entries = await list_for_partner_async(
            db,
            organization_id,
            partner_id,
            active_on=active_on,
            product_template_id=product_template_id,
        )
        return [PartnerPricelistDTO.model_validate(e) for e in entries]

    async def get_best_offer_for_partner_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        partner_id: UUID,
        product_template_id: UUID,
        *,
        quantity: Decimal | None = None,
    ) -> PartnerPricelistDTO | None:
        """The supplier's offer that prices an order of *quantity* today.

        Valid today on the organization's clock, a minimum the quantity has
        met, the organization's own currency before any other; ``None`` when
        the supplier quotes nothing the order can get.
        """

        entry = await get_best_price_async(
            db,
            organization_id,
            product_template_id,
            quantity=quantity,
            partner_id=partner_id,
        )
        return None if entry is None else PartnerPricelistDTO.model_validate(entry)

    async def list_supplier_prices_for_template_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        product_template_id: UUID,
        *,
        active_on: date | None = None,
    ) -> list[PartnerPricelistDTO]:
        """Return all supplier offers for one product (price comparison).

        Ordered the way ``pick_offer`` chooses: the organization's own
        currency first, then each other currency whole, cheapest first
        within a currency — never one list sorted across currencies.
        """

        entries = await list_for_template_async(
            db, organization_id, product_template_id, active_on=active_on
        )
        return [PartnerPricelistDTO.model_validate(e) for e in entries]

    async def get_replenishment_alerts_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
    ) -> list[ReplenishmentAlertDTO]:
        """Return stock-shortage alerts for every ReorderRule below its threshold.

        Each alert is a typed ``ReplenishmentAlertDTO`` (reorder_rule_id,
        product_template_id, product_name, sku, storage_location_id,
        available_quantity, min_quantity, max_quantity, safety_stock,
        shortage, suggested_reorder_quantity, reserve_available_quantity,
        proposed_move_quantity, remaining_to_buy).

        Used by the documents dashboard to surface re-order needs
        without requiring callers to import the internal
        ``replenishment_service``.
        """

        return await get_replenishment_alerts(db, organization_id)

    async def get_replenishment_proposal_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        rule_id: UUID,
    ) -> ReplenishmentProposalDTO | None:
        """The reserve move an alert proposes, with its lines prepared.

        ``None`` when the rule does not belong to the organisation. A rule
        whose shortage is gone, or that reserve cannot cover at all, answers
        with an empty plan — the caller decides what an expired proposal
        means to its screen.
        """

        rule = await reorder_service.get_async(db, organization_id, rule_id)
        if rule is None:
            return None
        return await get_reserve_move_plan_async(db, organization_id, rule)

    async def create_purchase_order_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        data: PurchaseOrderCreateInput,
        user_id: UUID,
    ) -> PurchaseOrderDTO:
        """Create a DRAFT Purchase Order from another module (e.g. shopping_lists).

        Delegates to the internal CRUD service (number generation, partner and
        template validation, audit log). Does NOT commit — the caller owns the
        transaction. Raises ``ValueError`` on invalid partner/template refs.
        """

        internal = PurchaseOrderCreate(
            partner_id=data.partner_id,
            scheduled_date=data.scheduled_date,
            notes=data.notes,
            currency=data.currency,
            lines=[
                PurchaseOrderLineCreate(
                    product_template_id=line.product_template_id,
                    name=line.name,
                    quantity_ordered=line.quantity_ordered,
                    unit_price=line.unit_price,
                    uom_id=line.uom_id,
                    tax_rate=line.tax_rate,
                    notes=line.notes,
                )
                for line in data.lines
            ],
        )
        po = await create_purchase_order(db, organization_id, internal, user_id)
        return PurchaseOrderDTO.model_validate(po)

    async def open_supply_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        template_ids: list[UUID],
    ) -> list[IncomingSupplyDTO]:
        """The lines of confirmed orders still waiting for these products.

        By product and expected day, undated orders last; quantities in the
        product's stock unit. A line whose unit cannot be converted to it is
        left out: what it would bring is not known.
        """
        if not template_ids:
            return []
        return await _supply(
            db,
            organization_id,
            PurchaseOrder.status == 'CONFIRMED',
            PurchaseOrderLine.product_template_id.in_(template_ids),
            PurchaseOrderLine.quantity_received < PurchaseOrderLine.quantity_ordered,
        )

    async def line_supply_async(
        self,
        db: AsyncSession,
        organization_id: UUID,
        *,
        order_ids: list[UUID] | None = None,
        line_ids: list[UUID] | None = None,
    ) -> list[IncomingSupplyDTO]:
        """What became of these order lines, in any state.

        For a module that counts on a delivery and heard its order was
        confirmed, cancelled, completed or received short
        (``purchase_order.confirmed``, ``.cancelled``, ``.completed``,
        ``.received_short``). An order not confirmed yet is ``open`` here, as a
        delivery a module raised itself is still to come. Lines of other
        organizations are absent. A draft that is edited gets new line ids.
        """
        conditions = []
        if order_ids is not None:
            conditions.append(PurchaseOrder.id.in_(order_ids))
        if line_ids is not None:
            conditions.append(PurchaseOrderLine.id.in_(line_ids))
        if not conditions:
            return []
        return await _supply(db, organization_id, *conditions)

    async def list_work_items_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        query: WorkItemQueryDTO,
    ) -> tuple[list[WorkItemDTO], int]:
        """This module's tasks: orders waiting for goods, and reserve moves.

        To do's provider. An order is expected while it is confirmed and one
        of its lines has arrived short of what was ordered; one with no date
        counts as due now, since nothing says it can wait. A reorder rule
        below its threshold whose reserve shelf can cover part of the
        shortage contributes the internal move that fills the location first.
        Oldest first. ``count`` is the number of lines still outstanding, or
        the quantity a reserve move would carry.
        """

        being_received = select(PurchaseOrderLine.purchase_order_id).where(
            PurchaseOrderLine.id.in_(
                list(
                    await warehouse_api.list_po_line_ids_with_confirmed_receipt_async(
                        db, org_id
                    )
                )
            )
        )
        outstanding = (
            select(
                PurchaseOrderLine.purchase_order_id.label('po_id'),
                func.count().label('lines'),
            )
            .where(
                PurchaseOrderLine.quantity_received < PurchaseOrderLine.quantity_ordered
            )
            .group_by(PurchaseOrderLine.purchase_order_id)
            .subquery()
        )
        due = (
            PurchaseOrder.organization_id == org_id,
            PurchaseOrder.status == 'CONFIRMED',
            PurchaseOrder.id.not_in(being_received),
            or_(
                PurchaseOrder.scheduled_date.is_(None),
                PurchaseOrder.scheduled_date <= query.date_to,
            ),
        )
        total = (
            await db.scalar(
                select(func.count())
                .select_from(PurchaseOrder)
                .join(outstanding, outstanding.c.po_id == PurchaseOrder.id)
                .where(*due)
            )
        ) or 0
        rows = (
            await db.execute(
                select(PurchaseOrder, outstanding.c.lines)
                .join(outstanding, outstanding.c.po_id == PurchaseOrder.id)
                .where(*due)
                .order_by(
                    PurchaseOrder.scheduled_date.asc().nulls_first(),
                    PurchaseOrder.number,
                )
                .limit(query.limit)
            )
        ).all()

        # Reserve moves are tasks too: an alert whose reserve shelf can cover
        # part of the shortage proposes the carry before anything is bought.
        # They are derived here, on the same read, and disappear with the
        # shortage that raised them.
        replenishment = await replenishment_work_items_async(db, org_id)
        items = [
            WorkItemDTO(
                kind='expected_delivery',
                source_kind='purchase_order',
                source_id=po.id,
                due_date=po.scheduled_date,
                number=po.number,
                subject=getattr(po.partner, 'name', None),
                count=Decimal(lines),
                next_action='receive_delivery',
            )
            for po, lines in rows
        ] + replenishment
        items.sort(
            key=lambda item: (
                item.due_date is None,
                item.due_date or date.min,
                item.subject or '',
            )
        )
        return items[: query.limit], total + len(replenishment)

    async def get_target_summaries_by_ids_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        target_ids: list[UUID],
    ) -> dict[UUID, Any]:
        """Lightweight purchase order summaries for the approvals queue.

               Returns ``{po_id: PurchaseOrderTargetSummaryDTO}``; ids outside this
               organisation, or unknown, are omitted rather than raising. Registered
        as this module's target-summary provider at startup.

               One IN-query; ``lines`` and ``partner`` are eager (``lazy='selectin'``)
               so the totals and the supplier name cost no extra round trips.
        """

        if not target_ids:
            return {}

        result = await db.execute(
            select(PurchaseOrder).where(
                PurchaseOrder.id.in_(target_ids),
                PurchaseOrder.organization_id == org_id,
            )
        )
        summaries: dict[UUID, Any] = {}
        for po in result.scalars().all():
            summaries[po.id] = PurchaseOrderTargetSummaryDTO(
                id=po.id,
                number=po.number,
                partner_name=getattr(po.partner, 'name', None),
                # The same figure the approval threshold compares against —
                # ``None`` where it cannot be known, like the rule that raised
                # the request (see ``po_net_total``).
                total_value=po_net_total(po),
                currency=po.currency,
                lines_count=len(po.lines),
                # A line made from a product alone stores no name of its own.
                line_names=[
                    name
                    for line in po.lines[:3]
                    if (
                        name := line.name
                        or (line.product_template and line.product_template.name)
                    )
                ],
            )
        return summaries

    async def get_currencies_for_lines_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        po_line_ids: list[UUID],
    ) -> dict[UUID, str | None]:
        """``{po_line_id: currency}`` for lines of this organization.

        A receipt that names order lines carries the order's prices
        digit for digit; stamping the document with the organization's
        currency would show those numbers under another sign, unconverted.
        The caller decides what to do when the answer is not one currency.
        Ids that are unknown, or belong to somebody else, are absent.
        """

        if not po_line_ids:
            return {}

        rows = await db.execute(
            select(PurchaseOrderLine.id, PurchaseOrder.currency)
            .join(
                PurchaseOrder, PurchaseOrder.id == PurchaseOrderLine.purchase_order_id
            )
            .where(
                PurchaseOrderLine.id.in_(po_line_ids),
                PurchaseOrder.organization_id == org_id,
            )
        )
        currencies: dict[UUID, str | None] = {}
        for line_id, currency in rows.all():
            currencies[line_id] = currency
        return currencies

    async def ensure_lines_visible_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        po_line_ids: list[UUID],
    ) -> None:
        """Refuse order-line ids that name no line of this organization's orders.

        An order line carries no organization of its own; its order does.
        ``source_po_line_id`` reaches a document line from the request body,
        so the write door must ask before storing it: another organization's
        line is refused as ``po_line_not_found``, exactly as an id no order
        line has. The refusal names the id the caller sent and says nothing
        about whether it exists elsewhere.
        """

        await ensure_org_visible_ids_async(
            db,
            org_id,
            po_line_ids,
            id_column=PurchaseOrderLine.id,
            owner_column=PurchaseOrder.organization_id,
            joins=(PurchaseOrder,),
            not_found=lambda line_id: ServiceRejectionError(
                'po_line_not_found', po_line_id=line_id
            ),
        )

    async def get_ordered_quantities_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        po_line_ids: list[UUID],
    ) -> dict[UUID, Decimal]:
        """``{po_line_id: quantity ordered}`` for lines of this organization.

        What a receipt naming an order line is allowed to add up to, **in the
        product's stock unit** — the order may be written in grams and the
        receipt in kilograms, and a ceiling compared in whatever unit each
        side happened to use let 20 kg through against 10000 g. Ids that are
        unknown, or belong to somebody else, are simply absent — a consumer
        that cannot find the order it names has nothing to check against,
        which is also the answer when this module is disabled.

        The rows are locked (``FOR UPDATE``) until the caller's transaction
        ends: the answer is a ceiling the caller is about to spend, and two
        receipts confirmed in the same instant each read the order line
        before the other had written against it. Held in order-line order,
        so two callers naming the same lines cannot deadlock on them.
        """

        if not po_line_ids:
            return {}

        rows = await db.execute(
            select(
                PurchaseOrderLine.id,
                PurchaseOrderLine.quantity_ordered,
                PurchaseOrderLine.product_template_id,
                PurchaseOrderLine.uom_id,
            )
            .join(
                PurchaseOrder, PurchaseOrder.id == PurchaseOrderLine.purchase_order_id
            )
            .where(
                PurchaseOrderLine.id.in_(po_line_ids),
                PurchaseOrder.organization_id == org_id,
            )
            .order_by(PurchaseOrderLine.id)
            .with_for_update(of=PurchaseOrderLine)
        )
        ordered: dict[UUID, Decimal] = {}
        for line_id, quantity, template_id, uom_id in rows.all():
            ordered[line_id] = await core_api.uoms.to_stock_uom_async(
                db, org_id, template_id, Decimal(str(quantity or 0)), uom_id
            )
        return ordered

    async def get_ordered_quantities_in_line_uom_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        po_line_ids: list[UUID],
    ) -> dict[UUID, Decimal]:
        """``{po_line_id: quantity ordered}`` as the order line states it.

        What a receipt prints as *ordered* beside what this delivery brought.
        The quantity stays in the order line's own unit — a receipt line copies
        that unit when it names the line, so the two print under one symbol
        without a conversion. Read-only and unlocked: a printout must not hold
        an order line against a confirmation, and it spends nothing against a
        ceiling (that is :meth:`get_ordered_quantities_async`, which converts
        to the stock unit and locks). Ids that are unknown, or belong to
        somebody else, are absent.
        """

        if not po_line_ids:
            return {}
        rows = await db.execute(
            select(PurchaseOrderLine.id, PurchaseOrderLine.quantity_ordered)
            .join(
                PurchaseOrder, PurchaseOrder.id == PurchaseOrderLine.purchase_order_id
            )
            .where(
                PurchaseOrderLine.id.in_(po_line_ids),
                PurchaseOrder.organization_id == org_id,
            )
        )
        return {
            line_id: Decimal(str(quantity or 0)) for line_id, quantity in rows.all()
        }

    async def get_order_line_units_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        po_line_ids: list[UUID],
    ) -> dict[UUID, UUID | None]:
        """``{po_line_id: uom_id}`` — the unit each order line is stated in.

        A line that names no unit is kept in the product's stock unit, so its
        value is ``None`` and a caller converts to the stock unit instead. A
        reader adding receipt quantities to ``quantity_ordered`` or
        ``quantity_received`` needs this: those columns are numbers in the
        order line's own unit, while a receipt line may name another.
        """

        if not po_line_ids:
            return {}
        rows = await db.execute(
            select(PurchaseOrderLine.id, PurchaseOrderLine.uom_id)
            .join(
                PurchaseOrder, PurchaseOrder.id == PurchaseOrderLine.purchase_order_id
            )
            .where(
                PurchaseOrderLine.id.in_(po_line_ids),
                PurchaseOrder.organization_id == org_id,
            )
        )
        units: dict[UUID, UUID | None] = {}
        for line_id, uom_id in rows.all():
            units[line_id] = uom_id
        return units

    async def outstanding_ordered_quantities_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        product_template_ids: list[UUID],
    ) -> dict[UUID, Decimal]:
        """What open orders still expect of each product, in stock units.

        A DRAFT, a parked or a CONFIRMED order has not fully arrived, so its
        outstanding quantity is already being bought and a caller computing a
        shortage must not order it again. Cancelled and completed orders
        answer nothing. ``quantity_received`` is taken off: what has arrived
        is stock already, and counting the whole line would count it twice.
        Lines written in another unit are converted to the product's stock
        unit, the unit a formula's shortage is stated in.
        """

        if not product_template_ids:
            return {}

        rows = await db.execute(
            select(
                PurchaseOrderLine.product_template_id,
                PurchaseOrderLine.quantity_ordered,
                PurchaseOrderLine.quantity_received,
                PurchaseOrderLine.uom_id,
            )
            .join(
                PurchaseOrder, PurchaseOrder.id == PurchaseOrderLine.purchase_order_id
            )
            .where(
                PurchaseOrder.organization_id == org_id,
                PurchaseOrder.status.in_(('DRAFT', 'PENDING_APPROVAL', 'CONFIRMED')),
                PurchaseOrderLine.product_template_id.in_(product_template_ids),
            )
            .order_by(PurchaseOrderLine.id)
        )
        outstanding: dict[UUID, Decimal] = {}
        for template_id, ordered, received, uom_id in rows.all():
            remaining = Decimal(str(ordered or 0)) - Decimal(str(received or 0))
            if remaining <= 0 or template_id is None:
                continue
            in_stock_unit = await core_api.uoms.to_stock_uom_async(
                db, org_id, template_id, remaining, uom_id
            )
            outstanding[template_id] = (
                outstanding.get(template_id, Decimal('0')) + in_stock_unit
            )
        return outstanding

    async def list_open_order_lines_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        product_template_ids: list[UUID],
    ) -> list[OpenOrderLineDTO]:
        """The open order lines that still expect these products, soonest first.

        The lines :meth:`outstanding_ordered_quantities_async` adds up, one by
        one and with their order's number and expected date: a draft, a parked
        or a confirmed order, what has not arrived yet, in the product's stock
        unit. Lines with nothing outstanding are left out; an order with no
        date comes last.
        """

        if not product_template_ids:
            return []
        rows = await db.execute(
            select(
                PurchaseOrderLine.product_template_id,
                PurchaseOrderLine.quantity_ordered,
                PurchaseOrderLine.quantity_received,
                PurchaseOrderLine.uom_id,
                PurchaseOrder.id,
                PurchaseOrder.number,
                PurchaseOrder.status,
                PurchaseOrder.scheduled_date,
            )
            .join(
                PurchaseOrder, PurchaseOrder.id == PurchaseOrderLine.purchase_order_id
            )
            .where(
                PurchaseOrder.organization_id == org_id,
                PurchaseOrder.status.in_(('DRAFT', 'PENDING_APPROVAL', 'CONFIRMED')),
                PurchaseOrderLine.product_template_id.in_(product_template_ids),
            )
            .order_by(
                PurchaseOrder.scheduled_date.asc().nulls_last(),
                PurchaseOrder.number,
                PurchaseOrderLine.id,
            )
        )
        lines: list[OpenOrderLineDTO] = []
        for (
            template_id,
            ordered,
            received,
            uom_id,
            po_id,
            number,
            status,
            due,
        ) in rows.all():
            remaining = Decimal(str(ordered or 0)) - Decimal(str(received or 0))
            if remaining <= 0 or template_id is None:
                continue
            lines.append(
                OpenOrderLineDTO(
                    product_template_id=template_id,
                    purchase_order_id=po_id,
                    number=number,
                    status=status,
                    expected_date=due,
                    outstanding_quantity=await core_api.uoms.to_stock_uom_async(
                        db, org_id, template_id, remaining, uom_id
                    ),
                )
            )
        return lines

    async def get_line_labels_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        po_line_ids: list[UUID],
    ) -> dict[UUID, tuple[str, int]]:
        """``{po_line_id: (order number, line number)}`` for this organization.

        How a sentence names an order line to a reader — the order's number
        and the line's position on it, as the order's own screen lists it.
        Ids that are unknown, or belong to somebody else, are absent.
        """

        if not po_line_ids:
            return {}
        rows = await db.execute(
            select(
                PurchaseOrderLine.id,
                PurchaseOrder.number,
                PurchaseOrderLine.line_number,
            )
            .join(
                PurchaseOrder, PurchaseOrder.id == PurchaseOrderLine.purchase_order_id
            )
            .where(
                PurchaseOrderLine.id.in_(po_line_ids),
                PurchaseOrder.organization_id == org_id,
            )
        )
        return {line_id: (number, line_number) for line_id, number, line_number in rows}

    async def get_orders_of_lines_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        po_line_ids: list[UUID],
    ) -> list[tuple[UUID, str]]:
        """``[(order id, order number)]`` the given lines belong to, by number.

        How a receipt names the orders it was received against, so its page
        can lead back to each one. Each order is named once; ids that are
        unknown, or belong to somebody else, name nothing.
        """

        if not po_line_ids:
            return []
        rows = await db.execute(
            select(PurchaseOrder.id, PurchaseOrder.number)
            .join(
                PurchaseOrderLine,
                PurchaseOrderLine.purchase_order_id == PurchaseOrder.id,
            )
            .where(
                PurchaseOrderLine.id.in_(po_line_ids),
                PurchaseOrder.organization_id == org_id,
            )
            .distinct()
            .order_by(PurchaseOrder.number)
        )
        return [(order_id, number) for order_id, number in rows]

    async def adopt_line_products_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        products: dict[UUID, UUID],
    ) -> None:
        """Give order lines typed by hand the product their receipt arrived as.

        ``products`` is ``{po_line_id: product_template_id}`` as a completing
        receipt states it. An order line typed by hand names no product; the
        person receiving it says which product it is, and that answer stays
        on the order line so the rest of it arrives without asking again.
        A line that already names a product keeps it, and only the lines of
        this organization's orders are touched. Does NOT commit.
        """

        if not products:
            return
        rows = await db.execute(
            select(PurchaseOrderLine)
            .join(
                PurchaseOrder, PurchaseOrder.id == PurchaseOrderLine.purchase_order_id
            )
            .where(
                PurchaseOrderLine.id.in_(products),
                PurchaseOrderLine.product_template_id.is_(None),
                PurchaseOrder.organization_id == org_id,
            )
        )
        for line in rows.scalars().all():
            line.product_template_id = products[line.id]

    async def count_received_async(
        self,
        db: AsyncSession,
        org_id: UUID,
        po_line_ids: list[UUID],
    ) -> None:
        """Bring the named order lines up to what completed receipts brought.

        Called by a receipt as it completes, in its own transaction, so the
        order answers with the goods the moment the receipt is posted. The
        ``document.completed`` subscription runs the same count once the
        event is delivered; it finds nothing left to change. Moves an order
        whose every line is now in to COMPLETED. Does NOT commit — the
        caller owns the transaction.

        An order line carries no organization of its own, and the id comes
        from a field the client fills in: only the lines of this
        organization's orders are counted.
        """

        own = list(await self.get_currencies_for_lines_async(db, org_id, po_line_ids))
        await recalculate_po_quantities(db, org_id, own)


async def _supply(
    db: AsyncSession, organization_id: UUID, *conditions: ColumnElement[bool]
) -> list[IncomingSupplyDTO]:
    rows = (
        await db.execute(
            select(PurchaseOrderLine, PurchaseOrder)
            .join(
                PurchaseOrder, PurchaseOrder.id == PurchaseOrderLine.purchase_order_id
            )
            .where(
                PurchaseOrder.organization_id == organization_id,
                PurchaseOrderLine.product_template_id.is_not(None),
                *conditions,
            )
            .order_by(
                PurchaseOrderLine.product_template_id,
                PurchaseOrder.scheduled_date.asc().nulls_last(),
                PurchaseOrder.number,
                PurchaseOrderLine.line_number,
            )
        )
    ).all()
    if not rows:
        return []
    products = await core_api.product_templates.get_many_async(
        db, organization_id, list({line.product_template_id for line, _ in rows})
    )
    uoms = {
        uom.id: uom
        for uom in await core_api.uoms.list_for_org_async(db, organization_id)
    }
    received = [line.id for line, _ in rows if line.quantity_received > 0]
    places: dict[UUID, UUID] = {}
    # Newest first, so the first receipt that names a line is its latest.
    for document in await warehouse_api.list_by_source_po_line_ids_async(
        db, organization_id, received
    ):
        if document.status != 'COMPLETED' or document.target_location_id is None:
            continue
        for document_line in document.lines:
            if document_line.source_po_line_id is not None:
                places.setdefault(
                    document_line.source_po_line_id, document.target_location_id
                )
    supply = []
    for line, order in rows:
        product = products.get(line.product_template_id)
        stock_uom = uoms.get(product.uom_id) if product and product.uom_id else None
        line_uom = uoms.get(line.uom_id) if line.uom_id else None
        ordered = line.quantity_ordered
        arrived = line.quantity_received
        if line_uom is not None and stock_uom is not None and line_uom != stock_uom:
            ordered, known = core_api.uoms.convert_for_product(
                ordered, line_uom, stock_uom, product, uoms
            )
            if not known:
                continue
            arrived, _ = core_api.uoms.convert_for_product(
                arrived, line_uom, stock_uom, product, uoms
            )
        state: Literal['open', 'done', 'cancelled'] = 'cancelled'
        if order.status == 'CONFIRMED':
            state = 'open' if arrived < ordered else 'done'
        elif order.status in {'DRAFT', 'PENDING_APPROVAL'}:
            state = 'open'
        elif order.status == 'COMPLETED':
            state = 'done'
        elif order.status == 'CLOSED':
            state = 'done' if arrived >= ordered else 'cancelled'
        supply.append(
            IncomingSupplyDTO(
                source_id=line.id,
                group_id=order.id,
                number=order.number,
                product_template_id=line.product_template_id,
                day=order.scheduled_date,
                state=state,
                planned=ordered,
                arrived=arrived,
                location_id=places.get(line.id),
            )
        )
    return supply


purchase_orders_api = PurchaseOrdersAPI()

__all__ = ['purchase_orders_api']
