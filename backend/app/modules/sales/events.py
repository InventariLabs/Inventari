"""Domain events published by the sales module.

Cross-module subscribers use the plain string values: an event name is a contract,
another module's code is not.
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
