"""Where an asset's serial number lives, and how to read it.

An asset is identified by its serial number, which lives in the core
``Item.serial_number`` column, so core search, which the command palette asks,
can find every asset by it.

Every write path fills that column. It is a system
column the core already owns, it is indexable, and core search can reach it
without knowing this module exists. The namespace is read here as a
fallback so rows written before the consolidation keep showing their number
even where the data migration has not run yet.
"""

from collections.abc import Mapping
from typing import TYPE_CHECKING

from app.core.contracts import ItemDTO

if TYPE_CHECKING:
    from app.models.item import Item


def serial_of(item: ItemDTO | Item | None) -> str | None:
    """Serial number of *item*, column first, legacy namespace second."""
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
    """The equipment namespace with the serial number taken out.

    Write paths call this before persisting: the number goes to the column,
    and leaving a copy behind would let the two drift apart on the next edit.
    """
    return {k: v for k, v in equipment_meta.items() if k != 'serial_number'}
