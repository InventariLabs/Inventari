"""Registry mapping event names to their payload contract types.

Keys are plain strings, not ``SystemEvent`` members: the event bus depends on the
contracts, never the other way.

An event without a registered type passes with the permissive base payload.
"""

from __future__ import annotations

import re
from collections.abc import Mapping
from typing import Any

from pydantic import ValidationError

from app.core.module_identity import current_module, event_registration_refusal
from app.core.operator_error import OperatorError

from ._base import EventPayload, EventValidationError, TenantEventPayload
from ._payloads import (
    CategoryCreatedPayload,
    CategoryDeletedPayload,
    CategoryUpdatedPayload,
    DocumentCancelledPayload,
    DocumentCompletedPayload,
    DocumentConfirmedPayload,
    DocumentReturnedPayload,
    DocumentShippedPayload,
    EquipmentCheckinPayload,
    EquipmentCheckoutPayload,
    ItemCreatedPayload,
    ItemDeletedPayload,
    ItemMovedPayload,
    ItemQuantityEventPayload,
    ItemUpdatedPayload,
    LabelBatchExportedPayload,
    LabelBatchGeneratedPayload,
    ModuleDisabledPayload,
    ModuleEnabledPayload,
    PartnerActivatedPayload,
    PartnerDeactivatedPayload,
    PurchaseOrderCancelledPayload,
    PurchaseOrderCompletedPayload,
    PurchaseOrderConfirmedPayload,
    ReceiptCreatedFromPOPayload,
    RecipeCreatedPayload,
    RecipeMealPlanGeneratedPayload,
    RecipePickingCompletedPayload,
    RentalBookingExtendedPayload,
    RentalBookingPayload,
    RentalUnitsPayload,
    StorageCreatedPayload,
    StorageDeletedPayload,
    StorageUpdatedPayload,
    UserJoinedOrgPayload,
    UserLeftOrgPayload,
)

EVENT_PAYLOAD_TYPES: dict[str, type[EventPayload]] = {
    'item.created': ItemCreatedPayload,
    'item.updated': ItemUpdatedPayload,
    'item.deleted': ItemDeletedPayload,
    'item.moved': ItemMovedPayload,
    'item.used': ItemQuantityEventPayload,
    'item.disposed': ItemQuantityEventPayload,
    # Defined in SystemEvent but never emitted — base contract only.
    'item.transferred': TenantEventPayload,
    'item.deactivated': TenantEventPayload,
    'item.status_changed': TenantEventPayload,
    'category.created': CategoryCreatedPayload,
    'category.updated': CategoryUpdatedPayload,
    'category.deleted': CategoryDeletedPayload,
    'location.created': StorageCreatedPayload,
    'location.updated': StorageUpdatedPayload,
    'location.deleted': StorageDeletedPayload,
    'organization.created': TenantEventPayload,
    'organization.updated': TenantEventPayload,
    'user.registered': TenantEventPayload,
    'user.joined_organization': UserJoinedOrgPayload,
    'user.left_organization': UserLeftOrgPayload,
    'module.enabled': ModuleEnabledPayload,
    'module.disabled': ModuleDisabledPayload,
    'label.scanned': TenantEventPayload,
    'label.assigned': TenantEventPayload,
    'label.batch_generated': LabelBatchGeneratedPayload,
    'label.batch_exported': LabelBatchExportedPayload,
    'equipment.checkout': EquipmentCheckoutPayload,
    'equipment.checkin': EquipmentCheckinPayload,
    'partner.activated': PartnerActivatedPayload,
    'partner.deactivated': PartnerDeactivatedPayload,
    'document.confirmed': DocumentConfirmedPayload,
    'document.completed': DocumentCompletedPayload,
    'document.cancelled': DocumentCancelledPayload,
    'document.shipped': DocumentShippedPayload,
    'document.returned': DocumentReturnedPayload,
    'purchase_order.confirmed': PurchaseOrderConfirmedPayload,
    'purchase_order.completed': PurchaseOrderCompletedPayload,
    'purchase_order.cancelled': PurchaseOrderCancelledPayload,
    'receipt.created_from_po': ReceiptCreatedFromPOPayload,
    'recipe.created': RecipeCreatedPayload,
    'recipe.picking_completed': RecipePickingCompletedPayload,
    'recipe.meal_plan_generated': RecipeMealPlanGeneratedPayload,
    'rentals.booking_created': RentalBookingPayload,
    'rentals.booking_cancelled': RentalBookingPayload,
    'rentals.booking_extended': RentalBookingExtendedPayload,
    'rentals.picked_up': RentalUnitsPayload,
    'rentals.returned': RentalUnitsPayload,
    'rentals.overdue': RentalBookingPayload,
}


#: Payload types registered at runtime by modules, via ``register_payload``. Kept apart
#: so that a module can never shadow a core event.
_RUNTIME_PAYLOAD_TYPES: dict[str, type[EventPayload]] = {}

#: Who registered each runtime payload. Recorded, not derived from the name's prefix: a
#: module's namespace and its name can differ (``recipes`` owns ``recipe.created``).
_RUNTIME_PAYLOAD_OWNERS: dict[str, str] = {}

#: The module whose registration declared each event, core-table events a module
#: re-declares included, so the webhook catalog can tell that an event only fires while
#: its module is on.
_EVENT_SOURCE_MODULES: dict[str, str] = {}

