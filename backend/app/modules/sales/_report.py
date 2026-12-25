"""Sales and margin over a period, from what left the warehouse and what it had cost.

A shipment counts on the day its WZ was completed, at the order's own net price, in the
organization's currency through the order's rate. Its cost is the one the dispatch posted
from the layers it took (``core_api.valuation.get_document_line_costs_async``). Goods whose
cost nobody knows, or is in other money, count in sales and not in the margin, and are shown
apart; services and fees count in sales only, so a delivery fee never raises the margin.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, datetime, time, tzinfo
from decimal import Decimal
from uuid import UUID

from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import DocumentLineCostDTO
from app.core.module_sdk import rows_to_csv
from app.core.money import quantise
from app.core.public_api import core_api
from app.modules.warehouse.schemas import DocumentLineStateDTO
from app.modules.warehouse.warehouse_api import warehouse_api

from ._orders import MODULE
from ._queries import owed_orders
from ._state import in_organization_currency, services_billed
from ._view import partner_names
from .models import SalesOrder, SalesOrderLine
from .schemas import (
    ReportCustomer,
    ReportProduct,
    ReportTotals,
    SalesReportOut,
)

ZERO = Decimal('0')
TENTH = Decimal('0.1')
_CENT = Decimal('0.01')
CSV_COLUMNS = (
    'date',
    'order_number',
    'customer_name',
    'description',
    'is_service',
    'quantity',
    'unit',
    'sales_net',
    'cost_of_goods',
    'margin',
    'currency',
)


@dataclass
class Sale:
    """One order line's share of one day's shipment, or a billed service."""

    day: date
    order: SalesOrder
    line: SalesOrderLine
    #: In the line's own unit.
    quantity: Decimal
    #: Net, in the organization's currency.
    net: Decimal
    #: ``None`` for a service, and for goods whose cost is not known in that currency.
    cost: Decimal | None = None


def _known_cost(
    cost: DocumentLineCostDTO | None, currency: str | None
) -> Decimal | None:
    if cost is None or cost.value is None or cost.currency not in (None, currency):
        return None
    return cost.value


def _returned_cost(
    row: DocumentLineStateDTO,
    shipped: dict[UUID, DocumentLineStateDTO],
    costs: dict[UUID, DocumentLineCostDTO],
    currency: str | None,
) -> Decimal | None:
    """The share of what the dispatched line had cost that came back with this row."""

    assert row.returns_line_id is not None
    left = shipped.get(row.returns_line_id)
    cost = _known_cost(costs.get(row.returns_line_id), currency)
    if left is None or cost is None or left.done_quantity <= ZERO:
        return None
    return quantise(cost * row.done_quantity / left.done_quantity)


def _goods_sales(
    order: SalesOrder,
    rows: list[DocumentLineStateDTO],
    costs: dict[UUID, DocumentLineCostDTO],
    zone: tzinfo,
    currency: str | None,
) -> list[Sale]:
    """The order's rows added up per line, day, direction and whether the cost is known.

    A return counts against the day its goods came back, with the cost they left at.
    """

    lines = {str(line.id): line for line in order.lines}
    dispatched = {row.id: row for row in rows if row.returns_line_id is None}
    parts: dict[tuple[str, date, bool, bool], tuple[Decimal, Decimal]] = {}
    for row in rows:
        key = str((row.meta_data.get('sales') or {}).get('order_line_id'))
        if key not in lines or row.document_completed_at is None:
            continue
        back = row.returns_line_id is not None
        cost = (
            _returned_cost(row, dispatched, costs, currency)
            if back
            else _known_cost(costs.get(row.id), currency)
        )
        day = row.document_completed_at.astimezone(zone).date()
        part = (key, day, back, cost is None)
        quantity, spent = parts.get(part, (ZERO, ZERO))
        parts[part] = (quantity + row.done_quantity, spent + (cost or ZERO))
    sales: list[Sale] = []
    for (key, day, back, unknown), (quantity, spent) in parts.items():
        line = lines[key]
        if quantity <= ZERO or line.unit_price is None:
            continue
        net = warehouse_api.line_amounts(quantity, line.unit_price, None).net
        converted = in_organization_currency(net or ZERO, order, currency)
        if converted is None:
            continue
        sign = -1 if back else 1
        sales.append(
            Sale(
                day,
                order,
                line,
                sign * quantity,
                sign * converted,
                None if unknown else sign * spent,
            )
        )
    return sales


def _service_sales(
    order: SalesOrder, day: date | None, currency: str | None
) -> list[Sale]:
    """Fees and services, billed with the first shipment or when the order closed."""

    if day is None or not services_billed(order):
        return []
    sales: list[Sale] = []
    for line in order.lines:
        if line.is_stock or line.line_net is None:
            continue
        net = in_organization_currency(line.line_net, order, currency)
        if net is not None:
            sales.append(Sale(day, order, line, line.quantity, net))
    return sales


async def sales_in_period(
    db: AsyncSession,
    org_id: UUID,
    date_from: date,
    date_to: date,
    currency: str | None,
) -> list[Sale]:
    """Everything sold from ``date_from`` to ``date_to``, both days included."""

    zone = await core_api.organizations.timezone_async(db, org_id)
    since = datetime.combine(date_from, time.min, tzinfo=zone)
    orders = list(
        (
            await db.scalars(
                select(SalesOrder)
                .where(
                    SalesOrder.organization_id == org_id,
                    or_(
                        SalesOrder.last_shipped_on >= date_from,
                        SalesOrder.last_returned_on >= date_from,
                        and_(
                            SalesOrder.status == 'CLOSED',
                            SalesOrder.ended_at >= since,
                        ),
                    ),
                )
                .order_by(SalesOrder.number)
            )
        ).all()
    )
    of_order = {link.document_id: o.id for o in orders for link in o.documents}
    shipped: dict[UUID, list[DocumentLineStateDTO]] = {}
    for row in await warehouse_api.list_document_lines_async(
        db, org_id, list(of_order)
    ):
        if row.document_status == 'COMPLETED' and row.document_completed_at:
            shipped.setdefault(of_order[row.document_id], []).append(row)
    costs = await core_api.valuation.get_document_line_costs_async(
        db, org_id, [row.id for rows in shipped.values() for row in rows]
    )
    sales: list[Sale] = []
    for order in orders:
        rows = shipped.get(order.id, [])
        first = min(
            (
                r.document_completed_at
                for r in rows
                if r.document_completed_at
                and r.returns_line_id is None
                # The receipt of goods made for the order is not a shipment.
                and (r.meta_data.get(MODULE) or {}).get('order_line_id')
            ),
            default=order.ended_at if order.status == 'CLOSED' else None,
        )
        sales += _goods_sales(order, rows, costs, zone, currency)
        sales += _service_sales(
            order, first.astimezone(zone).date() if first else None, currency
        )
    return sorted(
        (sale for sale in sales if date_from <= sale.day <= date_to),
        key=lambda sale: (sale.day, sale.order.number, sale.line.line_number),
    )


@dataclass
class _Sum:
    """What a set of sales adds up to; the margin is over goods of known cost only."""

    sales: Decimal = ZERO
    services: Decimal = ZERO
    without_cost: Decimal = ZERO
    costed: Decimal = ZERO
    cost: Decimal = ZERO
    has_cost: bool = False

    def add(self, sale: Sale) -> None:
        self.sales += sale.net
        if not sale.line.is_stock:
            self.services += sale.net
        elif sale.cost is None:
            self.without_cost += sale.net
        else:
            self.costed += sale.net
            self.cost += sale.cost
            self.has_cost = True

    @property
    def margin(self) -> Decimal | None:
        return self.costed - self.cost if self.has_cost else None

    @property
    def margin_percent(self) -> Decimal | None:
        """Over the costed goods; ``None`` when they net to nothing to divide by."""

        margin = self.margin
        if margin is None or self.costed <= ZERO:
            return None
        return (margin / self.costed * 100).quantize(TENTH)


def _total(sales: Iterable[Sale]) -> _Sum:
    total = _Sum()
    for sale in sales:
        total.add(sale)
    return total


async def _product_rows(
    db: AsyncSession, org_id: UUID, sales: list[Sale]
) -> list[ReportProduct]:
    """Per product, quantities in its stock unit; services by their name."""

    ids = list(
        {s.line.product_template_id for s in sales if s.line.product_template_id}
    )
    names = (
        await core_api.product_templates.names_and_units_async(db, org_id, ids)
        if ids
        else {}
    )
    groups: dict[tuple[bool, str], list[Sale]] = {}
    quantities: dict[tuple[bool, str], Decimal] = {}
    for sale in sales:
        template_id = sale.line.product_template_id
        key = (
            sale.line.is_stock,
            str(template_id) if sale.line.is_stock and template_id else sale.line.name,
        )
        quantity = sale.quantity
        if sale.line.is_stock:
            quantity = await core_api.uoms.to_stock_uom_async(
                db, org_id, template_id, quantity, sale.line.uom_id
            )
        groups.setdefault(key, []).append(sale)
        quantities[key] = quantities.get(key, ZERO) + quantity
    rows: list[ReportProduct] = []
    for key, group in groups.items():
        line = group[-1].line
        name, unit = line.name, None
        if line.is_stock and line.product_template_id in names:
            name, unit = names[line.product_template_id]
        total = _total(group)
        rows.append(
            ReportProduct(
                product_template_id=line.product_template_id if line.is_stock else None,
                name=name,
                is_service=not line.is_stock,
                quantity=quantities[key],
                unit=unit,
                sales=total.sales,
                sales_without_cost=total.without_cost,
                cost=total.cost if total.has_cost else None,
                margin=total.margin,
                margin_percent=total.margin_percent,
            )
        )
    return sorted(rows, key=lambda row: (row.is_service, -row.sales, row.name))


async def _customer_rows(
    db: AsyncSession, org_id: UUID, sales: list[Sale]
) -> list[ReportCustomer]:
    groups: dict[UUID | None, list[Sale]] = {}
    for sale in sales:
        groups.setdefault(sale.order.partner_id, []).append(sale)
    names = await partner_names(db, org_id, set(groups))
    rows: list[ReportCustomer] = []
    for partner_id, group in groups.items():
        total = _total(group)
        rows.append(
            ReportCustomer(
                partner_id=partner_id,
                name=names.get(partner_id) if partner_id else None,
                orders=len({sale.order.id for sale in group}),
                sales=total.sales,
                services=total.services,
                sales_without_cost=total.without_cost,
                margin=total.margin,
                margin_percent=total.margin_percent,
            )
        )
    return sorted(rows, key=lambda row: (-row.sales, row.name or ''))


async def _currency(db: AsyncSession, org_id: UUID) -> str | None:
    org = await core_api.organizations.get_async(db, org_id)
    return org.currency if org else None


async def sales_report(
    db: AsyncSession, org_id: UUID, date_from: date, date_to: date
) -> SalesReportOut:
    """The period's totals, per product and per customer, and what is owed today."""

    currency = await _currency(db, org_id)
    sales = await sales_in_period(db, org_id, date_from, date_to, currency)
    total = _total(sales)
    owed_total = ZERO
    owing: set[UUID | None] = set()
    for order, money in await owed_orders(db, org_id):
        converted = in_organization_currency(money.owed_now, order, currency)
        if converted is not None:
            owed_total += converted
            owing.add(order.partner_id)
    return SalesReportOut(
        date_from=date_from,
        date_to=date_to,
        currency=currency,
        totals=ReportTotals(
            sales=total.sales,
            services=total.services,
            without_cost=total.without_cost,
            cost=total.cost if total.has_cost else None,
            margin=total.margin,
            margin_percent=total.margin_percent,
            owed_now=quantise(owed_total),
            owing_customers=len(owing),
        ),
        products=await _product_rows(db, org_id, sales),
        customers=await _customer_rows(db, org_id, sales),
    )


