"""Sales module registration."""

from __future__ import annotations

from datetime import timedelta
from importlib.util import find_spec

from app.core.contracts.events import (
    EventPayload,
    SalesOrderCancelledPayload,
    SalesOrderConfirmedPayload,
)
from app.core.module_sdk import (
    ModuleContext,
    define_module,
    get_logger,
    register_api_key_scope,
)
from app.core.public_api import core_api
from app.core.public_api.llm import LlmCapability
from app.modules.warehouse.warehouse_api import warehouse_api

from ._events import (
    DOCUMENT_EVENTS,
    SOURCE_EVENTS,
    read_back_document,
    read_returned_document,
    source_reader,
)
from ._reading import PHOTO_PURPOSE, TEXT_PURPOSE, photo_probe, text_probe
from ._settlement import book_settlement, settlement_terms
from ._standing import coming_demand, due_standing_ids, write_due_order
from ._work_items import list_work_items_async
from .events import SalesEvent, SalesInvoiceReadyPayload
from .router import router

# Production is optional: a tree without it still loads this module.
if find_spec('app.modules.maker') is not None:
    from app.modules.maker.maker_api import maker_api

logger = get_logger(__name__)

#: How often the due standing orders are written.
STANDING_INTERVAL = timedelta(hours=1)


def _register_demand_provider() -> None:
    """Show production planning what standing orders will ask for.

    Registered at import; production asks only while this module is enabled for the
    organization, and a tree without production has nothing to tell.
    """

    if find_spec('app.modules.maker') is not None:
        maker_api.register_demand_provider('sales', coming_demand)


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
_register_demand_provider()
# A settlement with a partner is an order here: the warehouse hands it over
# while this module is enabled for the organization asking.
warehouse_api.register_partner_settlement_booker('sales', book_settlement)
warehouse_api.register_partner_settlement_terms('sales', settlement_terms)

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


async def _write_due_orders(context: ModuleContext) -> None:
    """One scheduled pass: every organization with the module on, one commit per order."""

    async with context.global_session() as db:
        organizations = await core_api.organizations.list_all_async(db)
        enabled = [
            organization.id
            for organization in organizations
            if await core_api.organizations.is_module_enabled_async(
                db, organization.id, 'sales'
            )
        ]
    for org_id in enabled:
        async with context.tenant_session(org_id) as session:
            due = await due_standing_ids(session.raw_session, org_id)
        for standing_id in due:
            try:
                async with context.tenant_session(org_id) as session:
                    await write_due_order(session.raw_session, org_id, standing_id)
                    await session.commit()
                    await core_api.events.flush_pending_async(session.raw_session)
            except Exception:  # one order must not stop the others
                logger.exception('[sales] standing order %s failed', standing_id)


def _on_startup(context: ModuleContext) -> None:
    register_event_payloads()

    async def _returned(payload: EventPayload) -> None:
        await read_returned_document(payload, context)

    context.subscribe('document.returned', _returned)
    core_api.scheduler.register_task(
        'standing_orders',
        STANDING_INTERVAL,
        lambda: _write_due_orders(context),
        module_name='sales',
    )

    async def _read(payload: EventPayload) -> None:
        await read_back_document(payload, context)

    # By their wire names: the documents' events are the warehouse's contract.
    for event in DOCUMENT_EVENTS:
        context.subscribe(event, _read)
    for event in SOURCE_EVENTS:
        context.subscribe(event, source_reader(event, context))


module = define_module(router=router, on_startup_hook=_on_startup)
