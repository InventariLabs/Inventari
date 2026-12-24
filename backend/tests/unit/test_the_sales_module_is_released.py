"""The Sales module ships in 0.15.0: its manifest is not held back.

A module whose manifest says ``not_released`` is hidden and cannot be switched
on when ``ALLOW_UNRELEASED_MODULES`` is off. The notes of the release that
first ships it name it under *Added*, and the README's *What's next*
names only features the module does not yet offer.
"""

from __future__ import annotations

import json
import os
import re
from pathlib import Path

import pytest

pytestmark = pytest.mark.unit

_REPO_ROOT = Path(
    os.environ.get('INVENTARI_REPO_ROOT') or Path(__file__).resolve().parents[3]
)


def _release_notes() -> str:
    changelog = (_REPO_ROOT / 'CHANGELOG.md').read_text(encoding='utf-8')
    notes = re.search(r'^## v0\.15\.0 [^\n]*\n(.*?)(?=^## v\d)', changelog, re.M | re.S)
    assert notes is not None
    return notes.group(1)


def test_the_sales_manifest_carries_no_not_released_mark() -> None:
    manifest = json.loads(
        (
            _REPO_ROOT / 'backend' / 'app' / 'modules' / 'sales' / 'manifest.json'
        ).read_text(encoding='utf-8')
    )
    assert manifest.get('not_released', False) is False


def test_sales_is_named_under_added_in_its_release() -> None:
    notes = _release_notes()
    added = re.search(r'^### Added\n(.*?)(?=^### |\Z)', notes, re.M | re.S)
    assert added is not None
    assert re.search(r'^- A Sales module\b', added.group(1), re.M)


def test_whats_next_drops_sales_features_that_ship() -> None:
    readme = (_REPO_ROOT / 'README.md').read_text(encoding='utf-8')
    section = re.search(r"^## What's next\n(.*?)(?=^---)", readme, re.M | re.S)
    assert section is not None
    text = section.group(1)
    assert 'customer returns' not in text
    assert 'standing orders' not in text
    assert 'private link' not in text
    assert 'QR code' not in text
    assert 'invoicing' in text
