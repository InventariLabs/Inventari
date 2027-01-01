"""The module store and onboarding draw the icon name the API sends; the start
screen and the search draw the launcher icon of the module's ``module.ts``.
For a module of this repository the two are the same picture.
"""

from __future__ import annotations

import json
import os
import re
from pathlib import Path

import pytest

from app.api.modules import get_available_modules_list
from app.core.manifest_icons import _pascal, is_drawable_icon

pytestmark = pytest.mark.unit

_FRONTEND = (
    Path(os.environ.get('INVENTARI_REPO_ROOT', Path(__file__).parents[3])) / 'frontend'
)
_CATALOG: list[str] = json.loads(
    (_FRONTEND / 'scripts' / 'module-catalog.json').read_text(encoding='utf-8')
)
_LAUNCHER_ICON = re.compile(r'\blauncher: \{[^}]*?\bicon: (\w+),')


@pytest.mark.parametrize('name', _CATALOG)
def test_the_api_names_the_launcher_icon(name):
    [module] = [m for m in get_available_modules_list() if m.name == name]
    source = (_FRONTEND / 'src' / 'modules' / name / 'module.ts').read_text(
        encoding='utf-8'
    )
    [launcher_icon] = _LAUNCHER_ICON.findall(source)

    assert _pascal(module.icon) == launcher_icon
    assert is_drawable_icon(module.icon)
