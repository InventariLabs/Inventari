"""Domain events published by the sales module.

Other modules subscribe by the plain string values: the event name is the contract, not
this code.
"""

from enum import StrEnum

from app.core.contracts.events import TenantEventPayload


class SalesEvent(StrEnum):
    ORDER_CONFIRMED = 'sales_order.confirmed'
    ORDER_CANCELLED = 'sales_order.cancelled'
    INVOICE_READY = 'sales.invoice_ready'


class SalesInvoiceReadyPayload(TenantEventPayload):
    """A shipment's invoice record is ready: read it by its id and invoice it."""

    record_id: str
    order_id: str
    order_number: str
