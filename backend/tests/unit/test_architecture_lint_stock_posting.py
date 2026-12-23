"""Unit tests for the guardrail on a stock record's quantity.

Each refused shape is a way to reach a record and assign its number outside the
shared writer; each accepted one assigns the ``quantity`` of something else.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from app.core.architecture_lint._constants import APP_ROOT
from app.core.architecture_lint._quality_checks_stock_posting import (
    _check_stock_posting,
)

_IMPORT = 'from app.models.item import Item\n\n\n'


def _findings(tmp_path: Path, source: str, name: str = 'services/x.py') -> list[str]:
    target = tmp_path / name
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(_IMPORT + source, encoding='utf-8')
    return _check_stock_posting(tmp_path)


@pytest.mark.parametrize(
    'body',
    [
        'async def f(db, item: Item):\n    item.quantity = 5\n',
        'async def f(db, item: Item | None):\n    item.quantity -= 5\n',
        'async def f(db, item: Item, line):\n    line.x = item.quantity = 5\n',
        'async def f(db, item: Item):\n    item.quantity, a = 5, 6\n',
        'async def f(db, i):\n    r = await db.get(Item, i)\n    r.quantity = 5\n',
        'async def f(db):\n'
        '    stmt = select(Item).where(Item.id == 1).with_for_update()\n'
        '    r = (await db.execute(stmt)).scalar_one()\n'
        '    r.quantity = 5\n',
        'async def f(db):\n'
        '    for r in (await db.scalars(select(Item))).all():\n'
        '        r.quantity = 5\n',
        'def f(items: list[Item]):\n    for r in items:\n        r.quantity = 5\n',
        'async def load() -> Item: ...\n\n\n'
        'async def f():\n    r = await load()\n    r.quantity = 5\n',
        # A new unit and its number together are still an unposted change.
        'def f(item: Item, unit):\n    item.quantity = 5\n    item.uom_id = unit\n',
    ],
)
def test_a_record_assigned_outside_the_writer_is_refused(tmp_path, body):
    findings = _findings(tmp_path, body)

    assert len(findings) == 1
    assert findings[0].startswith('::error')
    assert 'stock changed without a posting' in findings[0]


@pytest.mark.parametrize(
    'body',
    [
        # Another table's quantity, in a file that reads records too.
        'async def f(db, item: Item, line: DocumentLine):\n'
        '    line.quantity = item.quantity\n',
        'async def f(db, i):\n'
        '    layer = await layer_of(db, await db.get(Item, i))\n'
        '    layer.quantity = 5\n',
        # A name that stopped being a record.
        'def f(row: Item, line):\n    row = line\n    row.quantity = 5\n',
        'class Row:\n    def __init__(self, item: Item):\n        self.quantity = 5\n',
    ],
)
def test_the_quantity_of_something_else_passes(tmp_path, body):
    assert _findings(tmp_path, body) == []


def test_a_test_sets_up_its_own_stock(tmp_path):
    body = 'def f(item: Item):\n    item.quantity = 5\n'

    assert _findings(tmp_path, body, name='modules/a/tests/test_x.py') == []


@pytest.mark.parametrize(
    'body',
    [
        'async def f(db, item: Item):\n'
        '    item.quantity = 5\n'
        '    await _post_the_change_async(db, item, 1, 5)\n',
        # The writer's switch has no meaning in another function.
        'async def f(db, item: Item, post_the_change):\n'
        '    item.quantity = 5\n'
        '    if post_the_change:\n'
        '        await _post_the_change_async(db, item, 1, 5)\n',
        # The posting is missed when the call before it fails.
        'async def f(db, item: Item):\n'
        '    try:\n'
        '        item.quantity = 5\n'
        '        await notify(db)\n'
        '        await _post_the_change_async(db, item, 1, 5)\n'
        '    except ValueError:\n'
        '        pass\n',
        'async def f(db, item: Item, other: Item):\n'
        '    item.quantity = 5\n'
        '    await _post_the_change_async(db, other, 1, 5)\n',
    ],
)
def test_a_posting_beside_the_write_does_not_excuse_it(tmp_path, body):
    assert len(_findings(tmp_path, body)) == 1


_WRITER_FILE = 'services/items/_stock_quant.py'
_WRITER = (
    'async def apply_quantity_change_async(db, item: Item, other: Item, new):\n'
    '    item.quantity = new\n'
)


def test_the_shared_writer_assigns_its_record_once(tmp_path):
    assert _findings(tmp_path, _WRITER, name=_WRITER_FILE) == []


@pytest.mark.parametrize(
    ('body', 'name'),
    [
        (_WRITER + '    other.quantity = new\n', _WRITER_FILE),
        (_WRITER + '    item.quantity = 0\n', _WRITER_FILE),
        (_WRITER.replace('item.q', 'other.q'), _WRITER_FILE),
        # The writer's name in another file, another function in its file.
        (_WRITER, 'modules/a/_stock_quant.py'),
        (_WRITER.replace('apply_', 'restate_'), _WRITER_FILE),
    ],
)
def test_nothing_else_borrows_the_writers_place(tmp_path, body, name):
    assert len(_findings(tmp_path, body, name=name)) == 1


def test_the_tree_changes_stock_only_in_the_writer():
    assert _check_stock_posting(APP_ROOT) == []
