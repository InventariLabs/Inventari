"""The declarative base a module's own tables inherit.

A table on the core's ``Base`` (``app.database``) would be proposed by the core's
autogenerate and created by a core migration, while a module's tables belong to its own
chain, recorded under ``alembic_version_<module>``
(``docs/subsystems/MIGRATION_OWNERSHIP.md``). The install-time safety scan therefore
refuses that import to modules outside this repository, and they build on this base. The
modules shipped here reach the core's base as ``CoreModelBase``.

Part of the stable contract surface (``docs/subsystems/CONTRACTS_STABILITY.md``).
"""

from sqlalchemy.orm import DeclarativeBase


class ModuleModelBase(DeclarativeBase):
    """Declarative base for the tables a module owns."""
