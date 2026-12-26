"""Per-module Alembic migrations, independent of the core's: each module has its
own version table (``alembic_version_<module>``)."""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Literal

from alembic import command
from alembic.config import Config

from app.core.operator_error import OperatorError

logger = logging.getLogger(__name__)

MODULES_ROOT = Path(__file__).resolve().parents[2] / 'app' / 'modules'


def module_migrations_dir(module_name: str) -> Path:
    """Return the migrations directory for a module, or raise if missing."""
    migrations_dir = MODULES_ROOT / module_name / 'migrations'
    if not migrations_dir.exists():
        raise FileNotFoundError(
            f"Module '{module_name}' has no migrations directory at {migrations_dir}. "
            f"Run 'module create' to scaffold one."
        )
    return migrations_dir


def discover_modules_with_migrations(modules_root: Path | None = None) -> list[str]:
    """Return sorted names of modules that own a non-empty ``migrations/versions/``.

    Shared by the migration runner, the doctor and the CLI, so they see the same
    modules.
    """
    root = modules_root if modules_root is not None else MODULES_ROOT
    if not root.is_dir():
        return []
    return sorted(
        module_dir.name
        for module_dir in root.iterdir()
        if module_dir.is_dir()
        and not module_dir.name.startswith('_')
        and any(
            py_file.name != '__init__.py'
            for py_file in (module_dir / 'migrations' / 'versions').glob('*.py')
        )
    )


def _build_alembic_config(module_name: str, db_url: str) -> Config:
    """Build an Alembic Config pointing at the module's migrations dir."""
    migrations_dir = module_migrations_dir(module_name)

    cfg = Config()
    cfg.set_main_option('script_location', str(migrations_dir))
    # configparser reads the option back and interpolates ``%``, which a password
    # with a URL-encoded character (``%24`` for ``$``) contains.
    cfg.set_main_option('sqlalchemy.url', db_url.replace('%', '%%'))
    # The env.py handles version_table via context.configure
    return cfg


def get_version_table_name(module_name: str) -> str:
    """Return the Alembic version table name for a module."""
    return f'alembic_version_{module_name}'


def run_module_migrations(
    module_name: str,
    action: Literal['upgrade', 'downgrade', 'stamp', 'current'],
    db_url: str | None = None,
    revision: str = 'head',
) -> None:
    """Run a migration action for a single module.

    ``"upgrade"`` and ``"downgrade"`` run to *revision*; ``"stamp"`` sets the
    version table to it without running anything; ``"current"`` prints the
    current revision. For a downgrade the default ``"head"`` means ``"base"``.

    *db_url* defaults to the ``DATABASE_URL`` environment variable.
    """
    import os

    if db_url is None:
        db_url = os.getenv('DATABASE_URL')
    if not db_url:
        raise RuntimeError('DATABASE_URL not set and no db_url provided')

    cfg = _build_alembic_config(module_name, db_url)

    if action == 'upgrade':
        logger.info("Upgrading module '%s' to %s", module_name, revision)
        command.upgrade(cfg, revision)
    elif action == 'downgrade':
        target = revision if revision != 'head' else 'base'
        logger.info("Downgrading module '%s' to %s", module_name, target)
        command.downgrade(cfg, target)
    elif action == 'stamp':
        logger.info("Stamping module '%s' at %s", module_name, revision)
        # ``purge`` empties the version table first. Otherwise Alembic resolves
        # the revision it holds, which fails ("Can't locate revision") on a
        # database a newer checkout migrated: a case the doctor sends here.
        command.stamp(cfg, revision, purge=True)
    elif action == 'current':
        command.current(cfg)
    else:
        raise OperatorError(f'Unknown action: {action}')
