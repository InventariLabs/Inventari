"""Sales module registration."""

from __future__ import annotations

from app.core.contracts.events import (
    EventPayload,
    SalesOrderCancelledPayload,
    SalesOrderConfirmedPayload,
)
from app.core.module_sdk import ModuleContext, define_module
from app.core.public_api import core_api
from app.core.public_api.llm import LlmCapability
from app.modules.warehouse.warehouse_api import warehouse_api

from ._events import read_back_document
from ._reading import PHOTO_PURPOSE, TEXT_PURPOSE, photo_probe, text_probe
from ._work_items import list_work_items_async
from .events import SalesEvent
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


def _on_startup(context: ModuleContext) -> None:
    core_api.events.register_payload(
        SalesEvent.ORDER_CONFIRMED, SalesOrderConfirmedPayload
    )
    core_api.events.register_payload(
        SalesEvent.ORDER_CANCELLED, SalesOrderCancelledPayload
    )

    async def _read(payload: EventPayload) -> None:
        await read_back_document(payload, context)

    # By their wire names: the documents' events are the warehouse's contract.
    context.subscribe('document.completed', _read)
    context.subscribe('document.cancelled', _read)


module = define_module(router=router, on_startup_hook=_on_startup)
