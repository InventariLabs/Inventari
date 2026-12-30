"""The invoice record: what a shipment makes ready to invoice, and what became of it.

Inventari issues no invoice; the person's invoicing program does. Each completed WZ of
an order gets a record from the order's own lines and prices; only the shipped
quantities come from the WZ, whose lines lack the services. The record is frozen, but
for goods that come back while nobody has invoiced it. It leaves as a copy, CSV or
JSON, through the ``sales.invoice_ready`` event or the API, and every route reports
back through ``report_outcome``.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from typing import Literal, Protocol, TypedDict
from uuid import UUID

from sqlalchemy import ColumnElement, SQLColumnExpression, and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.cursor import KeysetCursor
from app.core.keyset import read_page_after
from app.core.module_sdk import (
    ConflictRejectionError,
    EntityNotFoundError,
    ServiceRejectionError,
    rows_to_csv,
)
from app.core.public_api import core_api
from app.modules.warehouse.schemas import DocumentLineStateDTO
from app.modules.warehouse.warehouse_api import warehouse_api

from ._state import services_billed
from .events import SalesEvent, SalesInvoiceReadyPayload
from .models import SalesInvoiceRecord, SalesOrder, SalesOrderLine
from .schemas import (
    INVOICE_SHAPE_VERSION,
    InvoiceCustomer,
    InvoiceLine,
    InvoiceOutcomeIn,
    InvoiceRecordData,
    InvoiceRecordOut,
)

ZERO = Decimal('0')
#: States a person's typed number settles: nothing has answered for them yet.
OPEN_STATES = ('ready', 'sent', 'failed')
#: States in which no invoicing program holds the record and no invoice stands for it:
#: there it still follows what comes back of its shipment.
FOLLOWS_RETURNS = ('ready', 'failed')
#: States that carry an invoice's number; only reopening lets another replace it.
INVOICED_STATES = ('invoiced', 'settled')

CSV_COLUMNS = (
    'order_number',
    'customer_order_number',
    'shipment',
    'shipment_date',
    'payment_terms_days',
    'currency',
    'exchange_rate',
    'customer_name',
    'customer_tax_id',
    'customer_email',
    'customer_street',
    'customer_postal_code',
    'customer_city',
    'customer_country',
    'customer_private_person',
    'delivery_address',
    'line',
    'product_code',
    'description',
    'is_service',
    'quantity',
    'unit',
    'unit_price_net',
    'tax_rate_percent',
    'tax_zero_reason',
    'line_net',
    'line_tax',
    'line_gross',
)


class PartnerFacts(Protocol):
    """What a record takes of a partner."""

    @property
    def name(self) -> str: ...
    @property
    def tax_id(self) -> str | None: ...
    @property
    def email(self) -> str | None: ...
    @property
    def address(self) -> Mapping[str, str | None] | None: ...
    @property
    def is_consumer(self) -> bool: ...


@dataclass(frozen=True)
class Shipment:
    """The WZ a record stands for; empty for services billed with no shipment."""

    document_id: UUID | None
    number: str | None
    shipped_on: date


def _customer(
    partner: PartnerFacts | None, delivery_address: str | None
) -> InvoiceCustomer:
    address = (partner.address or {}) if partner else {}
    return InvoiceCustomer(
        name=partner.name if partner else None,
        tax_id=partner.tax_id if partner else None,
        email=partner.email if partner else None,
        street=address.get('street') or None,
        postal_code=address.get('postal_code') or None,
        city=address.get('city') or None,
        country=address.get('country') or None,
        is_private_person=bool(partner and partner.is_consumer),
        delivery_address=delivery_address,
    )


def build_record(
    order: SalesOrder,
    quantities: Sequence[tuple[SalesOrderLine, Decimal]],
    *,
    partner: PartnerFacts | None,
    codes: Mapping[UUID, str | None],
    units: Mapping[UUID, str | None],
    currency: str | None,
    shipment: Shipment,
) -> InvoiceRecordData:
    """The record of these quantities of these order lines, at the order's prices."""

    lines: list[InvoiceLine] = []
    for line, quantity in quantities:
        unit_price = line.unit_price if line.unit_price is not None else ZERO
        amounts = warehouse_api.line_amounts(quantity, unit_price, line.tax_rate)
        rate = line.tax_rate if line.tax_rate is not None else ZERO
        product = line.product_template_id
        lines.append(
            InvoiceLine(
                order_line_id=line.id,
                line_number=line.line_number,
                shipment=shipment.number,
                is_service=not line.is_stock,
                product_code=codes.get(product) if product else None,
                name=line.name,
                quantity=quantity,
                unit=units.get(product) if product else None,
                unit_price_net=unit_price,
                tax_rate_percent=rate,
                tax_zero_reason=None
                if rate
                else ('not_charged' if line.tax_rate is None else 'zero_rate'),
                net=amounts.net or ZERO,
                tax=amounts.tax or ZERO,
                gross=amounts.gross or ZERO,
            )
        )
    return InvoiceRecordData(
        version=INVOICE_SHAPE_VERSION,
        order_number=order.number,
        customer_order_number=order.customer_reference,
        shipment=shipment.number,
        shipment_document_id=shipment.document_id,
        shipment_date=shipment.shipped_on,
        currency=currency,
        exchange_rate=order.exchange_rate,
        payment_terms_days=order.payment_terms_days,
        customer=_customer(partner, order.delivery_address),
        lines=lines,
        total_net=sum((ln.net for ln in lines), ZERO),
        total_tax=sum((ln.tax for ln in lines), ZERO),
        total_gross=sum((ln.gross for ln in lines), ZERO),
    )


