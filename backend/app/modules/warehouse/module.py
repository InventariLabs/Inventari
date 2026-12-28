import importlib.util
from typing import Any
from uuid import UUID

from app.core.context import ModuleContext
from app.core.define_module import define_module
from app.core.module_sdk import register_away_goods, register_product_merge

from ._away_goods import away_goods_async
from ._over_receipt import migrate_ceiling_setting
from .home_shelf_service import keep_one_home_async


def _register_period_guard() -> None:
    """Register the inventory period guard in the Core registry.

    Core calls it through ``core_api.periods`` and never imports this module. At
    import: the registry imports every module package at startup.
    """
    from app.core.period_guard import register_period_guard
    from app.modules.warehouse.inventory_period_service import (
        check_stock_change_period_open_async,
    )

    register_period_guard(check_stock_change_period_open_async)


_register_period_guard()


def _register_lot_trace_source() -> None:
    """Name the documents a batch crossed in, for its recall trace.

    Core's trace must not read the documents table. Registered at import.
    """
    from app.core.module_sdk import register_lot_trace_source
    from app.modules.warehouse.lot_trace_source import DocumentLotTraceSource

    register_lot_trace_source(DocumentLotTraceSource())


_register_lot_trace_source()


def _register_held_back_locations() -> None:
    """Name the receiving areas and the quarantine location to Core.

    Core asks where goods are not kept (a production run's output, stock added by
    hand) and must not read the document profile. Registered at import.
    """
    from app.core.module_sdk import register_held_back_locations
    from app.modules.warehouse.home_shelf_service import held_back_locations_async

    register_held_back_locations('warehouse', held_back_locations_async)


_register_held_back_locations()


# Keep one home shelf when two products become one.
register_product_merge('warehouse', keep_one_home_async)


# Tell Core what documents have picked or hold on a shelf, for a count of it.
register_away_goods('warehouse', away_goods_async)


def _approvals_installed() -> bool:
    """Whether the approvals package ships with this installation.

    An optional companion: the warehouse loads, confirms and posts without it.
    """
    return importlib.util.find_spec('app.modules.approvals') is not None


def _register_approval_target_summaries() -> None:
    """Describe a document to the approvals queue.

    Each consumer claims its own target type; an unclaimed one shows as a bare
    id. Registered by what the installation ships, not by which organization has
    the module switched on.
    """
    from app.modules.approvals.approvals_api import approvals_api
    from app.modules.warehouse.warehouse_api import warehouse_api

    approvals_api.register_target_summary_provider(
        'document', warehouse_api.get_target_summaries_by_ids_async
    )


def _register_approval_scope_provider() -> None:
    """Tell the approvals screen what a document workflow would hold.

    The profile decides what waits, and the screen has to say so before an
    administrator switches a workflow on.
    """
    from app.modules.approvals.approvals_api import approvals_api
    from app.modules.warehouse._approval_scope import describe_document_approval_scope

    approvals_api.register_target_scope_provider(
        'document', describe_document_approval_scope
    )


# The gate and what a decision does are the approvals module's: it registers a
# pre-post check (``warehouse_api``) and acts through its hold on the document.
if _approvals_installed():
    _register_approval_target_summaries()
    _register_approval_scope_provider()


def _get_router() -> Any:
    from fastapi import APIRouter

    from app.modules.warehouse._requests_router import router as requests_router
    from app.modules.warehouse.router import router

    # Side by side: the module's router asks read or write of all it holds, and
    # somebody who may only ask for goods has neither.
    both = APIRouter()
    both.include_router(router)
    both.include_router(requests_router)
    return both


def register_event_payloads(context: ModuleContext | None = None) -> None:
    """Declare this module's event payload contracts.

    The claims are no-ops while the core table still lists these classes; they
    keep the catalogue and the runtime registry agreed on the owner.
    """
    from app.core.contracts.events import (
        DocumentCancelledPayload,
        DocumentCompletedPayload,
        DocumentConfirmedPayload,
        DocumentReturnedPayload,
        DocumentShippedPayload,
    )
    from app.core.public_api import core_api

    for name, model in (
        ('document.confirmed', DocumentConfirmedPayload),
        ('document.completed', DocumentCompletedPayload),
        ('document.cancelled', DocumentCancelledPayload),
        ('document.shipped', DocumentShippedPayload),
        ('document.returned', DocumentReturnedPayload),
    ):
        core_api.events.register_payload(name, model, f'event.{name}')


