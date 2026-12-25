"""The migration gate refuses what holds a large table up, and nothing else."""

from __future__ import annotations

import importlib.util
from pathlib import Path
from types import ModuleType

import pytest

_BACKEND = Path(__file__).resolve().parents[2]
_SCRIPT = _BACKEND / 'scripts' / 'check_blocking_migrations.py'
_NEW = 'backend/migrations/versions/new01_a_revision.py'


@pytest.fixture(scope='module')
def gate() -> ModuleType:
    spec = importlib.util.spec_from_file_location('check_blocking_migrations', _SCRIPT)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _upgrade(*lines: str, before: str = '') -> str:
    body = ''.join(f'    {line}\n' for line in lines)
    return f'{before}\ndef upgrade():\n{body}\ndef downgrade():\n    pass\n'


_BATCHED = _upgrade(
    'with op.get_context().autocommit_block():',
    '    conn = op.get_bind()',
    '    last = _FIRST_ID',
    '    while True:',
    '        moved = conn.exec_driver_sql(',
    "            'WITH batch AS (SELECT id FROM widgets WHERE id > %s '",
    "            'AND label IS NULL ORDER BY id LIMIT %s) '",
    "            'UPDATE widgets SET label = lower(name) FROM batch '",
    "            'WHERE widgets.id = batch.id RETURNING widgets.id',",
    '            (last, 5000),',
    '        ).fetchall()',
    '        if not moved:',
    '            break',
    '        last = max(row[0] for row in moved)',
    before="_FIRST_ID = '00000000-0000-0000-0000-000000000000'\n",
)
_CONCURRENT = _upgrade(
    'with op.get_context().autocommit_block():',
    '    op.get_bind().exec_driver_sql(',
    "        f'CREATE INDEX CONCURRENTLY IF NOT EXISTS {_INDEX} '",
    "        'ON widgets (organization_id, name)'",
    '    )',
    before="_INDEX = 'ix_widgets_org_name'\n",
)
_PAGED = """
_PAGE = sa.text('SELECT id FROM {read} WHERE id > :after ORDER BY id LIMIT :limit')
_FILL = sa.text('UPDATE widgets SET label = name WHERE {key}')

def upgrade():
    with op.get_context().autocommit_block():
        conn = op.get_bind()
        while ids := [row.id for row in conn.execute(_PAGE, {{'after': 0}})]:
            conn.execute(_FILL, {{'ids': ids}})
"""


@pytest.mark.parametrize(
    'source',
    [
        pytest.param(
            _upgrade("op.create_index('ix_w', 'widgets', ['name'])"), id='operation'
        ),
        pytest.param(
            _upgrade("op.create_index('ix_w', table_name='widgets', columns=['name'])"),
            id='table-by-keyword',
        ),
        pytest.param(
            _upgrade(
                "op.create_index('ix_w', 'widgets', ['name'], "
                'postgresql_concurrently=False)'
            ),
            id='concurrently-false',
        ),
        pytest.param(
            _upgrade("op.execute('CREATE UNIQUE INDEX ix_w ON widgets (name)')"),
            id='sql',
        ),
        pytest.param(
            _upgrade(
                'for name, table in _INDEXES:',
                "    op.execute(f'CREATE INDEX IF NOT EXISTS {name} ON {table} (name)')",
                before="_INDEXES = (('ix_w', 'widgets'),)\n",
            ),
            id='names-from-a-loop',
        ),
        pytest.param(
            _upgrade(
                "_index('widgets')",
                before=(
                    'def _index(table):\n'
                    "    op.create_index(f'ix_{table}', table, ['name'])\n"
                ),
            ),
            id='helper',
        ),
        pytest.param(
            _upgrade("op.create_unique_constraint('uq_w', 'widgets', ['name'])"),
            id='unique-constraint',
        ),
        pytest.param(
            _upgrade(
                "op.execute('ALTER TABLE widgets ADD CONSTRAINT uq UNIQUE (name)')"
            ),
            id='unique-constraint-in-sql',
        ),
        pytest.param(
            _upgrade(
                "op.add_column('widgets', sa.Column('code', sa.Text(), index=True))"
            ),
            id='indexed-column',
        ),
    ],
)
def test_a_plain_index_on_an_existing_table_is_found(
    gate: ModuleType, source: str
) -> None:
    assert list(gate.scan(source)) == ['index widgets']


