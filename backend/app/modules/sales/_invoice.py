"""The order's data for an invoicing program: one function over the order, a copy and a CSV.

Inventari issues no invoice. The customer and the lines are taken from the order, never from
the WZ (whose total lacks the services), with no country's layout. A later hand-off record
per shipment reads the same function.
"""

from __future__ import annotations

from decimal import Decimal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.module_sdk import rows_to_csv
from app.core.public_api import core_api

from ._orders import format_address
from ._state import order_money
from .models import SalesOrder
from .schemas import InvoiceDataOut

#: Bumped when a column is added or renamed; the CSV's header is the documented contract.
SHAPE_VERSION = 1
CSV_COLUMNS = (
    'order_number',
    'customer_order_number',
    'currency',
    'customer_name',
    'customer_tax_id',
    'customer_email',
    'customer_address',
    'delivery_address',
    'line',
    'product_code',
    'description',
    'is_service',
    'quantity_ordered',
    'quantity_shipped',
    'unit',
    'unit_price_net',
    'discount_percent',
    'tax_rate_percent',
    'line_net',
    'line_tax',
    'line_gross',
)


def _text(value: Decimal | int | str | None) -> str | None:
    return None if value is None else str(value)


async def invoice_data(
    db: AsyncSession, org_id: UUID, order: SalesOrder
) -> InvoiceDataOut:
    partner = (
        await core_api.partners.get_async(db, org_id, order.partner_id)
        if order.partner_id
        else None
    )
    products = await core_api.product_templates.get_many_async(
        db,
        org_id,
        [line.product_template_id for line in order.lines if line.product_template_id],
    )
    units = await core_api.product_templates.names_and_units_async(
        db,
        org_id,
        [line.product_template_id for line in order.lines if line.product_template_id],
    )
    customer = {
        'name': partner.name if partner else None,
        'tax_id': partner.tax_id if partner else None,
        'email': partner.email if partner else None,
        'address': format_address(partner.address) if partner else None,
        'delivery_address': order.delivery_address,
        'is_private_person': 'true' if partner and partner.is_consumer else 'false',
    }
    lines = []
    for line in order.lines:
        product = (
            products.get(line.product_template_id) if line.product_template_id else None
        )
        lines.append(
            {
                'line': str(line.line_number),
                'product_code': (product.sku or product.barcode) if product else None,
                'description': line.name,
                'is_service': 'false' if line.is_stock else 'true',
                'quantity_ordered': _text(line.quantity),
                'quantity_shipped': _text(line.quantity_shipped),
                'unit': units[line.product_template_id][1]
                if line.product_template_id in units
                else None,
                'unit_price_net': _text(line.unit_price),
                'discount_percent': _text(line.discount_percent),
                'tax_rate_percent': _text(line.tax_rate),
                'line_net': _text(line.line_net),
                'line_tax': _text(line.line_tax),
                'line_gross': _text(line.line_gross),
            }
        )
    money = order_money(order)
    totals = {
        'net': str(money.total_net),
        'tax': str(money.total_tax),
        'gross': str(money.total_gross),
    }
    data = InvoiceDataOut(
        version=SHAPE_VERSION,
        number=order.number,
        customer_reference=order.customer_reference,
        external_invoice_number=order.external_invoice_number,
        currency=order.currency,
        exchange_rate=order.exchange_rate,
        customer=customer,
        lines=lines,
        totals=totals,
        payment_terms_days=order.payment_terms_days,
        last_shipped_on=order.last_shipped_on,
        text='',
    )
    data.text = _as_text(data)
    return data


def _as_text(data: InvoiceDataOut) -> str:
    """The plain copy for the clipboard: the customer, then a line per row."""

    head = [
        f'{data.number}  {data.customer_reference or ""}'.strip(),
        *[f'{key}: {value}' for key, value in data.customer.items() if value],
        '',
    ]
    rows = [
        '\t'.join(
            str(line.get(key) or '')
            for key in (
                'description',
                'quantity_ordered',
                'unit_price_net',
                'tax_rate_percent',
                'line_net',
            )
        )
        for line in data.lines
    ]
    return '\n'.join(
        [
            *head,
            *rows,
            '',
            f'net {data.totals["net"]}  gross {data.totals["gross"]} {data.currency or ""}',
        ]
    )


def invoice_csv(data: InvoiceDataOut) -> str:
    """Plain CSV: the customer repeated on every row, one row per line."""

    rows = []
    for line in data.lines:
        rows.append(
            [
                data.number,
                data.customer_reference,
                data.currency,
                data.customer.get('name'),
                data.customer.get('tax_id'),
                data.customer.get('email'),
                data.customer.get('address'),
                data.customer.get('delivery_address'),
                line['line'],
                line['product_code'],
                line['description'],
                line['is_service'],
                line['quantity_ordered'],
                line['quantity_shipped'],
                line['unit'],
                line['unit_price_net'],
                line['discount_percent'],
                line['tax_rate_percent'],
                line['line_net'],
                line['line_tax'],
                line['line_gross'],
            ]
        )
    return rows_to_csv(CSV_COLUMNS, rows)
