"""The Order link module ships in the next release: its manifest is not held back.

A module whose manifest says ``not_released`` is hidden and cannot be switched
on when ``ALLOW_UNRELEASED_MODULES`` is off. Its changelog entries sit under
*Added* in the step that removes the mark, and the README's *What's next*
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


def _unreleased() -> str:
    changelog = (_REPO_ROOT / 'CHANGELOG.md').read_text(encoding='utf-8')
    return re.split(r'^## v\d', changelog, maxsplit=1, flags=re.M)[0]


def test_the_order_link_manifest_carries_no_not_released_mark() -> None:
    manifest = json.loads(
        (
            _REPO_ROOT / 'backend' / 'app' / 'modules' / 'order_link' / 'manifest.json'
        ).read_text(encoding='utf-8')
    )
    assert manifest.get('not_released', False) is False


def test_order_link_entries_have_left_not_yet_released_for_added() -> None:
    unreleased = _unreleased()
    not_yet = re.search(
        r'^### Not yet released\n(.*?)(?=^### |\Z)', unreleased, re.M | re.S
    )
    assert not_yet is None or 'order link' not in not_yet.group(1).lower()
    added = re.search(r'^### Added\n(.*?)(?=^### |\Z)', unreleased, re.M | re.S)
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
    assert 'documents and the balance on the customer' not in text
    assert 'QR code' not in text
    assert 'invoicing' in text