@pytest.mark.parametrize(
    'source',
    [
        pytest.param(_upgrade("op.execute('UPDATE widgets SET a = 1')"), id='update'),
        pytest.param(
            _upgrade("op.execute('DELETE FROM widgets WHERE a IS NULL')"), id='delete'
        ),
        pytest.param(
            _upgrade(
                "op.execute('WITH x AS (SELECT 1) UPDATE widgets AS w SET a = 1 FROM x')"
            ),
            id='cte',
        ),
        pytest.param(
            _upgrade(
                'with op.get_context().autocommit_block():',
                "    op.execute('UPDATE widgets SET a = 1')",
            ),
            id='autocommit-without-a-batch',
        ),
        pytest.param(
            _BATCHED.replace('with op.get_context().autocommit_block():', 'if True:'),
            id='batches-in-one-transaction',
        ),
        pytest.param(
            _upgrade(
                'with op.get_context().autocommit_block():',
                "    op.execute('UPDATE widgets SET a = (SELECT b FROM c LIMIT 1)')",
            ),
            id='limit-one-is-no-batch',
        ),
        pytest.param(
            _upgrade(
                'with op.get_context().autocommit_block():',
                "    op.execute('SELECT 1 LIMIT 50; UPDATE widgets SET a = 1')",
            ),
            id='limit-of-another-statement',
        ),
        pytest.param(
            _PAGED.format(read='widgets', key='owner_id = ANY(:ids)'),
            id='page-of-another-key',
        ),
        pytest.param(
            _PAGED.format(read='owners', key='id = ANY(:ids)'),
            id='page-of-another-table',
        ),
        pytest.param(
            _upgrade("op.execute('DO $$ BEGIN UPDATE widgets SET a = 1; END $$')"),
            id='do-block',
        ),
        pytest.param(
            _upgrade('op.execute(sa.update(_WIDGETS).values(a=1))').replace(
                '\ndef upgrade', "_WIDGETS = sa.table('widgets')\ndef upgrade", 1
            ),
            id='sqlalchemy-construct',
        ),
        pytest.param(
            _upgrade(
                'if op.get_bind():',
                "    sql = 'UPDATE widgets SET a = 1'",
                'else:',
                "    sql = 'SELECT 1'",
                'op.execute(sql)',
            ),
            id='one-side-of-a-branch',
        ),
        pytest.param(
            _upgrade(
                'for name, sql in _STATEMENTS.items():',
                '    op.execute(sql)',
                before="_STATEMENTS = {'a': 'UPDATE widgets SET a = 1'}\n",
            ),
            id='statement-from-a-dict',
        ),
    ],
)
def test_an_unbatched_update_or_delete_is_found(gate: ModuleType, source: str) -> None:
    assert list(gate.scan(source)) == ['rows widgets']


@pytest.mark.parametrize(
    'source',
    [
        pytest.param(_CONCURRENT, id='concurrent-index'),
        pytest.param(_BATCHED, id='batched-update'),
        pytest.param(
            _PAGED.format(read='widgets', key='id = ANY(:ids)'), id='update-by-page'
        ),
        pytest.param(
            _upgrade(
                "op.create_table('widgets', sa.Column('id', sa.Uuid()))",
                "op.create_index('ix_w', 'widgets', ['name'])",
                "op.execute('UPDATE widgets SET a = 1')",
            ),
            id='created-here',
        ),
        pytest.param(
            _upgrade(
                "op.execute('CREATE TABLE IF NOT EXISTS widgets (id uuid)')",
                "op.execute('CREATE INDEX ix_w ON widgets (id)')",
            ),
            id='created-here-in-sql',
        ),
        pytest.param(
            _upgrade(
                "op.execute('ALTER TABLE widgets ADD CONSTRAINT uq UNIQUE USING INDEX i')"
            ),
            id='constraint-from-a-built-index',
        ),
        pytest.param(
            _upgrade(
                "op.execute('INSERT INTO w (id) VALUES (1) ON CONFLICT DO UPDATE SET a = 1')",
                "op.execute('SELECT id FROM w FOR UPDATE OF w')",
                "op.execute('CREATE TRIGGER t AFTER UPDATE ON w EXECUTE FUNCTION f()')",
                "op.execute('CREATE FUNCTION f() AS $$ UPDATE w SET a = 1; $$')",
                "op.execute('SELECT 1 -- UPDATE w SET a = 1')",
            ),
            id='update-in-other-statements',
        ),
        pytest.param(
            'def upgrade():\n    pass\n\n'
            'def downgrade():\n'
            "    op.create_index('ix_w', 'widgets', ['name'])\n"
            "    op.execute('UPDATE widgets SET a = 1')\n",
            id='downgrade',
        ),
    ],
)
def test_the_documented_forms_pass(gate: ModuleType, source: str) -> None:
    assert gate.scan(source) == {}