async def sales_report_csv(
    db: AsyncSession, org_id: UUID, date_from: date, date_to: date
) -> str:
    """One row per shipped line and billed service, so a sheet adds up to the report.

    ``cost_of_goods`` and ``margin`` are empty where the cost is not known, and for services.
    """

    currency = await _currency(db, org_id)
    sales = await sales_in_period(db, org_id, date_from, date_to, currency)
    names = await partner_names(db, org_id, {s.order.partner_id for s in sales})
    units = await core_api.product_templates.names_and_units_async(
        db,
        org_id,
        list({s.line.product_template_id for s in sales if s.line.product_template_id}),
    )
    return rows_to_csv(
        CSV_COLUMNS,
        [
            [
                sale.day.isoformat(),
                sale.order.number,
                names.get(sale.order.partner_id) if sale.order.partner_id else None,
                sale.line.name,
                'false' if sale.line.is_stock else 'true',
                sale.quantity.quantize(Decimal('0.001')),
                units.get(sale.line.product_template_id, (None, None))[1]
                if sale.line.product_template_id
                else None,
                sale.net.quantize(_CENT),
                None if sale.cost is None else sale.cost.quantize(_CENT),
                None if sale.cost is None else (sale.net - sale.cost).quantize(_CENT),
                currency,
            ]
            for sale in sales
        ],
        for_reader=True,
    )
