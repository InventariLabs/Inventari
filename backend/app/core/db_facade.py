"""DB primitive facade for module code.

``app.core.module_safety.FORBIDDEN_IMPORT_PREFIXES`` keeps modules outside
``TRUSTED_CORE_MODULES`` from importing ``app.database`` or ``app.models``;
this re-exports the primitives they need. It marks what may cross into module
code and isolates nothing (ADR-019). DI helpers live in ``app.core.deps``.

``init_async_engine()`` rebinds names in ``app.database`` after this loads, so
access is forwarded by PEP 562 ``__getattr__``. Use
``db_facade.AsyncSessionLocal``, not ``from db_facade import ...``, which
would freeze None.
"""

from app.database import AsyncSession, Base


def __getattr__(name: str):  # type: ignore[no-untyped-def]
    """Forward attribute access to the live ``app.database`` module."""
    if name in __all__:
        from app import database

        return getattr(database, name)
    raise AttributeError(f'module {__name__!r} has no attribute {name!r}')


__all__ = [  # noqa: F822 - re-exported via __getattr__
    'AsyncSession',
    'AsyncSessionLocal',
    'Base',
    'ProductsSessionLocal',
    'SessionLocal',
    'async_engine',
    'products_engine',
]
