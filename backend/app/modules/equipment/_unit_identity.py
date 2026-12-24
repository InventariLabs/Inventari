"""What tells two units of the same model apart: the serial and the asset tag.

A leaf module on purpose: the assignment and overdue services both need it, and
the overdue service must not import the assignment one (circular import at
startup).
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from app.core.contracts import ItemDTO

from ._types import AuditIdentity

if TYPE_CHECKING:
    from app.models.item import Item


def unit_identifiers(item: ItemDTO | Item | None) -> tuple[str | None, str | None]:
    """Return ``(serial_number, asset_tag)`` for an item row, or ``(None, None)``.

    The serial is read from the core column first, then from the module
    namespace, where older rows keep it.
    """
    if item is None:
        return None, None
    namespace = (getattr(item, 'meta_data', None) or {}).get('equipment', {})
    serial = getattr(item, 'serial_number', None) or namespace.get('serial_number')
    return serial or None, namespace.get('asset_tag') or None


def audit_identity(item: ItemDTO | Item | None) -> AuditIdentity:
    """How an asset is named in the organization log: name and serial.

    A fleet has many units of one name, so a name alone does not say which.
    """
    serial, _asset_tag = unit_identifiers(item)
    return {'name': getattr(item, 'name', None), 'serial_number': serial}