#: The key, in the registering module's own i18n catalog, of each event's
#: description.
_EVENT_DESCRIPTION_KEYS: dict[str, str] = {}

#: Core events a core-run virtual module emits: the module has no code that
#: could register them, and it is toggled per organization like any other.
_CORE_EVENT_SOURCES: dict[str, str] = {
    'partner.activated': 'partners',
    'partner.deactivated': 'partners',
}

_EVENT_NAME_RE = re.compile(r'^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$')


def event_owner(event_name: str) -> str | None:
    """The module that registered *event_name* at runtime, if any."""
    return _RUNTIME_PAYLOAD_OWNERS.get(str(event_name))


def event_source_module(event_name: str) -> str | None:
    """The module that has to be on for *event_name* to fire, or ``None``."""
    name = str(event_name)
    return _EVENT_SOURCE_MODULES.get(name) or _CORE_EVENT_SOURCES.get(name)


def event_description_key(event_name: str) -> str | None:
    """The i18n key of *event_name*'s description in its source module's catalog."""
    return _EVENT_DESCRIPTION_KEYS.get(str(event_name))


def is_core_event(event_name: str) -> bool:
    """Whether *event_name* belongs to the core contract table."""
    return str(event_name) in EVENT_PAYLOAD_TYPES


def _record_source(name: str, description_key: str | None) -> None:
    """Remember who registered *name* and how it describes itself."""
    caller = current_module()
    if caller is None:
        return
    _EVENT_SOURCE_MODULES[name] = caller
    if description_key is not None:
        _EVENT_DESCRIPTION_KEYS[name] = description_key


def register_payload(
    event_name: str,
    model: type[EventPayload],
    description_key: str | None = None,
) -> None:
    """Register *model* as the payload contract for *event_name*.

    Modules call this from ``on_startup``. *description_key* names, in the registering
    module's own i18n catalog, the sentence the webhook catalog shows; without it the
    catalog shows the event's name.

    Raises ``ValueError`` on a name not of the form ``<module>.<event>``, on a namespace
    of another loaded module, on redefining a core-owned name with a different model, or
    on re-registering a name with a different model. Re-registering the identical model
    is a no-op, and so is re-declaring a core-owned name with the very class from the
    core table: the module claims ownership ahead of the planned move.
    """
    name = str(event_name)
    if not _EVENT_NAME_RE.match(name):
        raise OperatorError(
            f'Event name {name!r} must be namespaced as <module>.<event>, '
            'lowercase, e.g. "warranty.expired".'
        )
    if not isinstance(model, type) or not issubclass(model, EventPayload):
        raise OperatorError(f'Payload for {name!r} must be an EventPayload subclass.')
    if name in EVENT_PAYLOAD_TYPES:
        if EVENT_PAYLOAD_TYPES[name] is model:
            # A module claiming its own event ahead of the move: the core table stays
            # the single source.
            _record_source(name, description_key)
            return
        raise OperatorError(
            f'{name!r} is a core event; its payload is owned by the core contract '
            'and cannot be redefined by a module.'
        )

    # Without this, module foo could register ``bar.something`` and every subscriber
    # would read it as bar's event. Checked here because both ``core_api.events`` and
    # the module context go through the registry.
    from app.core.module_registry import module_registry

    known_modules = {module.metadata.name for module in module_registry.get_all()}
    refusal = event_registration_refusal(name, known_modules=known_modules)
    if refusal is not None:
        raise OperatorError(refusal)

    existing = _RUNTIME_PAYLOAD_TYPES.get(name)
    if existing is not None and existing is not model:
        raise OperatorError(
            f'{name!r} is already registered by {existing.__name__}; '
            f'refusing to replace it with {model.__name__}.'
        )
    _RUNTIME_PAYLOAD_TYPES[name] = model
    caller = current_module()
    if caller is not None:
        _RUNTIME_PAYLOAD_OWNERS[name] = caller
    _record_source(name, description_key)


def registered_payloads() -> Mapping[str, type[EventPayload]]:
    """Every known payload contract: core table first, then runtime registrations."""
    return {**EVENT_PAYLOAD_TYPES, **_RUNTIME_PAYLOAD_TYPES}


def get_payload_type(event_name: str) -> type[EventPayload] | None:
    """Return the registered payload type for *event_name*, or ``None``."""
    name = str(event_name)
    return EVENT_PAYLOAD_TYPES.get(name) or _RUNTIME_PAYLOAD_TYPES.get(name)


def validate_event_payload(
    event_name: str, data: Mapping[str, Any] | EventPayload
) -> EventPayload:
    """Validate *data* against the payload type registered for *event_name*.

    Registered events: returns an instance of the registered payload type;
    a :class:`ValidationError` is wrapped in :class:`EventValidationError`.
    Unregistered events: fail-open — returns the permissive base payload
    (tenant variant when ``organization_id`` is present).
    """
    payload_type = get_payload_type(event_name)
    if payload_type is None:
        if isinstance(data, EventPayload):
            return data
        cls = TenantEventPayload if 'organization_id' in data else EventPayload
        return cls.model_validate(data)
    try:
        return payload_type.model_validate(data)
    except ValidationError as exc:
        raise EventValidationError(str(event_name), exc) from exc
