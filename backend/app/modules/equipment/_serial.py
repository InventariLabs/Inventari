"""Where an asset's serial number lives, and how to read it.

Every write path fills the core ``Item.serial_number`` column, where core search
finds it. The equipment namespace is only a read fallback for older rows that
keep the number there.
"""

from collections.abc import Mapping
from typing import TYPE_CHECKING

from app.core.contracts import ItemDTO

if TYPE_CHECKING:
    from app.models.item import Item


def serial_of(item: ItemDTO | Item | None) -> str | None:
    """Serial number of *item*: the column, then the namespace."""
    column = getattr(item, 'serial_number', None)
    if column:
        return str(column)
    return serial_from_meta(getattr(item, 'meta_data', None))


def serial_from_meta(meta: Mapping[str, object] | None) -> str | None:
    """Serial number carried by a metadata mapping, or None."""
    namespace = (meta or {}).get('equipment')
    if not isinstance(namespace, Mapping):
        return None
    value = namespace.get('serial_number')
    return str(value) if value else None


def without_serial(equipment_meta: Mapping[str, object]) -> dict[str, object]:
    """The equipment namespace without the serial number.

    Write paths call this before persisting: a copy beside the column would
    drift from it on the next edit.
    """
    return {k: v for k, v in equipment_meta.items() if k != 'serial_number'}
