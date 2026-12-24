"""The module store's picture is described with the badges its cards carry.

A card of a core module that is always on reads "Core", every other one
"Official". The description is all a screen reader gets of the frame, so it
names the core ones.
"""

from __future__ import annotations

import json
import os
import re
from pathlib import Path

import pytest

from app.core.module_safety import ALWAYS_ON_SHIPPED_MODULES

pytestmark = pytest.mark.unit

_BACKEND = Path(__file__).resolve().parents[2]
_REPO_ROOT = Path(os.environ.get('INVENTARI_REPO_ROOT') or _BACKEND.parent)

_IMAGE = re.compile(r'!\[([^\]]*)\]\((?:docs/)?images/app-store\.webp\)')


def _core_badged() -> list[str]:
    """Display names of the modules the store badges "Core"."""
    manifests = (_BACKEND / 'app' / 'modules').glob('*/manifest.json')
    return sorted(
        manifest['display_name']
        for path in manifests
        if (manifest := json.loads(path.read_text(encoding='utf-8')))
        and manifest['module_type'] == 'core'
        and path.parent.name in ALWAYS_ON_SHIPPED_MODULES
    )


@pytest.mark.parametrize('document', ['README.md', 'docs/USER_GUIDE.md'])
def test_the_description_names_the_core_modules(document: str) -> None:
    (alt,) = _IMAGE.findall((_REPO_ROOT / document).read_text(encoding='utf-8'))
    named = ' and '.join(_core_badged()).lower()
    assert f'{named} marked core and always on' in alt
