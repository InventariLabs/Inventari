"""Sales module registration."""

from __future__ import annotations

from app.core.contracts.events import (
    EventPayload,
    SalesOrderCancelledPayload,
    SalesOrderConfirmedPayload,
)
from app.core.module_sdk import (
    ModuleContext,
    define_module,
    register_api_key_scope,
)
from app.core.public_api import core_api
from app.core.public_api.llm import LlmCapability
from app.modules.warehouse.warehouse_api import warehouse_api

from ._events import SOURCE_EVENTS, read_back_document, source_reader
from ._reading import PHOTO_PURPOSE, TEXT_PURPOSE, photo_probe, text_probe
from ._settlement import book_settlement
from ._work_items import list_work_items_async
from .events import SalesEvent, SalesInvoiceReadyPayload
from .router import router


def _register_work_item_provider() -> None:
    """Put the orders that have no WZ yet, and so nobody's work, into To do.

    Registered at import, like the other cross-module providers; the warehouse calls it
    only while this module is enabled for the organization asking.
    """
    warehouse_api.register_work_item_provider('sales', list_work_items_async)


def _register_line_remainder_owner() -> None:
    """Keep what a WZ did not ship on the order, not on a backorder.

    A WZ line that names an order line is shipped against that order, which still owes the
    rest: it offers it for the next WZ itself.
    """
    warehouse_api.register_line_remainder_owner(
        'sales', lambda line: bool((line.meta_data or {}).get('sales'))
    )


# Drafting an order from a message: the organization binds a connection to each
# kind of input in the AI settings, and a kind with none is not offered.
core_api.llm.register_purpose(
    key=TEXT_PURPOSE,
    capability=LlmCapability.TEXT,
    label_key='sales:ai.textPurposeLabel',
    description_key='sales:ai.textPurposeDesc',
    owner_module='sales',
    probe=text_probe,
)
core_api.llm.register_purpose(
    key=PHOTO_PURPOSE,
    capability=LlmCapability.VISION,
    label_key='sales:ai.photoPurposeLabel',
    description_key='sales:ai.photoPurposeDesc',
    owner_module='sales',
    probe=photo_probe,
)

_register_work_item_provider()
_register_line_remainder_owner()
# A settlement with a partner is an order here: the warehouse hands it over
# while this module is enabled for the organization asking.
warehouse_api.register_partner_settlement_booker('sales', book_settlement)

# A key issued for invoicing (the automation tool that makes the invoices) reaches
# the invoice records and nothing else. Registered at import: authentication runs
# on the very first request.
register_api_key_scope('sales_invoicing', ('sales:invoicing',))


def register_event_payloads() -> None:
    """Declare the sales events and their payload shapes (also used by the tests)."""
    core_api.events.register_payload(
        SalesEvent.ORDER_CONFIRMED,
        SalesOrderConfirmedPayload,
        'event.sales_order.confirmed',
    )
    core_api.events.register_payload(
        SalesEvent.ORDER_CANCELLED,
        SalesOrderCancelledPayload,
        'event.sales_order.cancelled',
    )
    core_api.events.register_payload(
        'sales.invoice_ready', SalesInvoiceReadyPayload, 'event.sales.invoice_ready'
    )


def _on_startup(context: ModuleContext) -> None:
    register_event_payloads()

    async def _read(payload: EventPayload) -> None:
        await read_back_document(payload, context)

    # By their wire names: the documents' events are the warehouse's contract.
    context.subscribe('document.completed', _read)
    context.subscribe('document.cancelled', _read)
    for event in SOURCE_EVENTS:
        context.subscribe(event, source_reader(event, context))


module = define_module(router=router, on_startup_hook=_on_startup)
