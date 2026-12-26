"""Bridge legacy top-level date fields to namespaced meta_data locations.

The public API still exposes ``freeze_date``, while the Core ``Item`` model is
domain-neutral and has no such column, so reads and writes go through
``meta_data[namespace]``.
"""

from datetime import date
from typing import Any

# Maps a legacy top-level field name to its meta_data namespace.
LEGACY_DATE_FIELDS: dict[str, str] = {
    'freeze_date': 'food',
    # 'production_date': 'manufacturing',  # not folded yet
}


def fold_legacy_dates_into_meta(item_data: dict[str, Any]) -> None:
    """Move legacy top-level date fields into ``meta_data[namespace]`` in place.

    ``date`` objects become ISO strings for JSONB.
    """
    meta = dict(item_data.get('meta_data') or {})
    changed = False
    for field, namespace in LEGACY_DATE_FIELDS.items():
        if field in item_data:
            value = item_data.pop(field)
            if value is not None:
                ns = dict(meta.get(namespace) or {})
                ns[field] = _to_iso(value)
                meta[namespace] = ns
            changed = True
    if changed:
        item_data['meta_data'] = meta


def merge_legacy_date_into_meta(
    current_meta: dict[str, Any] | None, field: str, value: Any
) -> dict[str, Any] | None:
    """Return a new ``meta_data`` dict with ``field`` merged into its namespace.

    Every other ``meta_data`` key is kept; a ``value`` of None removes the
    field.
    """
    namespace = LEGACY_DATE_FIELDS.get(field)
    if namespace is None:
        return current_meta
    meta = dict(current_meta or {})
    ns = dict(meta.get(namespace) or {})
    if value is None:
        ns.pop(field, None)
    else:
        ns[field] = _to_iso(value)
    if ns:
        meta[namespace] = ns
    else:
        meta.pop(namespace, None)
    return meta


def legacy_date_in_meta(meta: dict[str, Any] | None, field: str) -> str | None:
    """The legacy date ``field`` as ``meta_data`` holds it, in ISO form."""
    namespace = LEGACY_DATE_FIELDS.get(field)
    if namespace is None:
        return None
    return ((meta or {}).get(namespace) or {}).get(field)


def _to_iso(value: Any) -> str:
    if isinstance(value, date):
        return value.isoformat()
    return str(value)
