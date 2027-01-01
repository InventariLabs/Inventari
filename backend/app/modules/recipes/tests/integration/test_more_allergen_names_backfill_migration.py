"""The third allergen backfill fills the lines whose name suggested nothing.

Its ``upgrade`` runs against a scratch ``recipe_ingredients`` (a temporary
table that shadows the real one for the connection) on a connection of its
own, because the revision commits page by page.
"""

from __future__ import annotations

import importlib.util
import uuid
from collections.abc import Iterator
from pathlib import Path
from types import ModuleType

import pytest
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext
from sqlalchemy import Connection, Engine, text

from app.core.module_migrations import module_migrations_dir

pytestmark = pytest.mark.integration


@pytest.fixture(scope='module')
def revision() -> ModuleType:
    path = (
        module_migrations_dir('recipes') / 'versions' / '024_backfill_more_allergens.py'
    )
    spec = importlib.util.spec_from_file_location(
        'recipes_024_backfill_more_allergens', Path(path)
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def scratch(engine: Engine, setup_test_db: Engine) -> Iterator[Connection]:
    with engine.connect() as conn:
        conn.execute(
            text(
                'CREATE TEMP TABLE recipe_ingredients '
                '(id uuid PRIMARY KEY, name text NOT NULL, allergens jsonb)'
            )
        )
        conn.commit()
        try:
            yield conn
        finally:
            conn.rollback()
            conn.execute(text('DROP TABLE IF EXISTS pg_temp.recipe_ingredients'))
            conn.commit()


def test_upgrade_fills_the_empty_lines_the_added_names_match(
    revision: ModuleType, scratch: Connection, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(revision, '_BATCH', 2)
    rows = [
        ('Feta', None),
        ('Water', '[]'),
        ('Pesto', '[]'),
        ('Brie', '["soy"]'),
        ('Edamame', '[]'),
        ('Szklanka mleka', '[]'),
        ('Mleka kokosowego', '[]'),
        ('Masła kakaowego', '[]'),
        ('Żółtko', '[]'),
    ]
    scratch.execute(
        text(
            'INSERT INTO recipe_ingredients (id, name, allergens) '
            'VALUES (:id, :name, CAST(:allergens AS jsonb))'
        ),
        [
            {'id': uuid.UUID(int=n), 'name': name, 'allergens': allergens}
            for n, (name, allergens) in enumerate(rows, start=1)
        ],
    )
    scratch.commit()

    with Operations.context(MigrationContext.configure(scratch)):
        revision.upgrade()
        revision.upgrade()  # a replay finds nothing more to write
        revision.downgrade()

    stored = {
        row.name: row.allergens
        for row in scratch.execute(
            text('SELECT name, allergens FROM recipe_ingredients')
        )
    }
    assert stored == {
        'Feta': ['milk'],
        'Water': [],
        'Pesto': ['milk', 'nuts'],
        'Brie': ['soy'],  # a line with allergens of its own is never touched
        'Edamame': [],
        'Szklanka mleka': ['milk'],
        'Mleka kokosowego': [],
        'Masła kakaowego': [],
        'Żółtko': ['eggs'],
    }
