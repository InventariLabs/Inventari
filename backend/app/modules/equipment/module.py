import importlib.util
from typing import Any
from uuid import UUID

from fastapi import APIRouter
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.logging import get_logger
from app.core.modules import BaseModule
from app.core.public_api import core_api

from ._module_declarations import build_equipment_metadata


def _register_export_enricher() -> None:
    """Register the "Assigned To" column of the XLSX export with Core's registry.

    Registered from here because Core must not import a feature module.
    """
    from app.core.export_enrichers import register_export_enricher

    from .export_enricher import get_active_assignments_map_async

    register_export_enricher('equipment', get_active_assignments_map_async)


_register_export_enricher()


def _register_record_placement() -> None:
    """Tell Core that a checked-out asset stands in the place it was checked out to,
    so Core's location counts and this module's list agree."""
    from app.core.module_ownership import register_record_placement

    from ._assets_service import open_placements

    register_record_placement('equipment', open_placements)


_register_record_placement()


def _register_away_goods() -> None:
    """Tell Core which assets are out, so a count does not read them as missing."""
    from app.core.module_sdk import register_away_goods

    from ._away_goods import away_goods_async

    register_away_goods('equipment', away_goods_async)


_register_away_goods()


def _register_approval_target_summaries() -> None:
    """Describe an equipment checkout to the approvals queue.

    Registered at import, so the queue does not depend on which organization
    starts first.
    """
    from app.modules.approvals.approvals_api import approvals_api

    from ._approval_summaries import get_target_summaries_by_ids_async

    approvals_api.register_target_summary_provider(
        'equipment_checkout', get_target_summaries_by_ids_async
    )

    # The queue's search finds a checkout by whatever the asset list's own
    # search matches.
    from ._assets_service import list_matching_asset_ids_async

    async def _search(db: AsyncSession, org_id: UUID, text: str) -> list[UUID]:
        return await list_matching_asset_ids_async(db, org_id, search=text)

    approvals_api.register_target_search_provider('equipment_checkout', _search)


_register_approval_target_summaries()


def _register_approval_scope_provider() -> None:
    """Tell the approvals screen that a checkout workflow holds every checkout.

    Equipment has no setting that narrows it: the checkout gate asks approvals
    whenever a checkout workflow is active.
    """
    from app.modules.approvals.approvals_api import WorkflowScope, approvals_api

    approvals_api.register_target_scope_provider(
        'equipment_checkout',
        approvals_api.fixed_target_scope(WorkflowScope(holds='all')),
    )


_register_approval_scope_provider()


def _register_document_outflow_guard() -> None:
    """Stop a document from taking a checked-out asset off the register.

    The item interceptors do not see a warehouse document's stock moves; its
    pre-post check does. Registered with the contributions, once every module
    is discovered, and only where the warehouse is installed.
    """
    if importlib.util.find_spec('app.modules.warehouse') is None:
        return
    from app.modules.warehouse.warehouse_api import warehouse_api

    from .interceptors import refuse_a_checked_out_asset_leaving_async

    warehouse_api.register_pre_post_check(
        'equipment', refuse_a_checked_out_asset_leaving_async
    )


def register_event_payloads() -> None:
    """Declare this module's event payload contracts, each with its description."""
    from app.core.contracts.events import (
        EquipmentCheckinPayload,
        EquipmentCheckoutPayload,
    )

    # No-ops while the core table still lists these classes; they claim
    # ownership for this module.
    core_api.events.register_payload(
        'equipment.checkout', EquipmentCheckoutPayload, 'event.equipment.checkout'
    )
    core_api.events.register_payload(
        'equipment.checkin', EquipmentCheckinPayload, 'event.equipment.checkin'
    )


