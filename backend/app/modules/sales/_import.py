"""Orders from a sheet: one order per customer and customer order number, waiting for the seller.

A row is a line. The rows of one order stand or fall together: when any of them cannot be
read, the order is not made and every one of its rows is refused, the unreadable one with its
reason and the rest naming it, so nothing arrives half an order. What is made is made in one
go and answered once, in the person's own response; no mail goes out and nobody is notified
per row.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Mapping
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.import_sheet import read_rows
from app.core.module_sdk import (
    ServiceRejectionError,
    SheetColumns,
    cell_text,
    refused_rows_file,
)
from app.core.public_api import core_api

from ._journal import journal_order
from ._orders import create_order
from .schemas import OrderCreate, OrderImportResult, OrderLineInput

#: The field each column of the sheet may carry, and the header it is looked for under.
FIELDS = (
    'customer',
    'customer_order_number',
    'sku',
    'barcode',
    'quantity',
    'unit_price',
    'discount_percent',
    'promised_date',
)


class _RowRefusedError(ServiceRejectionError):
    """This row cannot become a line; the catalogue key says why."""


@dataclass
class _Row:
    number: int
    customer: str
    reference: str | None
    line: OrderLineInput | None = None
    promised: Any = None
    error: str | None = None


@dataclass
class _Group:
    customer_id: UUID | None
    key: tuple[str, str]
    rows: list[_Row] = field(default_factory=list)


def _name_key(text: str | None) -> str:
    return ' '.join((text or '').casefold().split())


async def _customer(
    db: AsyncSession, org_id: UUID, text: str, known: dict[str, UUID | None]
) -> UUID | None:
    """The customer a cell names: the one partner whose name it is, read once per name."""

    key = _name_key(text)
    if key not in known:
        known[key] = None
        for partner_id in await core_api.partners.ids_named_like_async(
            db, org_id, text.strip()
        ):
            partner = await core_api.partners.get_async(db, org_id, partner_id)
            if partner is not None and _name_key(partner.name) == key:
                known[key] = partner_id
                break
    return known[key]


async def _product(
    db: AsyncSession, org_id: UUID, sku: str | None, barcode: str | None
) -> UUID | None:
    if sku:
        found = await core_api.product_templates.lookup_by_sku_async(db, org_id, sku)
        if found:
            return found.id
    if barcode:
        found = await core_api.product_templates.lookup_by_barcode_async(
            db, org_id, barcode
        )
        if found:
            return found.id
    return None


def _read_row(
    sheet: SheetColumns, row: Mapping[str, object], columns: dict[str, str], number: int
) -> _Row:
    def cell(name: str) -> object:
        return row.get(columns[name]) if columns[name] in row else None

    customer = cell_text(cell('customer'))
    out = _Row(
        number=number,
        customer=customer or '',
        reference=cell_text(cell('customer_order_number')),
    )
    try:
        if not customer:
            raise _RowRefusedError(
                'import_field_required_unreadable', field=columns['customer']
            )
        try:
            quantity = sheet.number(cell('quantity'), columns['quantity'])
        except ValueError as exc:
            raise _RowRefusedError(
                'import_column_not_a_number',
                column=columns['quantity'],
                value=cell('quantity'),
            ) from exc
        if quantity <= 0:
            raise _RowRefusedError(
                'import_quantity_not_positive',
                column=columns['quantity'],
                value=cell('quantity'),
            )
        price = discount = None
        if cell_text(cell('unit_price')) is not None:
            price = _decimal(sheet, cell('unit_price'), columns['unit_price'], True)
            if price < 0:
                raise _RowRefusedError(
                    'import_price_invalid',
                    column=columns['unit_price'],
                    value=cell('unit_price'),
                )
        if cell_text(cell('discount_percent')) is not None:
            discount = _decimal(
                sheet, cell('discount_percent'), columns['discount_percent'], False
            )
            if not 0 <= discount <= 100:
                raise _RowRefusedError(
                    'import_column_not_a_number',
                    column=columns['discount_percent'],
                    value=cell('discount_percent'),
                )
        if cell_text(cell('promised_date')) is not None:
            try:
                out.promised = sheet.date(
                    cell('promised_date'), columns['promised_date']
                )
            except ValueError as exc:
                raise _RowRefusedError(
                    'import_date_invalid',
                    column=columns['promised_date'],
                    value=cell('promised_date'),
                ) from exc
        out.line = OrderLineInput(
            quantity=quantity,
            unit_price=price,
            discount_percent=discount if discount is not None else Decimal('0'),
        )
    except ServiceRejectionError as exc:
        out.error = str(exc)
    return out


def _decimal(sheet: SheetColumns, raw: object, column: str, money: bool) -> Decimal:
    try:
        return sheet.number(raw, column, money=money)
    except ValueError as exc:
        raise _RowRefusedError(
            'import_column_not_a_number', column=column, value=raw
        ) from exc


async def import_orders(
    db: AsyncSession,
    org_id: UUID,
    user_id: UUID,
    content: bytes,
    filename: str,
    mapping: Mapping[str, object],
) -> OrderImportResult:
    """Make an order of each group of rows that reads whole; refuse the rest by row."""

    df = read_rows(content, filename)
    sheet = SheetColumns(df)
    columns = {name: str(mapping.get(name) or name) for name in FIELDS}
    known: dict[str, UUID | None] = {}

    groups: dict[tuple[str, str], _Group] = {}
    for position, (_, raw) in enumerate(df.iterrows(), start=1):
        cells: dict[str, object] = {str(key): value for key, value in raw.items()}
        row = _read_row(sheet, cells, columns, position)
        if row.error is None and row.line is not None:
            sku = cell_text(cells.get(columns['sku']))
            barcode = cell_text(cells.get(columns['barcode']))
            product_id = await _product(db, org_id, sku, barcode)
            if product_id is None:
                row.error = str(
                    _RowRefusedError(
                        'sales_import_product_not_found', value=sku or barcode or ''
                    )
                )
            row.line.product_template_id = product_id
        customer_id = (
            await _customer(db, org_id, row.customer, known) if row.customer else None
        )
        if row.error is None and customer_id is None and row.customer:
            row.error = str(
                _RowRefusedError('sales_import_customer_not_found', name=row.customer)
            )
        key = (str(customer_id or row.customer), row.reference or '')
        group = groups.setdefault(key, _Group(customer_id, key))
        group.rows.append(row)

    errors: list[dict[str, Any]] = []
    made: list[str] = []
    for group in groups.values():
        bad = [row for row in group.rows if row.error is not None]
        reasons: dict[int, str] = {row.number: row.error or '' for row in bad}
        if not bad and group.customer_id is not None:
            try:
                async with db.begin_nested():
                    order = await create_order(
                        db,
                        org_id,
                        user_id,
                        OrderCreate(
                            partner_id=group.customer_id,
                            customer_reference=group.rows[0].reference,
                            promised_date=group.rows[0].promised,
                            lines=[row.line for row in group.rows if row.line],
                        ),
                        origin='imported',
                        awaiting=True,
                    )
                await journal_order(
                    db, org_id, user_id, 'create', order, origin='imported'
                )
                made.append(order.number)
                continue
            except ServiceRejectionError as exc:
                reasons = {group.rows[0].number: str(exc)}
        first = min(reasons)
        for row in group.rows:
            errors.append(
                {
                    'row': row.number,
                    'error': reasons.get(
                        row.number,
                        str(_RowRefusedError('sales_import_order_skipped', row=first)),
                    ),
                }
            )
    errors.sort(key=lambda entry: entry['row'])
    counts: dict[str, int] = defaultdict(int)
    counts['refused'] = len(errors)
    return OrderImportResult(
        created=len(made),
        refused=counts['refused'],
        orders=made,
        errors=errors[:20],
        refused_file=refused_rows_file(df, errors, filename, sheet),
    )
