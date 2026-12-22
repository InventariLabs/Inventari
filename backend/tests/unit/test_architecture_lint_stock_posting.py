"""Unit tests for the guardrail on a stock record's quantity.

Each refused shape is a way to reach a record and assign its number without a
posting; each accepted one assigns the ``quantity`` of something else, or
posts the change.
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
def test_a_record_assigned_without_a_posting_is_refused(tmp_path, body):
    findings = _findings(tmp_path, body)

    assert len(findings) == 1
    assert findings[0].startswith('::error')
    assert 'stock changed without a posting' in findings[0]


@pytest.mark.parametrize(
    'body',
    [
        # Posted in the same function.
        'async def f(db, item: Item):\n'
        '    item.quantity = 5\n'
        '    await _post_the_change_async(db, item, 1, 5)\n',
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
def test_a_posted_change_and_another_quantity_pass(tmp_path, body):
    assert _findings(tmp_path, body) == []


def test_a_test_sets_up_its_own_stock(tmp_path):
    body = 'def f(item: Item):\n    item.quantity = 5\n'

    assert _findings(tmp_path, body, name='modules/a/tests/test_x.py') == []


@pytest.mark.parametrize(
    'body',
    [
        # Another record is posted, this one is not.
        'async def f(db, item: Item, other: Item):\n'
        '    item.quantity = 5\n'
        '    await _post_the_change_async(db, other, 1, 5)\n',
        # Only one of two assigned records is posted.
        'async def f(db, a: Item, b: Item):\n'
        '    a.quantity = 5\n'
        '    b.quantity = 6\n'
        '    await _post_the_change_async(db, a, 1, 5)\n',
        # A posting that names no record in the call is not read as covering.
        'async def f(db, item: Item, args):\n'
        '    item.quantity = 5\n'
        '    await _post_the_change_async(*args)\n',
    ],
)
def test_a_posting_of_another_record_does_not_cover_the_write(tmp_path, body):
    findings = _findings(tmp_path, body)

    assert len(findings) == 1
    assert 'stock changed without a posting' in findings[0]


def test_a_posting_that_names_the_record_by_keyword_covers_it(tmp_path):
    body = (
        'async def f(db, item: Item):\n'
        '    item.quantity = 5\n'
        '    await _post_the_change_async(db, item=item, old_quantity=1)\n'
    )

    assert _findings(tmp_path, body) == []


def test_a_second_write_in_a_function_is_judged_on_its_own(tmp_path):
    body = (
        'async def f(db, item: Item, other: Item):\n'
        '    item.quantity = 5\n'
        '    await _post_the_change_async(db, item, 1, 5)\n'
        '    other.quantity = 6\n'
    )

    (finding,) = _findings(tmp_path, body)
    assert 'other.quantity' in finding


@pytest.mark.parametrize(
    'body',
    [
        # Posted on a condition the write does not share.
        'async def f(db, item: Item, changed):\n'
        '    item.quantity = 5\n'
        '    if changed:\n'
        '        await _post_the_change_async(db, item, 1, 5)\n',
        # Posted in the other branch.
        'async def f(db, item: Item, flag):\n'
        '    if flag:\n'
        '        item.quantity = 5\n'
        '    else:\n'
        '        await _post_the_change_async(db, item, 1, 5)\n',
        'async def f(db, item: Item, flag):\n'
        '    item.quantity = 5\n'
        '    if flag:\n'
        '        return\n'
        '    await _post_the_change_async(db, item, 1, 5)\n',
        # A loop that may run no time, and a function nobody has to call.
        'async def f(db, item: Item, rows):\n'
        '    item.quantity = 5\n'
        '    for row in rows:\n'
        '        await _post_the_change_async(db, item, 1, 5)\n',
        'async def f(db, item: Item):\n'
        '    item.quantity = 5\n'
        '    async def later():\n'
        '        await _post_the_change_async(db, item, 1, 5)\n',
        # Posted before the write, so the journal never hears of it.
        'async def f(db, item: Item):\n'
        '    await _post_the_change_async(db, item, 1, 5)\n'
        '    item.quantity = 6\n',
        'async def f(db, items: list[Item], flag):\n'
        '    for item in items:\n'
        '        item.quantity = 5\n'
        '        if flag:\n'
        '            continue\n'
        '        await _post_the_change_async(db, item, 1, 5)\n',
        'async def f(db, items: list[Item], flag):\n'
        '    for item in items:\n'
        '        item.quantity = 5\n'
        '        if flag:\n'
        '            break\n'
        '        await _post_the_change_async(db, item, 1, 5)\n',
        # The name means another record by the time it is posted.
        'async def f(db, item: Item, other: Item):\n'
        '    item.quantity = 5\n'
        '    item = other\n'
        '    await _post_the_change_async(db, item, 1, 5)\n',
        # Every record is changed and only the last one posted.
        'async def f(db, items: list[Item]):\n'
        '    for item in items:\n'
        '        item.quantity = 5\n'
        '    await _post_the_change_async(db, item, 1, 5)\n',
    ],
)
def test_a_posting_the_write_can_miss_does_not_cover_it(tmp_path, body):
    assert len(_findings(tmp_path, body)) == 1


@pytest.mark.parametrize(
    'body',
    [
        # The writer's own opt-out: a caller that posts for itself.
        'async def f(db, item: Item, post_the_change):\n'
        '    item.quantity = 5\n'
        '    if post_the_change:\n'
        '        await _post_the_change_async(db, item, 1, 5)\n',
        # Written and posted under the same condition.
        'async def f(db, item: Item, flag):\n'
        '    if flag:\n'
        '        item.quantity = 5\n'
        '        await _post_the_change_async(db, item, 1, 5)\n',
        'async def f(db, items: list[Item]):\n'
        '    for item in items:\n'
        '        item.quantity = 5\n'
        '        await _post_the_change_async(db, item, 1, 5)\n',
        # One record changed line by line, then posted once.
        'async def f(db, item: Item, lines):\n'
        '    for line in lines:\n'
        '        if line.last:\n'
        '            break\n'
        '        item.quantity -= line.taken\n'
        '        if not item.quantity:\n'
        '            break\n'
        '    await _post_the_change_async(db, item, 1, 5)\n',
    ],
)
def test_a_posting_reached_with_the_write_covers_it(tmp_path, body):
    assert _findings(tmp_path, body) == []


def test_the_tree_posts_every_change_it_makes():
    assert _check_stock_posting(APP_ROOT) == []
