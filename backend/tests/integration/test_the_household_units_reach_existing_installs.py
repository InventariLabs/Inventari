"""The revision that adds the household measures gives them to an installation with cups.

An installation that took the US kitchen measures before the household measures
were part of them gets a pinch, a clove, a cube and a sheet, each the reference
of a category of its own; one without the cup gets nothing; a measure already
there, or one someone named the same, is not doubled.
"""

from __future__ import annotations

import importlib.util
from pathlib import Path

import pytest
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext
from sqlalchemy import text

pytestmark = pytest.mark.integration

#: The four measures, by the catalogue name the seed and the revision write.
_MEASURES = ('Pinch', 'Clove', 'Cube', 'Sheet')
_IN_MEASURES = "('Pinch', 'Clove', 'Cube', 'Sheet')"


@pytest.fixture(scope='module')
def revision():
    path = (
        Path(__file__).resolve().parents[2]
        / 'migrations'
        / 'versions'
        / 'household01_household_measures_for_existing_installs.py'
    )
    spec = importlib.util.spec_from_file_location('household01', path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _measures(conn) -> dict[str, tuple[str, float, float, bool, str]]:
    rows = conn.execute(
        text(
            'SELECT u.name, u.symbol, u.factor, u.rounding, u.is_reference, '
            'c.name FROM uoms u JOIN uom_categories c ON c.id = u.category_id '
            f'WHERE u.name IN {_IN_MEASURES}'
        )
    ).all()
    return {
        name: (symbol, float(factor), float(rounding), is_reference, category)
        for name, symbol, factor, rounding, is_reference, category in rows
    }


def _household_categories(conn) -> int:
    return conn.execute(
        text(f'SELECT count(*) FROM uom_categories WHERE name IN {_IN_MEASURES}')
    ).scalar()


def _kitchen_without_household(conn, *, cup: str) -> None:
    """Leave only a cup (named *cup*) of the kitchen measures, in Volume."""
    conn.execute(
        text(f"DELETE FROM uoms WHERE name IN {_IN_MEASURES} OR name = 'Cup (US)'")
    )
    conn.execute(text(f'DELETE FROM uom_categories WHERE name IN {_IN_MEASURES}'))
    category = conn.execute(
        text("SELECT id FROM uom_categories WHERE name = 'Volume' LIMIT 1")
    ).scalar()
    if category is None:
        category = conn.execute(
            text(
                'INSERT INTO uom_categories (id, name) '
                "VALUES (gen_random_uuid(), 'Volume') RETURNING id"
            )
        ).scalar()
    conn.execute(
        text(
            'INSERT INTO uoms (id, category_id, name, symbol, factor, '
            'is_reference, is_system, rounding) VALUES '
            '(gen_random_uuid(), :c, :n, :s, 236.588, false, true, 0.001)'
        ),
        {'c': category, 'n': cup, 's': 'cup'},
    )


def _upgrade(revision, conn) -> None:
    with Operations.context(MigrationContext.configure(conn)):
        revision.upgrade()


def test_an_installation_with_cups_gets_each_household_measure_once(
    revision, db_session
):
    conn = db_session.connection()
    _kitchen_without_household(conn, cup='Cup (US)')

    _upgrade(revision, conn)
    _upgrade(revision, conn)  # a replay adds nothing

    measures = _measures(conn)
    assert set(measures) == set(_MEASURES)
    for name in _MEASURES:
        symbol, factor, rounding, is_reference, category = measures[name]
        assert symbol == name.lower()
        assert factor == pytest.approx(1.0)
        assert rounding == pytest.approx(1.0)
        assert is_reference is True
        assert category == name
    assert _household_categories(conn) == 4


def test_an_installation_without_cups_gets_no_household_measures(revision, db_session):
    conn = db_session.connection()
    _kitchen_without_household(conn, cup='Cup (QA)')

    _upgrade(revision, conn)

    assert _measures(conn) == {}
    assert _household_categories(conn) == 0


def test_a_measure_someone_already_named_is_not_doubled(revision, db_session):
    conn = db_session.connection()
    _kitchen_without_household(conn, cup='Cup (US)')
    volume = conn.execute(
        text("SELECT id FROM uom_categories WHERE name = 'Volume' LIMIT 1")
    ).scalar()
    conn.execute(
        text(
            'INSERT INTO uoms (id, category_id, name, symbol, factor, '
            'is_reference, is_system, rounding) VALUES '
            "(gen_random_uuid(), :c, 'Pinch', 'szczypta', 1, false, false, 1)"
        ),
        {'c': volume},
    )

    _upgrade(revision, conn)

    symbols = (
        conn.execute(text("SELECT symbol FROM uoms WHERE name = 'Pinch'"))
        .scalars()
        .all()
    )
    assert symbols == ['szczypta']
    assert (
        conn.execute(
            text("SELECT count(*) FROM uom_categories WHERE name = 'Pinch'")
        ).scalar()
        == 0
    )
    assert set(_measures(conn)) == set(_MEASURES)