async def _seed_default_profile(context: ModuleContext) -> None:
    if context.organization_id:
        from app.modules.warehouse.document_profile_service import (
            create_default_profile,
        )

        await create_default_profile(context._db, UUID(str(context.organization_id)))


def _purge_blocker_interceptor() -> Any:
    """The warehouse module's purge veto, attached through ``interceptors=``."""
    from app.modules.warehouse.interceptors import DocumentsPurgeBlocker

    return DocumentsPurgeBlocker()


def _register_scan_provider() -> None:
    """Resolve document numbers printed on PDFs when a printout is scanned.

    Priority 30: after labels (20), before OFF (50) and the barcode fallback
    (100). It claims broadly; a miss on (org, number) falls through.
    """
    from app.core.scan_registry import scan_registry

    from ._document_scan_provider import DocumentScanProvider

    scan_registry.register(DocumentScanProvider(), priority=30)


#: The organization's settings of this module; ``_over_receipt`` reads the two
#: percentages, ``_wms_session_release`` the idle minutes.
DOCUMENTS_SETTINGS_SCHEMA: dict[str, Any] = {
    'type': 'object',
    'version': 2,
    'properties': {
        'over_receipt_tolerance_percent': {
            'type': 'number',
            'default': 0,
            'minimum': 0,
            'maximum': 100,
            'title': 'Over-receipt tolerance (%)',
            'title_key': 'warehouse:settings.overReceiptTolerance',
            'description_key': 'warehouse:settings.overReceiptToleranceDescription',
            'description': (
                'How far past the expected quantity — or past what is left '
                'on an order line — a receipt may go without the permission '
                'to receive over tolerance. 0 means no tolerance: every surplus '
                'needs the permission.'
            ),
        },
        'over_receipt_ceiling_percent': {
            'type': 'number',
            'nullable': True,
            'default': None,
            'minimum': 0,
            'maximum': 1000,
            'title': 'Over-receipt ceiling (%)',
            'title_key': 'warehouse:settings.overReceiptCeiling',
            'description_key': 'warehouse:settings.overReceiptCeilingDescription',
            'description': (
                'How far past the expected quantity — or past what is left on '
                'an order line — nobody may receive, not even someone who may '
                'receive over tolerance. 0 means no surplus at all: nobody may '
                'receive past the expected quantity. Leave the field empty for '
                'no ceiling. A set ceiling must not be below the tolerance.'
            ),
        },
        'scan_session_idle_minutes': {
            'type': 'integer',
            'default': 30,
            'minimum': 1,
            'maximum': 1440,
            'title': 'Release an idle scanning session after (minutes)',
            'title_key': 'warehouse:settings.scanSessionIdleMinutes',
            'description_key': 'warehouse:settings.scanSessionIdleMinutesDescription',
            'description': (
                'A picking or receiving session nobody has scanned in for this '
                'long stops holding its document: what was scanned is kept, '
                'and anyone can continue it or complete the document.'
            ),
        },
    },
    'additionalProperties': False,
}


def _check_settings(settings: dict[str, Any]) -> None:
    """The rules between this module's settings, checked on every write."""
    from ._over_receipt import check_tolerance_below_ceiling

    check_tolerance_below_ceiling(settings)


async def _migrate_ceiling_setting(old_version: str, context: ModuleContext) -> None:
    """Give every organization's saved ceiling the meaning it was written with.

    Its 0 changed meaning in settings shape 2; a blob already there is skipped.
    """
    await context.migrate_settings('warehouse', migrate_ceiling_setting)


module = define_module(
    router_factory=_get_router,
    interceptors=[_purge_blocker_interceptor()],
    on_startup_hook=register_event_payloads,
    on_install_async_hook=_seed_default_profile,
    on_upgrade_async_hook=_migrate_ceiling_setting,
    register_contributions_hook=_register_scan_provider,
    consumes_stock_quant=True,
    settings_schema=DOCUMENTS_SETTINGS_SCHEMA,
    settings_check=_check_settings,
    default_settings={
        'over_receipt_tolerance_percent': 0,
        'over_receipt_ceiling_percent': None,
        'scan_session_idle_minutes': 30,
    },
)