class EquipmentModule(BaseModule):
    def __init__(self) -> None:
        self._metadata = build_equipment_metadata()

    @property
    def metadata(self) -> Any:
        return self._metadata

    def get_settings_schema(self) -> dict[str, Any] | None:
        return {
            'type': 'object',
            'properties': {
                'warranty_warning_days': {
                    'type': 'integer',
                    'default': 30,
                    'minimum': 1,
                    'maximum': 365,
                    'title': 'Warranty warning window (days)',
                    'title_key': 'equipment:settings.warrantyWarningDays',
                    'description_key': 'equipment:settings.warrantyWarningDaysDescription',
                    'description': (
                        'How many days before warranty expiry an alert is raised.'
                    ),
                },
                'maintenance_warning_days': {
                    'type': 'integer',
                    'default': 7,
                    'minimum': 1,
                    'maximum': 90,
                    'title': 'Maintenance warning window (days)',
                    'title_key': 'equipment:settings.maintenanceWarningDays',
                    'description_key': 'equipment:settings.maintenanceWarningDaysDescription',
                    'description': (
                        'How many days before scheduled maintenance an alert is raised.'
                    ),
                },
                # For categories that declare no default of their own.
                'default_useful_life_years': {
                    'type': 'integer',
                    'default': 5,
                    'minimum': 1,
                    'maximum': 50,
                    'title': 'Default useful life (years)',
                    'title_key': 'equipment:settings.defaultUsefulLifeYears',
                    'description_key': 'equipment:settings.defaultUsefulLifeYearsDescription',
                    'description': (
                        'Depreciation period used for categories without '
                        'their own default.'
                    ),
                },
            },
            'additionalProperties': False,
        }

    def get_default_settings(self) -> dict[str, Any]:
        return {
            'warranty_warning_days': 30,
            'maintenance_warning_days': 7,
            'default_useful_life_years': 5,
        }

    def register_routes(self) -> Any:
        from .router import router

        return router

    def register_public_routes(self) -> APIRouter:
        from .router_public import router_public

        return router_public

    def on_startup(self, context: Any) -> None:
        from datetime import timedelta

        log = get_logger(__name__)

        BaseModule.on_startup(self, context)

        register_event_payloads()

        try:
            core_api.scheduler.register_task(
                'attestation_reminder_check',
                timedelta(hours=6),
                self._attestation_reminder_worker,
                module_name='equipment',
            )
            core_api.scheduler.register_task(
                'equipment_notification_check',
                timedelta(hours=6),
                self._equipment_notification_worker,
                module_name='equipment',
            )
        except (ImportError, AttributeError):
            log.warning(
                '[equipment] TaskScheduler unavailable — attestation reminders disabled.'
            )

    def register_contributions(self) -> None:
        from typing import cast

        from app.core.contributions import BaseContribution, contribution_registry

        from .interceptors import CheckoutPlaceStorageGuard, EquipmentItemInterceptor
        from .resolvers import EquipmentAttachmentResolver

        contribution_registry.register(
            'item_interceptors', cast(BaseContribution, EquipmentItemInterceptor())
        )
        contribution_registry.register(
            'storage_interceptors', cast(BaseContribution, CheckoutPlaceStorageGuard())
        )
        contribution_registry.register(
            'upload_path_resolvers',
            cast(BaseContribution, EquipmentAttachmentResolver()),
        )
        _register_document_outflow_guard()

    async def _attestation_reminder_worker(
        self, payload: dict[str, object] | None = None
    ) -> None:
        from .attestation_service import run_attestation_reminder_self_contained

        log = get_logger(__name__)
        try:
            await run_attestation_reminder_self_contained()
        except Exception:  # worker loop must never crash
            log.exception('[equipment] Error in attestation reminder worker')

    async def _equipment_notification_worker(
        self, payload: dict[str, object] | None = None
    ) -> None:
        from .notification_worker import run_notification_check_self_contained

        log = get_logger(__name__)
        try:
            await run_notification_check_self_contained()
        except Exception:  # worker loop must never crash
            log.exception('[equipment] Error in notification worker')
