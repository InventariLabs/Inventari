"""A module's WebSocket route is bound to the module, like its HTTP routes.

``ModuleIdentityMiddleware`` reads the ``/api/v1/<segment>`` a request
mounts and binds the module the registry answers to that name. A WebSocket
handshake is a request too, and a module's router can serve one: the route
below is returned by ``register_routes`` exactly as an HTTP route is, and
the app mounts it the way ``main`` mounts every module's router. Without the
scope in the middleware the handshake ran with no identity, which reads as
the core — the one caller allowed to speak for any module.

Before the middleware learnt the ``websocket`` scope, the first test failed
on the probe's own answer: ``identity`` was ``None`` and both
``core_api.settings`` and ``core_api.secrets`` reached ``warehouse``'s
namespace from a module the repository does not ship.
"""

from __future__ import annotations

import pytest
from fastapi import APIRouter, WebSocket

from app.core.module_identity import current_module
from app.core.modules import BaseModule, ModuleMetadata
from app.core.public_api import core_api

pytestmark = pytest.mark.integration

PATH = '/_module_identity_ws_probe'
REACHED = 'reached the API'


class _ShelfNotes(BaseModule):
    """A loaded module the repository does not ship: the case the seam guards."""

    @property
    def metadata(self) -> ModuleMetadata:
        return ModuleMetadata(
            name='shelf_notes',
            version='1.0.0',
            display_name='Shelf notes',
            description='',
            icon='box',
        )

    def register_routes(self) -> APIRouter:
        router = APIRouter()

        @router.websocket(PATH)
        async def name_a_module(websocket: WebSocket) -> None:
            named = websocket.query_params.get('module', '')
            outcome: dict[str, object] = {'identity': current_module()}
            calls = {
                'settings': lambda: core_api.settings.encrypt_secret(named, 'value'),
                'secrets': lambda: core_api.secrets.encrypt_for_module(named, 'value'),
            }
            for api, call in calls.items():
                try:
                    call()
                    outcome[api] = REACHED
                except PermissionError as refusal:
                    outcome[api] = str(refusal)
            await websocket.accept()
            await websocket.send_json(outcome)
            await websocket.close()

        return router


@pytest.fixture
def modules_mounted():
    """Mount ``shelf_notes``' router, and the same probe at a shipped address."""
    from app.core.module_registry import module_registry
    from app.main import app

    module = _ShelfNotes()
    module_registry.register(module)
    app.include_router(module.register_routes(), prefix='/api/v1/shelf-notes')

    shipped = APIRouter()

    @shipped.websocket(PATH)
    async def shipped_route(websocket: WebSocket) -> None:
        outcome: dict[str, object] = {'identity': current_module()}
        try:
            core_api.settings.encrypt_secret(
                websocket.query_params.get('module', ''), 'value'
            )
            outcome['settings'] = REACHED
        except PermissionError as refusal:
            outcome['settings'] = str(refusal)
        await websocket.accept()
        await websocket.send_json(outcome)
        await websocket.close()

    app.include_router(shipped, prefix='/api/v1/warehouse')

    mounted = [
        f'/api/v1/shelf-notes{PATH}',
        f'/api/v1/warehouse{PATH}',
    ]
    # First in line: a module's own `/{id}` route would otherwise answer it.
    for _ in mounted:
        app.router.routes.insert(0, app.router.routes.pop())

    yield {
        'module': f'{mounted[0]}?module=warehouse',
        'shipped': f'{mounted[1]}?module=equipment',
    }

    module_registry._modules.pop('shelf_notes', None)
    app.router.routes[:] = [
        route
        for route in app.router.routes
        if getattr(route, 'path', '') not in mounted
    ]


def _receive(client, url: str) -> dict:
    with client.websocket_connect(url) as websocket:
        return websocket.receive_json()


def test_an_unshipped_module_cannot_name_another_modules_namespace(
    client, modules_mounted
):
    outcome = _receive(client, modules_mounted['module'])

    assert outcome['identity'] == 'shelf_notes'
    for api in ('settings', 'secrets'):
        refusal = outcome[api]
        assert refusal != REACHED, f'core_api.{api} let a foreign name through'
        assert 'shelf_notes' in refusal
        assert 'warehouse' in refusal


def test_a_shipped_module_keeps_its_allowance_at_its_own_address(
    client, modules_mounted
):
    """A shipped module is reviewed code and may reach a companion's namespace."""
    outcome = _receive(client, modules_mounted['shipped'])

    assert outcome['identity'] == 'warehouse'
    assert outcome['settings'] == REACHED


def test_a_core_websocket_route_runs_without_an_identity(client):
    from app.main import app

    probe = APIRouter()

    @probe.websocket(PATH)
    async def core_probe(websocket: WebSocket) -> None:
        await websocket.accept()
        await websocket.send_json({'identity': current_module()})
        await websocket.close()

    app.include_router(probe, prefix='/api/v1/labels')
    path = f'/api/v1/labels{PATH}'
    app.router.routes.insert(0, app.router.routes.pop())
    try:
        assert _receive(client, path) == {'identity': None}
    finally:
        app.router.routes[:] = [
            route for route in app.router.routes if getattr(route, 'path', '') != path
        ]
