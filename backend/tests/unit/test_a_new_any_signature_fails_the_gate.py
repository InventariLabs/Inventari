"""Signatures typed ``Any`` and imports inside functions only become fewer."""

from __future__ import annotations

import ast
import importlib.util
import json
from pathlib import Path
from types import ModuleType

import pytest

_SCRIPT = (
    Path(__file__).resolve().parents[2] / 'scripts' / 'check_signature_ratchets.py'
)


@pytest.fixture
def gate(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> ModuleType:
    """The gate, reading a tree and a baseline of the test's own."""
    spec = importlib.util.spec_from_file_location('check_signature_ratchets', _SCRIPT)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    monkeypatch.setattr(module, '_ROOT', tmp_path)
    monkeypatch.setattr(module, 'BASELINE', tmp_path / 'baseline.json')
    monkeypatch.setattr(
        module,
        'tracked_files',
        lambda: sorted(p.name for p in tmp_path.glob('*.py')),
    )
    return module


@pytest.mark.unit
@pytest.mark.parametrize(
    'source',
    [
        'def f(x: Any) -> None: ...\n',
        'def f() -> Any: ...\n',
        'def f(x: dict[str, Any]) -> None: ...\n',
        'async def f() -> list[typing.Any] | None: ...\n',
        'def f(*args: Any) -> None: ...\n',
        'def f(**kwargs: Any) -> None: ...\n',
        "def f(x: 'dict[str, Any]') -> None: ...\n",
        'class C:\n    def f(self, x: Any, y: Any) -> Any: ...\n',
    ],
)
def test_a_signature_with_any_is_counted_once(gate: ModuleType, source: str) -> None:
    assert len(list(gate.any_signatures(ast.parse(source)))) == 1


@pytest.mark.unit
@pytest.mark.parametrize(
    'source',
    [
        'def f(x: object) -> str: ...\n',
        'def f(x: AnyUrl) -> None: ...\n',
        'x: Any = 1\n',
        'def f() -> None:\n    x: dict[str, Any] = {}\n',
    ],
)
def test_any_outside_a_signature_is_not_counted(gate: ModuleType, source: str) -> None:
    assert list(gate.any_signatures(ast.parse(source))) == []


@pytest.mark.unit
def test_only_application_imports_inside_functions_are_counted(
    gate: ModuleType,
) -> None:
    source = (
        'import app.config\n'
        'if TYPE_CHECKING:\n'
        '    from app.models import Item\n'
        'def f():\n'
        '    import json\n'
        '    from application import x\n'
        '    from app.services import a, b\n'
        '    from . import c\n'
        '    def g():\n'
        '        import app.database\n'
    )

    assert list(gate.local_imports(ast.parse(source))) == [7, 8, 10]


@pytest.mark.unit
@pytest.mark.parametrize(
    ('path', 'counted'),
    [
        ('backend/app/services/a.py', True),
        ('backend/app/modules/m/tests/integration/helpers.py', False),
        ('backend/app/modules/m/migrations/versions/a.py', False),
        ('backend/app/core/testing.py', True),
        ('backend/app/core/conftest.py', False),
        ('backend/app/modules/m/manifest.json', False),
    ],
)
def test_tests_and_migrations_are_left_out(
    gate: ModuleType, path: str, counted: bool
) -> None:
    assert gate.is_production(path) is counted


@pytest.mark.unit
def test_a_count_above_the_recorded_one_fails(gate: ModuleType, tmp_path: Path) -> None:
    (tmp_path / 'a.py').write_text('def f(x: Any) -> None: ...\n')
    assert gate.main(['--write-baseline']) == 0
    assert gate.main([]) == 0

    (tmp_path / 'a.py').write_text('def f(x: Any) -> None: ...\ndef g() -> Any: ...\n')

    assert gate.main([]) == 1


@pytest.mark.unit
def test_a_new_file_starts_at_zero(gate: ModuleType, tmp_path: Path) -> None:
    assert gate.main(['--write-baseline']) == 0
    (tmp_path / 'new.py').write_text('def f():\n    from app import x\n')

    assert gate.main([]) == 1


@pytest.mark.unit
def test_the_record_is_never_rewritten_upwards(
    gate: ModuleType, tmp_path: Path
) -> None:
    (tmp_path / 'a.py').write_text('def f() -> None: ...\n')
    assert gate.main(['--write-baseline']) == 0
    (tmp_path / 'a.py').write_text('def f() -> Any: ...\n')

    assert gate.main(['--write-baseline']) == 1
    assert json.loads((tmp_path / 'baseline.json').read_text())['any_signatures'] == {}


@pytest.mark.unit
def test_a_function_moved_to_another_file_can_be_recorded(
    gate: ModuleType, tmp_path: Path
) -> None:
    (tmp_path / 'a.py').write_text('def f() -> Any: ...\n')
    assert gate.main(['--write-baseline']) == 0
    (tmp_path / 'a.py').rename(tmp_path / 'b.py')

    assert gate.main([]) == 1
    assert gate.main(['--write-baseline']) == 0
    assert gate.main([]) == 0
