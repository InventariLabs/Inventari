"""Which vertical module a record *wrote*, resolved once on write.

A module writes under a ``meta_data`` namespace named after itself, so the
namespace is the answer; ``Item.module_name`` stores it so list queries need
not ask a JSONB column. It is never taken from the request body: a client
naming its own owner could hide any record from the lists that use this.

The SQL predicates that read it live in ``app.core.module_ownership``, because
vertical modules need them and cannot import from ``app.services``.
"""

from typing import Any

from app.core.module_scope import get_claimed_modules


def resolve_module_owner(meta_data: dict[str, Any] | None) -> str | None:
    """The vertical module whose namespace this record carries, if any.

    Sorted, so a record with two claimed namespaces resolves the same way on
    every save.
    """
    if not meta_data:
        return None

    claimed = get_claimed_modules()
    for namespace in sorted(meta_data):
        if namespace in claimed:
            return namespace
    return None
