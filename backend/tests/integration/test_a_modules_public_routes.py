"""A module's login-free router: where it is mounted and who it runs as.

A module hands the platform a second router with ``public_router=`` (or
``register_public_routes``). It is mounted under ``/public/<module>/``, outside
``/api/v1``, and a request there runs under the module's identity like any
other of its requests: without it an anonymous endpoint would run as the core,
which may name every module's secrets, settings and events.
"""

from __future__ import annotations

from uuid import uuid4

import pytest
from fastapi import APIRouter, Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.module_identity import (
    ModuleIdentityMiddleware,
    current_module,
    module_name_from_api_path,
)
from app.core.module_registry import ModuleRegistry, module_registry
from app.core.module_safety import reserved_module_names
from app.core.module_sdk import get_async_db
from app.core.modules import BaseModule, ModuleMetadata
from app.core.public_api import core_api

pytestmark = pytest.mark.integration

REACHED = 'reached the API'


class _ShelfNotes(BaseModule):
    """A loaded module the repository does not ship, with a login-free route."""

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
        return APIRouter()

    def register_public_routes(self) -> APIRouter:
        router = APIRouter()

        @router.get('/probe')
        async def probe(db: AsyncSession = Depends(get_async_db, scope='function')):
            outcome: dict[str, object] = {'identity': current_module()}

            async def secret() -> None:
                core_api.secrets.encrypt_for_module('warehouse', 'value')

            async def setting() -> None:
                await core_api.settings.get_async(db, uuid4(), 'warehouse')

            async def event() -> None:
                await core_api.events.emit_async(
                    'warehouse.shelf_notes_probe', {'organization_id': str(uuid4())}
                )

            for name, call in (
                ('secret', secret),
                ('setting', setting),
                ('event', event),
            ):
                try:
                    await call()
                    outcome[name] = REACHED
                except (PermissionError, ValueError) as refusal:
                    outcome[name] = str(refusal)
            return outcome

        return router


@pytest.fixture
def shelf_notes():
    module_registry.register(_ShelfNotes())
    yield
    module_registry._modules.pop('shelf_notes', None)


def test_an_unshipped_modules_public_endpoint_runs_as_that_module(client, shelf_notes):
    from app.main import _register_module_public_routes

    own = ModuleRegistry()
    own.register(_ShelfNotes())
    application = FastAPI()
    application.add_middleware(ModuleIdentityMiddleware)
    _register_module_public_routes(own, application)

    response = TestClient(application).get('/public/shelf-notes/probe')

    assert response.status_code == 200, response.text
    outcome = response.json()
    assert outcome['identity'] == 'shelf_notes'
    for name in ('secret', 'setting', 'event'):
        assert outcome[name] != REACHED, f'{name}: another module was reached'
        assert 'shelf_notes' in outcome[name]
        assert 'warehouse' in outcome[name]


def test_a_module_without_a_public_router_mounts_nothing():
    from app.main import _register_module_public_routes

    own = ModuleRegistry()
    own.register(module_registry.get('stats'))
    application = FastAPI()
    before = len(application.routes)

    _register_module_public_routes(own, application)

    assert len(application.routes) == before


def test_public_paths_name_their_module_in_module_shape():
    assert (
        module_name_from_api_path('/public/purchase-orders/a-token')
        == 'purchase_orders'
    )
    assert module_name_from_api_path('/public') is None


def test_no_module_may_take_a_name_the_core_mounts_under_public():
    from app.main import _core_public_names

    assert _core_public_names == {'invitation', 'pictures'}
    assert _core_public_names <= reserved_module_names(_core_public_names)
