"""A revision id fits the column Alembic records it in.

Alembic keeps the applied revision in ``alembic_version*.version_num``, a
``varchar(32)``. A longer id migrates its own schema and then fails to record
it, so the upgrade stops on every database that has the revision before it,
while a test database built from the models never runs that update.
"""

from __future__ import annotations

import ast
from pathlib import Path

from app.core.module_migrations import MODULES_ROOT

_BACKEND = Path(__file__).resolve().parents[2]
_VERSION_NUM_LENGTH = 32


def _revision_ids() -> dict[str, str]:
    """Each revision file and the id its ``revision`` assignment names."""
    core = sorted((_BACKEND / 'migrations' / 'versions').glob('*.py'))
    modules = sorted(MODULES_ROOT.glob('*/migrations/versions/*.py'))
    found: dict[str, str] = {}
    for path in (*core, *modules):
        if path.name == '__init__.py':
            continue
        for node in ast.parse(path.read_text(encoding='utf-8')).body:
            target = (
                node.target
                if isinstance(node, ast.AnnAssign)
                else node.targets[0]
                if isinstance(node, ast.Assign)
                else None
            )
            if (
                isinstance(target, ast.Name)
                and target.id == 'revision'
                and isinstance(node.value, ast.Constant)
            ):
                found[str(path.relative_to(_BACKEND))] = str(node.value.value)
    return found


def test_every_revision_is_found() -> None:
    assert len(_revision_ids()) > 50


def test_every_revision_id_fits_the_version_column() -> None:
    too_long = {
        path: revision
        for path, revision in _revision_ids().items()
        if len(revision) > _VERSION_NUM_LENGTH
    }

    assert too_long == {}