async def order_records(
    db: AsyncSession, order: SalesOrder, *, for_update: bool = False
) -> list[SalesInvoiceRecord]:
    """The order's records, oldest first."""

    statement = (
        select(SalesInvoiceRecord)
        .where(
            SalesInvoiceRecord.organization_id == order.organization_id,
            SalesInvoiceRecord.order_id == order.id,
        )
        .order_by(SalesInvoiceRecord.created_at, SalesInvoiceRecord.id)
        .execution_options(populate_existing=True)
    )
    if for_update:
        statement = statement.with_for_update()
    return list((await db.scalars(statement)).all())


def _unbilled_services(
    order: SalesOrder, records: Sequence[SalesInvoiceRecord]
) -> list[tuple[SalesOrderLine, Decimal]]:
    billed = {
        line['order_line_id'] for record in records for line in record.data['lines']
    }
    return [
        (line, line.quantity)
        for line in order.lines
        if not line.is_stock and str(line.id) not in billed
    ]


async def _announce(db: AsyncSession, record: SalesInvoiceRecord) -> None:
    await core_api.events.emit_transactional_async(
        db,
        SalesEvent.INVOICE_READY,
        SalesInvoiceReadyPayload(
            organization_id=str(record.organization_id),
            record_id=str(record.id),
            order_id=str(record.order_id),
            order_number=record.data['order_number'],
        ),
    )


async def _write(
    db: AsyncSession,
    order: SalesOrder,
    records: list[SalesInvoiceRecord],
    quantities: list[tuple[SalesOrderLine, Decimal]],
    shipment: Shipment,
) -> None:
    """Freeze one record and announce it.

    A number typed on the order before its first record means the person has already
    invoiced it: that record is born settled and is not announced.
    """

    org_id = order.organization_id
    partner = (
        await core_api.partners.get_async(db, org_id, order.partner_id)
        if order.partner_id
        else None
    )
    product_ids = [
        line.product_template_id for line, _ in quantities if line.product_template_id
    ]
    products = await core_api.product_templates.get_many_async(db, org_id, product_ids)
    named = await core_api.product_templates.names_and_units_async(
        db, org_id, product_ids
    )
    org = await core_api.organizations.get_async(db, org_id)
    data = build_record(
        order,
        quantities,
        partner=partner,
        codes={key: p.sku or p.barcode for key, p in products.items()},
        units={key: unit for key, (_, unit) in named.items()},
        currency=order.currency or (org.currency if org else None),
        shipment=shipment,
    )
    typed = order.external_invoice_number if not records else None
    record = SalesInvoiceRecord(
        organization_id=org_id,
        order_id=order.id,
        document_id=shipment.document_id,
        data=data.model_dump(mode='json'),
        state='settled' if typed else 'ready',
        invoice_number=typed,
    )
    order.invoice_records.append(record)
    db.add(record)
    await db.flush()
    records.append(record)
    if record.state == 'ready':
        await _announce(db, record)


def _order_line_key(row: DocumentLineStateDTO) -> str:
    return str((row.meta_data.get('sales') or {}).get('order_line_id'))


