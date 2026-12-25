"""A backend function above 25 branches is refused; those recorded only shrink."""

from __future__ import annotations

import importlib.util
import json
import sys
from pathlib import Path
from types import ModuleType

import pytest

_SCRIPTS = Path(__file__).resolve().parents[2] / 'scripts'

pytestmark = pytest.mark.unit


@pytest.fixture
def gate(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> ModuleType:
    """The gate, reading a tree and a baseline of the test's own."""
    monkeypatch.setattr(sys, 'path', [str(_SCRIPTS), *sys.path])
    spec = importlib.util.spec_from_file_location(
        'check_function_branches', _SCRIPTS / 'check_function_branches.py'
    )
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    monkeypatch.setattr(module, '_ROOT', tmp_path)
    monkeypatch.setattr(module, 'BASELINE', tmp_path / 'baseline.json')
    monkeypatch.setattr(
        module,
        'tracked_files',
        lambda: sorted(path.name for path in tmp_path.glob('*.py')),
    )
    return module


def _function(name: str, count: int) -> str:
    """The source of a function with *count* branches."""
    return f'def {name}(x):\n' + '    if x: pass\n' * (count - 1) + '    return x\n'


def _write(root: Path, **files: str) -> None:
    for name, source in files.items():
        (root / f'{name}.py').write_text(source, encoding='utf-8')


def _record(root: Path, entries: dict[str, dict[str, int]]) -> None:
    (root / 'baseline.json').write_text(json.dumps({'functions': entries}))


def _recorded(root: Path) -> dict[str, dict[str, int]]:
    body = json.loads((root / 'baseline.json').read_text())
    return dict(body['functions'])


@pytest.mark.parametrize(
    ('body', 'forks'),
    [
        ('if a: pass\n    elif b: pass\n    else: pass', 2),
        ('return a if b else c', 1),
        ('return a and b and c', 2),
        ('return a or b', 1),
        ('for i in a: pass', 1),
        ('while a: pass', 1),
        ('try: pass\n    except A: pass\n    except B: pass\n    finally: pass', 2),
        ('return [i for i in a if i if b]', 3),
        ('return {i: j for i in a for j in b}', 2),
        ('match a:\n        case 1: pass\n        case 2 if b: pass', 2),
        ('match a:\n        case 1: pass\n        case _: pass', 1),
        ('match a:\n        case _ if b: pass', 1),
        ('return lambda i: 1 if i else 2', 1),
        ('assert a\n    with b: pass\n    return a + b', 0),
    ],
)
def test_every_fork_of_a_body_is_counted(
    gate: ModuleType, tmp_path: Path, body: str, forks: int
) -> None:
    _write(tmp_path, a=f'def f(a, b, c):\n    {body}\n')
    assert gate.measure() == {('a.py', 'f'): 1 + forks}


def test_a_function_inside_a_function_is_counted_on_its_own(
    gate: ModuleType, tmp_path: Path
) -> None:
    _write(
        tmp_path,
        a=(
            'class C:\n'
            '    async def outer(self, a):\n'
            '        def inner(b):\n'
            '            return 1 if b else 2\n'
            '        return inner if a and self else None\n'
        ),
    )
    assert gate.measure() == {
        ('a.py', 'C.outer'): 3,
        ('a.py', 'C.outer.inner'): 2,
    }


def test_of_two_definitions_under_one_name_the_heavier_counts(
    gate: ModuleType, tmp_path: Path
) -> None:
    _write(tmp_path, a=_function('f', 7) + _function('f', 1))
    assert gate.measure() == {('a.py', 'f'): 7}


def test_the_limit_itself_passes_and_one_more_fails(
    gate: ModuleType, tmp_path: Path
) -> None:
    _write(tmp_path, a=_function('f', gate.LIMIT))
    assert gate.main([]) == 0
    _write(tmp_path, a=_function('f', gate.LIMIT + 1))
    assert gate.main([]) == 1


@pytest.mark.parametrize(('now', 'exit_code'), [(30, 0), (31, 1), (29, 1), (3, 1)])
def test_a_recorded_function_stands_at_its_entry_exactly(
    gate: ModuleType, tmp_path: Path, now: int, exit_code: int
) -> None:
    _record(tmp_path, {'a.py': {'f': 30}})
    _write(tmp_path, a=_function('f', now))
    assert gate.main([]) == exit_code


def test_an_entry_of_a_function_that_is_gone_fails(
    gate: ModuleType, tmp_path: Path
) -> None:
    _record(tmp_path, {'a.py': {'f': 30}})
    _write(tmp_path, a='x = 1\n')
    assert gate.main([]) == 1


def test_writing_lowers_and_removes_entries(gate: ModuleType, tmp_path: Path) -> None:
    _record(tmp_path, {'a.py': {'f': 30, 'g': 40, 'h': 50}})
    _write(tmp_path, a=_function('f', 28) + _function('g', 25))
    assert gate.main(['--write-baseline']) == 0
    assert _recorded(tmp_path) == {'a.py': {'f': 28}}
    assert gate.main([]) == 0


@pytest.mark.parametrize(
    ('recorded', 'files'),
    [
        # A frozen function that grew.
        ({'a.py': {'f': 30}}, {'a': _function('f', 31)}),
        # A new heavy function.
        ({}, {'a': _function('f', 26)}),
        # Beside one that was slimmed: what it paid is not there to inherit.
        ({'a.py': {'f': 30}}, {'a': _function('f', 5) + _function('g', 26)}),
        # Moved, and heavier for it.
        ({'a.py': {'f': 30}}, {'b': _function('f', 31)}),
        # Another function in another file.
        ({'a.py': {'f': 30}}, {'b': _function('g', 30)}),
        # Two functions for the one that left.
        ({'a.py': {'f': 30}}, {'a': _function('g', 26) + _function('h', 26)}),
    ],
)
def test_writing_refuses_to_raise_or_add_an_entry(
    gate: ModuleType,
    tmp_path: Path,
    recorded: dict[str, dict[str, int]],
    files: dict[str, str],
) -> None:
    _record(tmp_path, recorded)
    _write(tmp_path, **files)
    assert gate.main(['--write-baseline']) == 1
    assert _recorded(tmp_path) == recorded


@pytest.mark.parametrize(
    ('files', 'entries'),
    [
        ({'b': _function('f', 29)}, {'b.py': {'f': 29}}),
        ({'a': _function('g', 30)}, {'a.py': {'g': 30}}),
    ],
)
def test_a_moved_or_renamed_function_takes_its_entry_along(
    gate: ModuleType,
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
    files: dict[str, str],
    entries: dict[str, dict[str, int]],
) -> None:
    _record(tmp_path, {'a.py': {'f': 30}})
    _write(tmp_path, **files)
    assert gate.main(['--write-baseline']) == 0
    assert _recorded(tmp_path) == entries
    assert 'takes the entry of f' in capsys.readouterr().out


def test_the_first_register_takes_the_tree_as_it_stands(
    gate: ModuleType, tmp_path: Path
) -> None:
    _write(tmp_path, a=_function('f', 26) + _function('g', 25))
    assert gate.main(['--write-baseline']) == 0
    assert _recorded(tmp_path) == {'a.py': {'f': 26}}
