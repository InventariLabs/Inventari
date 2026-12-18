"""The template the import screen downloads reads back as the columns it names.

The download writes the reader's language into its header row, so a sheet
filled in from it must come back mapped without the reader touching the
dropdowns. A label the app prints but the alias list lacks leaves that column
unmapped. This reads every equipment catalog shipped in the tree, so a label
changed there and not in the import fails here first.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

import pytest

from app.modules.equipment.import_service import _suggested_mapping

pytestmark = pytest.mark.unit


def _catalogs() -> list[Path]:
    root = Path(os.environ.get('INVENTARI_REPO_ROOT', Path(__file__).parents[6]))
    found = sorted(
        (root / 'frontend' / 'src' / 'modules' / 'equipment' / 'i18n').glob('*.json')
    )
    assert found, f'no equipment catalogs under {root}'
    return found


@pytest.mark.parametrize('catalog', _catalogs(), ids=lambda p: p.stem)
def test_every_template_header_maps_to_its_column(catalog: Path) -> None:
    labels: dict[str, str] = json.loads(catalog.read_text(encoding='utf-8'))['import'][
        'fields'
    ]

    assert _suggested_mapping(list(labels.values())) == labels, (
        f'{catalog.name}: a template header the app writes is not one the '
        'import maps — add it to _FIELD_ALIASES in import_service.py'
    )
