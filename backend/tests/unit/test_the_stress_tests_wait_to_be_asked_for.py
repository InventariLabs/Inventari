"""A stress test runs when its marker is asked for, and in no other run.

A stress test loads the database the way a load test does: the stock test with
fifty sessions holds fifty-three connections at once. That belongs with the
load tests, run on request (``make test-stress``), not in every run of the
suite: beside the other workers it takes more connections than a stock
PostgreSQL grants (``max_connections`` is 100), and the first role without
SUPERUSER to ask for one is refused.

The rule lives in a collection hook and not in ``addopts``: a ``-m`` on the
command line replaces the one in ``addopts``, so ``make test-fast``
(``-m "not slow"``) would have brought the stress tests back.
"""

from __future__ import annotations

import importlib
from pathlib import Path
from types import SimpleNamespace

import pytest

pytestmark = pytest.mark.unit

STOCK_STRESS_TEST = (
    Path(__file__).resolve().parents[2]
    / 'app/modules/warehouse/tests/integration'
    / 'test_many_hands_at_once_leave_the_stock_whole.py'
)


class _Item:
    def __init__(self, name: str, *markers: str) -> None:
        self.name = name
        self._markers = set(markers)

    def get_closest_marker(self, name: str) -> object | None:
        return object() if name in self._markers else None


def _collect(markexpr: str) -> tuple[list[str], list[str]]:
    """Run the hook over three tests; return (kept, reported as deselected)."""
    deselected: list[_Item] = []
    config = SimpleNamespace(
        getoption=lambda name: markexpr if name == 'markexpr' else None,
        hook=SimpleNamespace(pytest_deselected=lambda items: deselected.extend(items)),
    )
    items = [
        _Item('ordinary'),
        _Item('slow_one', 'slow'),
        _Item('stress_one', 'stress'),
    ]
    importlib.import_module('conftest').pytest_collection_modifyitems(config, items)
    return [i.name for i in items], [i.name for i in deselected]


@pytest.mark.parametrize('markexpr', ['', 'not slow', 'integration', 'slow'])
def test_a_run_that_does_not_name_the_marker_leaves_the_stress_tests_out(
    markexpr: str,
) -> None:
    kept, deselected = _collect(markexpr)

    assert kept == ['ordinary', 'slow_one'], (
        f'-m {markexpr!r} kept {kept}: a stress test runs only when its marker '
        'is asked for'
    )
    assert deselected == ['stress_one'], (
        'pytest reports what the hook left out as deselected; without that '
        'the run summary hides it'
    )


@pytest.mark.parametrize('markexpr', ['stress', 'slow or stress'])
def test_a_run_that_names_the_marker_keeps_them(markexpr: str) -> None:
    kept, deselected = _collect(markexpr)

    assert 'stress_one' in kept, (
        f'-m {markexpr!r} asked for the stress tests and the hook dropped them'
    )
    assert deselected == []


def test_the_stock_test_with_fifty_sessions_is_a_stress_test() -> None:
    """The test that holds fifty-three connections is the one the marker is for."""
    source = STOCK_STRESS_TEST.read_text()

    assert 'pytest.mark.stress' in source, (
        f'{STOCK_STRESS_TEST.name} does not carry the stress marker, so '
        'every run takes its fifty-three connections'
    )
