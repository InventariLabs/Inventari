"""The Order link module ships in 0.15.0: its manifest is not held back.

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


def test_the_order_link_manifest_carries_no_not_released_mark() -> None:
    manifest = json.loads(
        (
            _REPO_ROOT / 'backend' / 'app' / 'modules' / 'order_link' / 'manifest.json'
        ).read_text(encoding='utf-8')
    )
    assert manifest.get('not_released', False) is False


def test_order_link_is_named_under_added_in_its_release() -> None:
    notes = _release_notes()
    added = re.search(r'^### Added\n(.*?)(?=^### |\Z)', notes, re.M | re.S)
    assert added is not None
    assert re.search(r'^- An Order link module\b', added.group(1), re.M)


def test_whats_next_drops_order_link_features_that_ship() -> None:
    readme = (_REPO_ROOT / 'README.md').read_text(encoding='utf-8')
    section = re.search(r"^## What's next\n(.*?)(?=^---)", readme, re.M | re.S)
    assert section is not None
    text = ' '.join(section.group(1).split())
    assert 'private link' not in text
    assert 'Order link' not in text
    assert 'the day a product to order can come' not in text
    assert 'documents on the customer' not in text
    assert 'balance' not in text
    assert 'QR code' not in text
    assert 'invoicing' in text
