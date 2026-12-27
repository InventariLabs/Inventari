"""Maker module — Bill of Materials, production runs and cost rollup."""

from typing import Any

from fastapi import APIRouter

from app.core.contracts.events import (
    BatchCancelledPayload,
    BatchFinishedPayload,
    BatchMovedPayload,
    BatchPortionAddedPayload,
    BatchStartedPayload,
)
from app.core.define_module import define_module
from app.core.module_sdk import ModuleContext
from app.core.public_api import core_api


def _get_router() -> APIRouter:
    from app.modules.maker.router import router

    return router


def _get_interceptors() -> list[Any]:
    from app.modules.maker.interceptors import ProductionOrderStorageGuard

    return [ProductionOrderStorageGuard()]


def _register_work_item_provider() -> None:
    """Put the production runs planned for the day into To do.

    Registered at import so the list does not depend on which organization
    started first; the warehouse module calls it only while this module is
    enabled for the organization asking.
    """
    from app.modules.maker.maker_api import maker_api
    from app.modules.warehouse.warehouse_api import warehouse_api

    warehouse_api.register_work_item_provider('maker', maker_api.list_work_items_async)


_register_work_item_provider()


def _register_typed_prices() -> None:
    """Let Core's estimate policy ask the prices typed on a product.

    The table is this module's; the order of the answers (layers, a
    supplier's quote, a typed price) is Core's.
    """
    from app.core.cost_estimates import register_typed_price_provider

    from .ingredient_prices import typed_rates_async

    register_typed_price_provider(typed_rates_async)


_register_typed_prices()


def _register_lot_trace_source() -> None:
    """Make a production run a hop in a batch's recall trace."""
    from app.core.module_sdk import register_lot_trace_source
    from app.modules.maker.lot_trace_source import ProductionLotTraceSource

    register_lot_trace_source(ProductionLotTraceSource())


_register_lot_trace_source()


def _register_work_in_progress() -> None:
    """Let Core's stock value count what a started run still holds."""
    from app.core.module_sdk import register_work_in_progress_provider

    from .work_in_progress import work_in_progress_value_async

    register_work_in_progress_provider(work_in_progress_value_async)


_register_work_in_progress()


def _register_product_merge() -> None:
    """Settle recipes, runs and label facts when two products become one."""
    from app.core.module_sdk import register_product_merge

    from .product_merge import settle_product_merge_async

    register_product_merge('maker', settle_product_merge_async)


_register_product_merge()


def _register_contributions() -> None:
    """Let ``/uploads/`` serve a run's files to its own organization."""
    from typing import cast

    from app.core.module_sdk import BaseContribution, contribution_registry

    from .resolvers import ProductionAttachmentResolver

    contribution_registry.register(
        'upload_path_resolvers',
        cast(BaseContribution, ProductionAttachmentResolver()),
    )


def register_event_payloads() -> None:
    """Declare this module's event payload contracts, each with its description."""
    core_api.events.register_payload(
        'maker.batch_started', BatchStartedPayload, 'event.maker.batch_started'
    )
    core_api.events.register_payload(
        'maker.portion_added', BatchPortionAddedPayload, 'event.maker.portion_added'
    )
    core_api.events.register_payload(
        'maker.batch_finished', BatchFinishedPayload, 'event.maker.batch_finished'
    )
    core_api.events.register_payload(
        'maker.batch_moved', BatchMovedPayload, 'event.maker.batch_moved'
    )
    core_api.events.register_payload(
        'maker.batch_cancelled', BatchCancelledPayload, 'event.maker.batch_cancelled'
    )


def _on_startup(_context: ModuleContext) -> None:
    """Make the run's events known to the registry, so add-ons can listen."""
    register_event_payloads()


module = define_module(
    router_factory=_get_router,
    interceptors=_get_interceptors(),
    register_contributions_hook=_register_contributions,
    on_startup_hook=_on_startup,
    consumes_stock_quant=True,
)