def _kept_by_shipment(
    rows: Sequence[DocumentLineStateDTO],
) -> dict[UUID, dict[str, Decimal]]:
    """What the customer keeps of each completed WZ, by order line.

    What it shipped, less what completed returns brought back from it.
    """

    shipped_on = {row.id: row.document_id for row in rows}
    kept: dict[UUID, dict[str, Decimal]] = {}
    for row in rows:
        if row.document_status != 'COMPLETED':
            continue
        if row.returns_line_id is None:
            document_id, quantity = row.document_id, row.done_quantity
        elif row.returns_line_id in shipped_on:
            document_id = shipped_on[row.returns_line_id]
            quantity = -row.done_quantity
        else:
            continue
        lines = kept.setdefault(document_id, {})
        key = _order_line_key(row)
        lines[key] = lines.get(key, ZERO) + quantity
    return kept


def _with_quantities(
    data: InvoiceRecordData, kept: Mapping[str, Decimal]
) -> InvoiceRecordData:
    """The record with the kept quantities of its goods, at its own prices."""

    lines: list[InvoiceLine] = []
    for line in data.lines:
        quantity = kept.get(str(line.order_line_id))
        if line.is_service or quantity is None or quantity == line.quantity:
            lines.append(line)
        elif quantity > ZERO:
            amounts = warehouse_api.line_amounts(
                quantity, line.unit_price_net, line.tax_rate_percent
            )
            lines.append(
                line.model_copy(
                    update={
                        'quantity': quantity,
                        'net': amounts.net or ZERO,
                        'tax': amounts.tax or ZERO,
                        'gross': amounts.gross or ZERO,
                    }
                )
            )
    return data.model_copy(
        update={
            'lines': lines,
            'total_net': sum((ln.net for ln in lines), ZERO),
            'total_tax': sum((ln.tax for ln in lines), ZERO),
            'total_gross': sum((ln.gross for ln in lines), ZERO),
        }
    )


async def follow_returns(
    db: AsyncSession, order: SalesOrder, rows: Sequence[DocumentLineStateDTO]
) -> None:
    """Take returned goods off the records nobody has invoiced.

    Called under the order's lock with the lines of its documents. A record left with
    nothing to invoice is removed.
    """

    kept = _kept_by_shipment(rows)
    for record in await order_records(db, order, for_update=True):
        if record.state not in FOLLOWS_RETURNS or record.document_id not in kept:
            continue
        data = InvoiceRecordData.model_validate(record.data)
        now = _with_quantities(data, kept[record.document_id])
        if now == data:
            continue
        record.data = now.model_dump(mode='json')
        if not now.lines:
            if record in order.invoice_records:
                order.invoice_records.remove(record)
            await db.delete(record)
    await db.flush()


async def write_shipment_records(
    db: AsyncSession, order: SalesOrder, rows: Sequence[DocumentLineStateDTO]
) -> None:
    """A record for every completed WZ of the order that has none yet.

    Called under the order's lock with the lines of its WZs. A WZ whose goods all came
    back gets none. Services not billed yet go with the first record written after they
    were added.
    """

    records = await order_records(db, order)
    recorded = {record.document_id for record in records}
    lines = {str(line.id): line for line in order.lines}
    kept = _kept_by_shipment(rows)
    shipped: dict[tuple[datetime, UUID], dict[str, Decimal]] = {}
    for row in rows:
        key = _order_line_key(row)
        if (
            row.document_status != 'COMPLETED'
            or row.returns_line_id is not None
            or row.document_completed_at is None
            or row.document_id in recorded
            or key not in lines
            or kept[row.document_id][key] <= ZERO
        ):
            continue
        document = shipped.setdefault((row.document_completed_at, row.document_id), {})
        document[key] = kept[row.document_id][key]
    if not shipped:
        return
    zone = await core_api.organizations.timezone_async(db, order.organization_id)
    for (completed_at, document_id), done in sorted(shipped.items()):
        state = await warehouse_api.get_document_state_async(
            db, order.organization_id, document_id
        )
        goods = sorted(
            ((lines[key], quantity) for key, quantity in done.items()),
            key=lambda entry: entry[0].line_number,
        )
        await _write(
            db,
            order,
            records,
            goods + _unbilled_services(order, records),
            Shipment(
                document_id=document_id,
                number=state.number if state else None,
                shipped_on=completed_at.astimezone(zone).date(),
            ),
        )


