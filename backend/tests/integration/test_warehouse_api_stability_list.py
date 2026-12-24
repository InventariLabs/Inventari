"""Every public method of ``warehouse_api`` and ``sales_api`` carries a stability class.

``docs/subsystems/CONTRACTS_STABILITY.md`` tells a module author which of the
methods they may build on. A method added without a row there is a
promise nobody made, so the list is read against the class itself.
``docker-compose.yml`` mounts the checkout into the backend container and
names it in ``INVENTARI_REPO_ROOT``, as for the other documentation checks.
"""

from __future__ import annotations

import os
import re
from pathlib import Path

import pytest

from app.modules.sales.sales_api import SalesApi
from app.modules.warehouse.warehouse_api import WarehouseAPI

_BACKEND_DIR = Path(__file__).resolve().parents[2]
_PROJECT_ROOT = Path(os.environ.get('INVENTARI_REPO_ROOT') or _BACKEND_DIR.parent)
_DOC = _PROJECT_ROOT / 'docs' / 'subsystems' / 'CONTRACTS_STABILITY.md'

_ROW = re.compile(r'^\| `(\w+)` \| (stable|experimental) \|', re.MULTILINE)


def _listed(name: str) -> dict[str, str]:
    assert _DOC.exists(), f'{_DOC} is not reachable from here'
    text = _DOC.read_text(encoding='utf-8')
    heading = f'### Module APIs: `{name}`'
    rest = text[text.index(heading) + len(heading) :]
    end = re.search(r'^##+ ', rest, re.MULTILINE)
    return dict(_ROW.findall(rest[: end.start()] if end else rest))


@pytest.mark.integration
@pytest.mark.parametrize(
    ('name', 'api'), [('warehouse_api', WarehouseAPI), ('sales_api', SalesApi)]
)
def test_every_public_method_is_listed_with_its_class(name: str, api: type) -> None:
    listed = _listed(name)
    public = {
        method
        for method in vars(api)
        if not method.startswith('_') and callable(getattr(api, method))
    }

    assert public - listed.keys() == set(), 'add these to CONTRACTS_STABILITY.md'
    assert listed.keys() - public == set(), 'these are listed but no longer exist'


@pytest.mark.integration
def test_a_pre_post_check_is_stable() -> None:
    assert _listed('warehouse_api')['register_pre_post_check'] == 'stable'
