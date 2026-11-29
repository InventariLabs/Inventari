"""The wall-clock gate counts the reads made without the held clock, and no others."""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path
from types import ModuleType

import pytest

_SCRIPT = Path(__file__).resolve().parents[2] / 'scripts' / 'check_wall_clock_reads.py'
_PATH = 'backend/tests/integration/test_t.py'


def _load() -> ModuleType:
    spec = importlib.util.spec_from_file_location('check_wall_clock_reads', _SCRIPT)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture(scope='module')
def gate() -> ModuleType:
    return _load()


@pytest.mark.parametrize(
    'source',
    [
        'from datetime import date\ndef test_x():\n    date.today()\n',
        'from datetime import UTC, datetime\ndef test_x():\n    datetime.now(UTC)\n',
        'from datetime import datetime as dt\ndef test_x():\n    dt.utcnow()\n',
        'import datetime\ndef test_x():\n    datetime.datetime.today()\n',
        'import datetime as d\ndef test_x():\n    d.date.today()\n',
        'import time\ndef test_x():\n    time.time()\n',
        'from time import time_ns\ndef _stamp():\n    return time_ns()\n',
        ('def test_x():\n    from app.core.datetimes import utc_now\n    utc_now()\n'),
    ],
)
def test_a_read_of_the_moving_clock_is_counted(gate: ModuleType, source: str) -> None:
    assert len(gate.scan(source)) == 1


@pytest.mark.parametrize(
    'source',
    [
        # a database's now() and an object that merely has the method
        'from sqlalchemy import func\ndef test_x():\n    func.now()\n',
        'def test_x(clock):\n    clock.now()\n',
        # a read that is only text
        'def test_x():\n    assert "date.today()" in "date.today()"\n',
        # the fixture itself
        (
            'import pytest, time_machine\n'
            'from datetime import UTC, datetime\n'
            '@pytest.fixture\n'
            'def frozen_clock():\n'
            '    with time_machine.travel(datetime.now(UTC), tick=False) as t:\n'
            '        yield t\n'
        ),
    ],
)
def test_what_is_no_read_of_the_moving_clock(gate: ModuleType, source: str) -> None:
    assert gate.scan(source) == []


@pytest.mark.parametrize(
    'source',
    [
        (
            "pytestmark = pytest.mark.usefixtures('frozen_clock')\n"
            'def test_x():\n    date.today()\n'
        ),
        (
            'pytestmark = [pytest.mark.integration, '
            "pytest.mark.usefixtures('frozen_clock')]\n"
            'def _day():\n    return date.today()\n'
        ),
        (
            "@pytest.mark.usefixtures('frozen_clock')\n"
            'class TestX:\n    def test_x(self):\n        date.today()\n'
        ),
        (
            'class TestX:\n'
            "    pytestmark = pytest.mark.usefixtures('frozen_clock')\n"
            '    def test_x(self):\n        date.today()\n'
        ),
        "@pytest.mark.usefixtures('frozen_clock')\ndef test_x():\n    date.today()\n",
        'def test_x(frozen_clock):\n    date.today()\n',
        (
            'import time_machine\n'
            'def test_x():\n'
            '    with time_machine.travel(0):\n'
            '        date.today()\n'
        ),
    ],
)
def test_a_read_under_the_held_clock_is_not_counted(
    gate: ModuleType, source: str
) -> None:
    assert gate.scan('import pytest\nfrom datetime import date\n' + source) == []


def test_a_held_class_holds_no_other_test(gate: ModuleType) -> None:
    source = (
        'import pytest\n'
        'from datetime import date\n'
        "@pytest.mark.usefixtures('frozen_clock')\n"
        'class TestHeld:\n    def test_x(self):\n        date.today()\n'
        'def test_y():\n    date.today()\n'
    )
    assert gate.scan(source) == [8]


def test_the_moment_a_travel_starts_from_is_a_read(gate: ModuleType) -> None:
    source = (
        'import time_machine\n'
        'from datetime import UTC, datetime\n'
        'def test_x():\n'
        '    with time_machine.travel(datetime.now(UTC)):\n'
        '        pass\n'
    )
    assert gate.scan(source) == [4]


def _entry(reads: int, reason: str = 'Orders its own stamps.') -> dict:
    return {'reads': reads, 'reason': reason}


def test_a_new_read_fails_and_the_recorded_ones_pass(gate: ModuleType) -> None:
    baseline = {_PATH: _entry(1)}
    assert gate.check({_PATH: [3]}, baseline) == ([], [])
    failures, _ = gate.check({_PATH: [3, 9]}, baseline)
    assert len(failures) == 1 and '2 reads' in failures[0] and '3, 9' in failures[0]


def test_a_new_file_starts_at_none(gate: ModuleType) -> None:
    failures, _ = gate.check({_PATH: [3]}, {})
    assert len(failures) == 1 and '0 recorded' in failures[0]


def test_an_entry_without_a_reason_fails(gate: ModuleType) -> None:
    failures, _ = gate.check({_PATH: [3]}, {_PATH: _entry(1, '  ')})
    assert len(failures) == 1 and 'no reason' in failures[0]


def test_a_fallen_count_is_reported_and_not_failed(gate: ModuleType) -> None:
    failures, fallen = gate.check({}, {_PATH: _entry(2)})
    assert failures == []
    assert fallen == [f'{_PATH}: 0 reads, 2 recorded']


def test_writing_the_baseline_keeps_reasons_and_leaves_a_new_one_empty(
    gate: ModuleType,
) -> None:
    new = 'backend/tests/unit/test_new.py'
    gone = 'backend/tests/unit/test_gone.py'
    written = gate.rewrite(
        {_PATH: [3], new: [5, 6]}, {_PATH: _entry(4, 'Kept.'), gone: _entry(1)}
    )
    assert written == {_PATH: _entry(1, 'Kept.'), new: _entry(2, '')}


def test_the_gate_runs_over_the_tree_it_is_given(
    gate: ModuleType,
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    baseline = tmp_path / 'wall-clock-baseline.json'
    monkeypatch.setattr(gate, '_BASELINE', baseline)
    source = 'from datetime import date\ndef test_x():\n    date.today()\n'
    monkeypatch.setattr(gate, 'tracked_tests', lambda: {_PATH: source})

    assert gate.main([]) == 1
    assert gate.main(['--write-baseline']) == 0
    assert gate.main([]) == 1, 'a new entry has no reason yet'
    written = json.loads(baseline.read_text())
    written[_PATH]['reason'] = 'Orders its own stamps.'
    baseline.write_text(json.dumps(written))
    assert gate.main([]) == 0
    assert '1 recorded moving-clock reads' in capsys.readouterr().out
