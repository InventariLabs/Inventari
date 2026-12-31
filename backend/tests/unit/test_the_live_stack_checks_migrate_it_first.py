"""The gate steps that use the running stack bring its database up to date first.

The backend reloads changed code, but only a container start runs migrations.
A checkout that took in a migration while its stack was up has code ahead of
its schema until something applies it.
"""

from __future__ import annotations

import os
import re
from pathlib import Path

import pytest

pytestmark = pytest.mark.unit

_REPO_ROOT = Path(
    os.environ.get('INVENTARI_REPO_ROOT') or Path(__file__).resolve().parents[3]
)


@pytest.mark.parametrize('target', ['perf-phone', 'check-layout', 'compare-screens'])
def test_the_check_upgrades_the_database_before_it_runs(target: str) -> None:
    makefile = (_REPO_ROOT / 'Makefile').read_text(encoding='utf-8')
    rule = re.search(rf'^{target}:([^#\n]*)', makefile, re.MULTILINE)

    assert rule is not None
    assert 'db-upgrade' in rule.group(1).split()
