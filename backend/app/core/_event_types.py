from enum import StrEnum
from typing import Any

from app.core.contracts.events import EventPayload, TenantEventPayload
from app.core.logging import get_logger

__all__ = [
    'EventPayload',
    'SystemEvent',
    'TenantEventPayload',
]

logger = get_logger(__name__)


def _sa_json_default(obj: Any) -> Any:
    """JSON fallback for event payloads written to Redis."""
    try:
        from sqlalchemy import inspect as sa_inspect
        from sqlalchemy.exc import NoInspectionAvailable

        try:
            state = sa_inspect(obj)
            return {col.key: getattr(obj, col.key) for col in state.mapper.column_attrs}
        except NoInspectionAvailable:
            pass
    except ImportError:
        pass
    return str(obj)


class SystemEvent(StrEnum):
    """Standard system events that modules can subscribe to.

    Core's events only; a module's own live in ``app.modules.<module>.events``.
    A cross-module subscriber names one by its string, never by importing another
    module's enum.
    """

    ITEM_CREATED = 'item.created'
    ITEM_UPDATED = 'item.updated'
    ITEM_DELETED = 'item.deleted'
    ITEM_MOVED = 'item.moved'
    ITEM_USED = 'item.used'
    ITEM_DISPOSED = 'item.disposed'
    ITEM_TRANSFERRED = 'item.transferred'
    ITEM_DEACTIVATED = 'item.deactivated'
    ITEM_STATUS_CHANGED = 'item.status_changed'

    CATEGORY_CREATED = 'category.created'
    CATEGORY_UPDATED = 'category.updated'
    CATEGORY_DELETED = 'category.deleted'

    STORAGE_CREATED = 'location.created'
    STORAGE_UPDATED = 'location.updated'
    STORAGE_DELETED = 'location.deleted'

    ORGANIZATION_CREATED = 'organization.created'
    ORGANIZATION_UPDATED = 'organization.updated'

    USER_REGISTERED = 'user.registered'
    USER_JOINED_ORG = 'user.joined_organization'
    USER_LEFT_ORG = 'user.left_organization'

    MODULE_ENABLED = 'module.enabled'
    MODULE_DISABLED = 'module.disabled'

    LABEL_SCANNED = 'label.scanned'
    LABEL_ASSIGNED = 'label.assigned'
    LABEL_BATCH_GENERATED = 'label.batch_generated'
    LABEL_BATCH_EXPORTED = 'label.batch_exported'

    PARTNER_ACTIVATED = 'partner.activated'
    PARTNER_DEACTIVATED = 'partner.deactivated'
