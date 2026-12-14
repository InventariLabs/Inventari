"""The ingredient price currency backfill names each line's own organization.

A price stored before the recipe editor named a currency is read under the
organization that owns the recipe. The migration makes that reading durable,
one organization's currency per row, page by page.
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
        module_migrations_dir('recipes')
        / 'versions'
        / '019_ingredient_price_currency.py'
    )
    spec = importlib.util.spec_from_file_location(
        'recipes_019_ingredient_price_currency', Path(path)
    )
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def scratch(engine: Engine, setup_test_db: Engine) -> Iterator[Connection]:
    with engine.connect() as conn:
        conn.execute(
            text('CREATE TEMP TABLE organizations (id uuid PRIMARY KEY, currency text)')
        )
        conn.execute(
            text(
                'CREATE TEMP TABLE recipes '
                '(id uuid PRIMARY KEY, organization_id uuid NOT NULL)'
            )
        )
        conn.execute(
            text(
                'CREATE TEMP TABLE recipe_ingredients '
                '(id uuid PRIMARY KEY, recipe_id uuid NOT NULL, '
                'price numeric(12, 4), price_currency varchar(3))'
            )
        )
        conn.commit()
        try:
            yield conn
        finally:
            conn.rollback()
            for table in ('recipe_ingredients', 'recipes', 'organizations'):
                conn.execute(text(f'DROP TABLE IF EXISTS pg_temp.{table}'))
            conn.commit()


def test_upgrade_names_each_line_in_its_organization_currency(
    revision: ModuleType, scratch: Connection, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Two rows a page, so the walk has to step past rows it leaves alone.
    monkeypatch.setattr(revision, '_BATCH', 2)
    pln = uuid.UUID(int=1)
    eur = uuid.UUID(int=2)
    scratch.execute(
        text('INSERT INTO organizations (id, currency) VALUES (:id, :currency)'),
        [
            {'id': pln, 'currency': 'PLN'},
            {'id': eur, 'currency': 'EUR'},
        ],
    )
    scratch.execute(
        text('INSERT INTO recipes (id, organization_id) VALUES (:id, :org)'),
        [
            {'id': uuid.UUID(int=11), 'org': pln},
            {'id': uuid.UUID(int=12), 'org': eur},
        ],
    )
    rows = [
        # id, recipe, price, currency
        (1, 11, '3.49', None),
        (2, 11, '2.00', 'USD'),
        (3, 11, None, None),
        (4, 12, '4.00', None),
        (5, 11, '0.00', None),
        (6, 12, '5.00', 'PLN'),
    ]
    scratch.execute(
        text(
            'INSERT INTO recipe_ingredients '
            '(id, recipe_id, price, price_currency) '
            'VALUES (:id, :recipe, :price, :currency)'
        ),
        [
            {
                'id': uuid.UUID(int=n),
                'recipe': uuid.UUID(int=recipe),
                'price': price,
                'currency': currency,
            }
            for n, recipe, price, currency in rows
        ],
    )
    scratch.commit()

    with Operations.context(MigrationContext.configure(scratch)):
        revision.upgrade()
        revision.upgrade()  # a replay finds nothing more to write
        revision.downgrade()

    stored = {
        row.id: row.price_currency
        for row in scratch.execute(
            text('SELECT id, price_currency FROM recipe_ingredients')
        )
    }
    assert stored == {
        uuid.UUID(int=1): 'PLN',
        uuid.UUID(int=2): 'USD',  # a currency of its own is never overwritten
        uuid.UUID(int=3): None,  # nothing priced, nothing to name
        uuid.UUID(int=4): 'EUR',
        uuid.UUID(int=5): 'PLN',  # a stated zero is a price
        uuid.UUID(int=6): 'PLN',
    }
