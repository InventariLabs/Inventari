"""Sales module registration."""

from __future__ import annotations

from typing import Any

from app.core.module_sdk import ModuleContext, define_module

from ._events import read_back_document
from .router import router


def _register_work_item_provider() -> None:
    """Put the orders that have no WZ yet, and so nobody's work, into To do.

    Registered at import, like the other cross-module providers; the warehouse calls it
    only while this module is enabled for the organization asking.
    """
    from app.modules.warehouse.warehouse_api import warehouse_api

    from ._work_items import list_work_items_async

    warehouse_api.register_work_item_provider('sales', list_work_items_async)


def _register_line_remainder_owner() -> None:
    """Keep what a WZ did not ship on the order, not on a backorder.

    A WZ line that names an order line is shipped against that order, which still owes the
    rest: it offers it for the next WZ itself.
    """
    from app.modules.warehouse.warehouse_api import warehouse_api

    warehouse_api.register_line_remainder_owner(
        'sales', lambda line: bool((line.meta_data or {}).get('sales'))
    )


_register_work_item_provider()
_register_line_remainder_owner()


def _on_startup(context: ModuleContext) -> None:
    from app.core.contracts.events import (
        SalesOrderCancelledPayload,
        SalesOrderConfirmedPayload,
    )
    from app.core.public_api import core_api

    from .events import SalesEvent

    core_api.events.register_payload(
        SalesEvent.ORDER_CONFIRMED, SalesOrderConfirmedPayload
    )
    core_api.events.register_payload(
        SalesEvent.ORDER_CANCELLED, SalesOrderCancelledPayload
    )

    async def _read(payload: Any) -> None:
        await read_back_document(payload, context)

    # By their wire names: the documents' events are the warehouse's contract.
    context.subscribe('document.completed', _read)
    context.subscribe('document.cancelled', _read)


module = define_module(router=router, on_startup_hook=_on_startup)