def test_a_table_created_only_on_the_way_down_excuses_nothing(gate: ModuleType) -> None:
    source = (
        "def upgrade():\n    op.create_index('ix_w', 'widgets', ['name'])\n\n"
        "def downgrade():\n    op.create_table('widgets')\n"
    )
    assert list(gate.scan(source)) == ['index widgets']


def test_what_cannot_be_read_is_refused(gate: ModuleType) -> None:
    source = _upgrade(
        'op.create_table(_name())',
        "op.create_index('ix_w', _name(), ['name'])",
        'op.execute(_name.statement)',
    )
    assert set(gate.scan(source)) == {'index ?', 'sql'}


@pytest.mark.parametrize(
    ('revision', 'found'),
    [
        ('migrations/versions/notifinbox01_*.py', []),
        ('app/modules/warehouse/migrations/versions/doc_damaged_layers01_*.py', []),
        ('app/modules/recipes/migrations/versions/016_*.py', []),
        ('app/modules/recipes/migrations/versions/019_*.py', []),
        ('app/modules/maker/migrations/versions/018_*.py', []),
        (
            'app/modules/purchase_orders/migrations/versions/po_received_unit01_*.py',
            ['rows purchase_order_lines', 'rows purchase_orders'],
        ),
        (
            'app/modules/recipes/migrations/versions/017_*.py',
            ['rows meal_plan_entries'],
        ),
        ('app/modules/recipes/migrations/versions/018_*.py', ['index recipes']),
        (
            'app/modules/maker/migrations/versions/026_*.py',
            ['rows product_templates'],
        ),
    ],
)
def test_the_shipped_revisions_read_as_documented(
    gate: ModuleType, revision: str, found: list[str]
) -> None:
    (path,) = _BACKEND.glob(revision)
    assert sorted(gate.scan(path.read_text(encoding='utf-8'))) == found


def test_the_message_names_the_file_and_the_documented_form(gate: ModuleType) -> None:
    index = _upgrade("op.create_index('ix_w', 'widgets', ['name'])")
    rows = _upgrade("op.execute('UPDATE widgets SET a = 1')")

    (about_index,), _ = gate.check({_NEW: index}, {})
    (about_rows,), _ = gate.check({_NEW: rows}, {})

    assert about_index.startswith(f'{_NEW}:3: ')
    assert 'CREATE INDEX CONCURRENTLY' in about_index
    assert about_rows.startswith(f'{_NEW}:3: ')
    assert 'WITH batch AS' in about_rows


def test_an_exception_is_accepted_for_its_table_and_with_a_reason(
    gate: ModuleType,
) -> None:
    def failures(line: str) -> list[str]:
        source = f'"""a revision\n\n{line}\n\nRevision ID: new01\n"""\n' + _upgrade(
            "op.execute('UPDATE widgets SET a = 1')"
        )
        return gate.check({_NEW: source}, {})[0]

    assert failures('Blocks writes to widgets: one row per\norganization.') == []
    assert failures('Blocks writes to widgets:\none row per organization.') == []
    assert len(failures('Blocks writes to gadgets: one row per organization.')) == 1

    unexplained = failures('Blocks writes to widgets:')
    assert any('gives no reason' in failure for failure in unexplained)
    assert any('without batches' in failure for failure in unexplained)


def test_the_baseline_excuses_what_it_records_and_only_shrinks(
    gate: ModuleType, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(gate, 'BASELINE', tmp_path / 'baseline.json')
    old = {_NEW: _upgrade("op.execute('UPDATE widgets SET a = 1')")}
    frozen = {_NEW: ['rows widgets']}
    assert gate.check(old, frozen) == ([], frozen)

    monkeypatch.setattr(gate, 'read_revisions', lambda: old)
    gate.write_baseline({})
    assert gate.main(['--write-baseline']) == 1
    assert gate.read_baseline() == {}

    gate.write_baseline(frozen)
    monkeypatch.setattr(gate, 'read_revisions', lambda: {_NEW: _BATCHED})
    assert gate.main([]) == 1
    assert gate.main(['--write-baseline']) == 0
    assert gate.read_baseline() == {}
    assert gate.main([]) == 0


def test_the_tree_matches_its_baseline(gate: ModuleType) -> None:
    failures, _ = gate.check(gate.read_revisions(), gate.read_baseline())
    assert failures == []
