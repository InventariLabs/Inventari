"""A module installed from a package gives its records a public link.

The package is installed the way a community module is: by ``module install``,
unsigned, with the safety scan on and outside the trusted set. It imports only
the declared surface, and its links are answered by the application itself.
"""

from __future__ import annotations

import asyncio
import io
import json
import sys
from collections.abc import Iterator
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi import APIRouter
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import Engine
from typer.testing import CliRunner

from app.cli import _module_meta, module_packaging
from app.core._registry_class import ModuleRegistry
from app.core.module_registry import module_registry
from app.core.public_api import core_api
from app.core.testing import ModuleTestHelper
from app.main import _register_module_public_routes, _register_module_routes, app
from manage import app as cli

pytestmark = [pytest.mark.integration]

MODULE = 'shelf_cards'

MODULE_YAML = """\
name: shelf_cards
version: "0.1.0"
inventari_min_version: "0.11.0"
author: "A community author"
description: "A card at every shelf, with a page anybody can open."
license: "AGPL-3.0"
components:
  backend: true
  frontend: false
"""

MANIFEST = {
    'name': MODULE,
    'version': '0.1.0',
    'inventari_min_version': '0.11.0',
    'category': 'business',
    'display_name': 'Shelf cards',
    'description': 'A card at every shelf, with a page anybody can open.',
    'icon': 'ClipboardCheck',
    'module_type': 'community',
    'capabilities': ['database'],
    'requires': [],
    'permissions': [],
}

MODULE_PY = """\
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import UserContextDTO
from app.core.module_sdk import (
    PublicLinks,
    PublicLinkState,
    PublicLinkVisit,
    define_module,
    get_async_db,
    get_current_user_context,
    limiter,
    require_module,
    require_org,
)

LINKS = PublicLinks('shelf_cards', page='/public/shelf-cards')
THEIRS = PublicLinks('order_link', page='/public/shelf-cards')

router = APIRouter(dependencies=[Depends(require_module('shelf_cards'))])
router_public = APIRouter()


@router.post('/{card_id}/link', response_model=PublicLinkState)
async def issue(
    card_id: UUID,
    user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> PublicLinkState:
    return await LINKS.issue_async(db, org_id, card_id, user_id=user.id, name='Card')


@router.get('/{card_id}/theirs')
async def theirs(
    card_id: UUID,
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> str:
    try:
        await THEIRS.read_async(db, org_id, card_id)
    except PermissionError as refused:
        return str(refused)
    return 'read'


@router_public.get('/card')
@limiter.limit('30/minute')
async def read(
    request: Request,
    visit: PublicLinkVisit = Depends(LINKS.visitor),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> dict[str, str | None]:
    owner = await visit.page_owner(db)
    front = f'{visit.organization_id}/shelf_cards/front.png'
    return {
        'card': str(visit.record_id),
        'owner': owner.name,
        'picture': visit.picture_url(front),
    }


module = define_module(router=router, public_router=router_public)
"""


@pytest.fixture
def installed(
    tmp_path: Path, setup_test_db: Engine, monkeypatch: pytest.MonkeyPatch
) -> Iterator[None]:
    """The package installed by the CLI, loaded and mounted as startup does it."""
    package = tmp_path / 'package'
    (package / 'backend').mkdir(parents=True)
    (package / 'module.yaml').write_text(MODULE_YAML, encoding='utf-8')
    for name, content in {
        '__init__.py': 'from .module import module as module\n',
        'module.py': MODULE_PY,
        'manifest.json': json.dumps(MANIFEST),
    }.items():
        (package / 'backend' / name).write_text(content, encoding='utf-8')
    backend = tmp_path / 'backend_modules'
    frontend = tmp_path / 'frontend_modules'
    backend.mkdir()
    frontend.mkdir()
    for target in (_module_meta, module_packaging):
        monkeypatch.setattr(target, 'BACKEND_MODULES_DIR', backend)
        monkeypatch.setattr(target, 'FRONTEND_MODULES_DIR', frontend)
    monkeypatch.setattr(_module_meta, 'TRACKING_FILE', tmp_path / 'tracking.json')
    monkeypatch.setattr(_module_meta, 'LEGACY_TRACKING_FILE', tmp_path / 'legacy.json')

    result = CliRunner().invoke(
        cli, ['module', 'install', str(package), '--allow-unsigned']
    )
    assert result.exit_code == 0, result.output

    import app.modules as app_modules

    monkeypatch.setattr(
        app_modules, '__path__', [str(backend), *list(app_modules.__path__)]
    )
    registry = ModuleRegistry()
    registry.discover_modules(base_path=backend)
    rejected = {r.module_name: r.reason for r in registry.get_rejected_modules()}
    assert MODULE not in rejected, rejected
    loaded = registry.get(MODULE)
    assert loaded is not None
    assert not loaded.metadata.is_trusted
    # The application's own registry, which says whose request it is serving.
    monkeypatch.setitem(module_registry._modules, MODULE, loaded)
    routes = list(app.router.routes)
    signed_in = APIRouter(prefix='/api/v1')
    _register_module_routes(registry, signed_in)
    app.include_router(signed_in)
    _register_module_public_routes(registry, app)
    try:
        yield
    finally:
        app.router.routes[:] = routes
        for name in [n for n in sys.modules if n.startswith(f'app.modules.{MODULE}')]:
            del sys.modules[name]


class TestACommunityModulesPublicLink:
    def test_it_issues_a_link_and_answers_on_it(
        self, installed: None, client: TestClient, h: ModuleTestHelper
    ) -> None:
        org = h.create_org('Card Org', ['core', MODULE])
        headers = h.get_auth_headers(h.create_user(org, email='cards@example.com'))
        card = uuid4()
        picture = io.BytesIO()
        Image.new('RGB', (4, 4), 'red').save(picture, format='PNG')
        asyncio.run(
            core_api.file_storage.save_for_org_async(
                org.id, MODULE, 'front.png', picture.getvalue(), 'image/png'
            )
        )

        made = client.post(f'/api/v1/shelf-cards/{card}/link', headers=headers)
        assert made.status_code == 200, made.text
        address, token = made.json()['url'].split('#')
        read = client.get('/public/shelf-cards/card', headers={'X-Public-Link': token})
        unknown = client.get('/public/shelf-cards/card', headers={'X-Public-Link': 'x'})

        assert address.endswith('/public/shelf-cards')
        assert read.status_code == 200, read.text
        shown = read.json()
        assert (shown['card'], shown['owner']) == (str(card), 'Card Org')
        assert client.get(shown['picture']).headers['content-type'] == 'image/png'
        assert unknown.status_code == 404

    def test_it_cannot_speak_for_another_modules_links(
        self, installed: None, client: TestClient, h: ModuleTestHelper
    ) -> None:
        org = h.create_org('Card Org', ['core', MODULE])
        headers = h.get_auth_headers(h.create_user(org, email='cards@example.com'))

        answer = client.get(f'/api/v1/shelf-cards/{uuid4()}/theirs', headers=headers)

        assert answer.status_code == 200, answer.text
        assert "named 'order_link'" in answer.json()
