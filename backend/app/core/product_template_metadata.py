"""Module-owned namespaces inside ``ProductTemplate.meta_data`` (JSONB).

Core stores ``meta_data`` without interpreting it. Each module writes only
under its own key, registered in ``ALLOWED_META_NAMESPACES``; adding one there
is deliberate friction against namespace pollution.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any, Protocol

from app.core.exceptions import ContractViolationError

if TYPE_CHECKING:
    from app.models.product_template import ProductTemplate


class HasMetaData(Protocol):
    """Anything carrying ``meta_data``, an ORM row or a DTO.

    Writes need a real ``ProductTemplate``: only a persisted row can be written.
    """

    @property
    def meta_data(self) -> dict[str, Any] | None: ...


# Allowed namespace keys, each with its owning module.
ALLOWED_META_NAMESPACES: frozenset[str] = frozenset(
    {
        'nutrition',  # nutrition module
        'specs',  # equipment module
        'traceability',  # traceability module (future)
        'library',  # library vertical (future)
    }
)


def get_template_namespace(template: HasMetaData, key: str) -> dict[str, Any] | None:
    """The payload at ``meta_data[key]``, or ``None``.

    Reads do not check the key against ``ALLOWED_META_NAMESPACES``.
    """
    if not template.meta_data:
        return None
    return template.meta_data.get(key)


def set_template_namespace(
    template: ProductTemplate, key: str, value: dict[str, Any] | None
) -> None:
    """Write *value* into ``meta_data[key]``, replacing it; ``None`` removes it.

    Raises ``ContractViolationError`` for an unregistered key.
    """
    if key not in ALLOWED_META_NAMESPACES:
        raise ContractViolationError(
            f"Unknown meta_data namespace: '{key}'. "
            f'Register it in ALLOWED_META_NAMESPACES first. '
            f'Known namespaces: {sorted(ALLOWED_META_NAMESPACES)}'
        )
    payload = dict(template.meta_data or {})
    if value is None:
        payload.pop(key, None)
    else:
        payload[key] = value
    template.meta_data = payload or None


# ---------------------------------------------------------------------------
# Nutrition convenience helpers (owned by nutrition module)
# ---------------------------------------------------------------------------


def get_template_nutrition(template: HasMetaData) -> dict[str, Any] | None:
    """Return the nutrition payload for *template*, or ``None`` if absent."""
    return get_template_namespace(template, 'nutrition')


def set_template_nutrition(
    template: ProductTemplate, nutrition: dict[str, Any] | None
) -> None:
    """Write ``meta_data['nutrition']``; ``None`` removes it."""
    set_template_namespace(template, 'nutrition', nutrition)