async def write_services_record(db: AsyncSession, order: SalesOrder) -> None:
    """Bill what no shipment will carry, when the order ends and owes its services."""

    if not services_billed(order):
        return
    records = await order_records(db, order)
    services = _unbilled_services(order, records)
    if not services:
        return
    today = await core_api.organizations.today_async(db, order.organization_id)
    await _write(
        db,
        order,
        records,
        services,
        Shipment(document_id=None, number=None, shipped_on=today),
    )


def _plain_copy(data: InvoiceRecordData) -> str:
    """The copy for the clipboard: the customer, then a row per line."""

    shown = data.model_dump(mode='json')
    head = [
        f'{data.order_number}  {data.customer_order_number or ""}'.strip(),
        f'{data.shipment or ""}  {data.shipment_date}'.strip(),
        *[f'{key}: {value}' for key, value in shown['customer'].items() if value],
        '',
    ]
    rows = [
        '\t'.join(
            str(line[key] or '')
            for key in (
                'name',
                'quantity',
                'unit',
                'unit_price_net',
                'tax_rate_percent',
                'net',
            )
        )
        for line in shown['lines']
    ]
    total = (
        f'net {shown["total_net"]}  gross {shown["total_gross"]} {data.currency or ""}'
    )
    return '\n'.join([*head, *rows, '', total.strip()])


def record_csv(data: InvoiceRecordData) -> str:
    """One row per line, the record's own facts repeated on each.

    An invoicing program reads it, so its form is the same in every language.
    """

    shown = data.model_dump(mode='json')
    customer = shown['customer']
    head = [
        shown['order_number'],
        shown['customer_order_number'],
        shown['shipment'],
        shown['shipment_date'],
        shown['payment_terms_days'],
        shown['currency'],
        shown['exchange_rate'],
        customer['name'],
        customer['tax_id'],
        customer['email'],
        customer['street'],
        customer['postal_code'],
        customer['city'],
        customer['country'],
        'true' if customer['is_private_person'] else 'false',
        customer['delivery_address'],
    ]
    return rows_to_csv(
        CSV_COLUMNS,
        [
            [
                *head,
                line['line_number'],
                line['product_code'],
                line['name'],
                'true' if line['is_service'] else 'false',
                line['quantity'],
                line['unit'],
                line['unit_price_net'],
                line['tax_rate_percent'],
                line['tax_zero_reason'],
                line['net'],
                line['tax'],
                line['gross'],
            ]
            for line in shown['lines']
        ],
    )


def record_out(record: SalesInvoiceRecord) -> InvoiceRecordOut:
    data = InvoiceRecordData.model_validate(record.data)
    return InvoiceRecordOut.model_validate(
        {
            'id': record.id,
            'order_id': record.order_id,
            'state': record.state,
            'invoice_number': record.invoice_number,
            'invoice_url': record.invoice_url,
            'invoice_id': record.invoice_id,
            'failure_reason': record.failure_reason,
            'retry_may_help': record.retry_may_help,
            'created_at': record.created_at,
            'updated_at': record.updated_at,
            'record': data,
            'text': _plain_copy(data),
        }
    )


async def load_record(
    db: AsyncSession, org_id: UUID, record_id: UUID, *, for_update: bool = False
) -> SalesInvoiceRecord:
    statement = (
        select(SalesInvoiceRecord)
        .where(
            SalesInvoiceRecord.organization_id == org_id,
            SalesInvoiceRecord.id == record_id,
        )
        .execution_options(populate_existing=True)
    )
    if for_update:
        statement = statement.with_for_update()
    record = await db.scalar(statement)
    if record is None:
        raise EntityNotFoundError('sales_invoice_record')
    return record


def _still_to_invoice() -> ColumnElement[bool]:
    """Ready, or failed with a retry that may help."""

    return or_(
        SalesInvoiceRecord.state == 'ready',
        and_(
            SalesInvoiceRecord.state == 'failed',
            SalesInvoiceRecord.retry_may_help.is_(True),
        ),
    )


async def list_to_invoice(
    db: AsyncSession,
    org_id: UUID,
    *,
    limit: int,
    after: KeysetCursor | None,
    known_total: int | None,
) -> tuple[list[SalesInvoiceRecord], int]:
    """A page of the records still to invoice, newest first."""

    conditions = [SalesInvoiceRecord.organization_id == org_id, _still_to_invoice()]
    total = (
        known_total
        if known_total is not None
        else await db.scalar(
            select(func.count()).select_from(SalesInvoiceRecord).where(*conditions)
        )
    )

    async def read(
        extra: Sequence[ColumnElement[bool]],
        order: Sequence[SQLColumnExpression[datetime] | SQLColumnExpression[UUID]],
        size: int,
    ) -> list[SalesInvoiceRecord]:
        rows = await db.scalars(
            select(SalesInvoiceRecord)
            .where(*conditions, *extra)
            .order_by(*order)
            .limit(size)
        )
        return list(rows.all())

    if after is None:
        page = await read(
            [], [SalesInvoiceRecord.created_at.desc(), SalesInvoiceRecord.id], limit
        )
    else:
        page = await read_page_after(
            read,
            moment=SalesInvoiceRecord.created_at,
            row_id=SalesInvoiceRecord.id,
            after=(after.sort_value, after.row_id),
            limit=limit,
        )
    return page, int(total or 0)


async def failed_records(
    db: AsyncSession, org_id: UUID, limit: int
) -> list[SalesInvoiceRecord]:
    """The failures no retry will fix, which wait for a person."""

    rows = await db.scalars(
        select(SalesInvoiceRecord)
        .where(
            SalesInvoiceRecord.organization_id == org_id,
            SalesInvoiceRecord.state == 'failed',
            SalesInvoiceRecord.retry_may_help.is_not(True),
        )
        .order_by(SalesInvoiceRecord.updated_at, SalesInvoiceRecord.id)
        .limit(limit)
    )
    return list(rows.all())


class _Answer(TypedDict):
    """The columns of a record that a report sets."""

    state: Literal['sent', 'invoiced', 'failed', 'settled']
    invoice_number: str | None
    invoice_url: str | None
    invoice_id: str | None
    failure_reason: str | None
    retry_may_help: bool | None


def _answer(data: InvoiceOutcomeIn) -> _Answer:
    """The columns a report sets; a missing number or reason is refused."""

    answer: _Answer = {
        'state': data.outcome,
        'invoice_number': None,
        'invoice_url': None,
        'invoice_id': None,
        'failure_reason': None,
        'retry_may_help': None,
    }
    if data.outcome in INVOICED_STATES:
        number = (data.invoice_number or '').strip()
        if not number:
            raise ServiceRejectionError('sales_invoice_number_required')
        answer['invoice_number'] = number
        answer['invoice_url'] = data.invoice_url
        answer['invoice_id'] = data.invoice_id
    elif data.outcome == 'failed':
        reason = (data.reason or '').strip()
        if not reason:
            raise ServiceRejectionError('sales_invoice_reason_required')
        answer['failure_reason'] = reason
        answer['retry_may_help'] = data.retry_may_help
    return answer


async def report_outcome(
    db: AsyncSession, org_id: UUID, record_id: UUID, data: InvoiceOutcomeIn
) -> tuple[SalesInvoiceRecord, bool]:
    """Take one report; the record and whether it changed anything.

    A repeated report changes nothing. A record that carries a number refuses any other
    report until it is reopened, so a replayed or second run cannot replace the number.
    """

    answer = _answer(data)
    record = await load_record(db, org_id, record_id, for_update=True)
    if record.state in INVOICED_STATES:
        if answer['invoice_number'] == record.invoice_number:
            return record, False
        raise ConflictRejectionError(
            'sales_invoice_already_invoiced', number=record.invoice_number
        )
    if all(getattr(record, column) == value for column, value in answer.items()):
        return record, False
    for column, value in answer.items():
        setattr(record, column, value)
    await db.flush()
    return record, True


async def reopen(
    db: AsyncSession, org_id: UUID, record_id: UUID
) -> tuple[SalesInvoiceRecord, bool]:
    """Make the record ready again and announce it, forgetting what was answered."""

    record = await load_record(db, org_id, record_id, for_update=True)
    if record.state == 'ready':
        return record, False
    record.state = 'ready'
    record.invoice_number = record.invoice_url = record.invoice_id = None
    record.failure_reason = record.retry_may_help = None
    await db.flush()
    await _announce(db, record)
    return record, True


async def settle_open_records(db: AsyncSession, order: SalesOrder, number: str) -> None:
    """A number typed on the order settles every record nothing has answered for."""

    for record in await order_records(db, order, for_update=True):
        if record.state in OPEN_STATES:
            record.state = 'settled'
            record.invoice_number = number
            record.invoice_url = record.invoice_id = None
            record.failure_reason = record.retry_may_help = None
    await db.flush()
