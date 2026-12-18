"""A module's permissions are what an API key can be given, and they open its routes.

A module declares permissions in its manifest; a key carrying exactly those
reaches the module's routes the way a session with them does, and a key
without them is refused. Nothing but this walk keeps that true for a module
added later: a router that stops accepting a key, or a change to the auth path
that stops a module permission reaching a key, fails here.

Only GET routes with no path parameter are called: they need no record to
exist, and a read that answers 401 or 403 to a key holding the module's
permissions is a door that is shut.
"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from typing import Any, cast
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.responses import StreamingResponse
from httpx import ASGITransport, AsyncClient, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.module_registry import module_registry
from app.models.organization import Organization
from app.models.user import User
from app.modules.api_keys.api_key_service import create_api_key_async
from app.services.token_service import get_password_hash

_UNRELATED_PERMISSION = 'org:read'
_REFUSED = (401, 403)

#: A route that streams without end never closes its response, so every read
#: in the walk is bounded: a route that does not answer fails the walk by name.
_ANSWER_TIMEOUT_SECONDS = 10.0

#: Reads that ask for more than the module's own permissions, on purpose. Each
#: still refuses a key carrying only the module's permissions; a route that
#: stops asking for more leaves this table, so the table cannot go stale.
_ASKS_FOR_MORE = {
    '/api/v1/equipment/valuation': 'the organization finances: an admin or manager role',
    '/api/v1/equipment/campaigns/scope-preview': 'items:write, to build a campaign',
    '/api/v1/printing/agents': 'a read permission of what is printed',
    '/api/v1/printing/demo-label-sheet': 'items:read, the products it prints',
    '/api/v1/printing/jobs': 'a read permission of what is printed',
}

#: Modules whose reads answer without a grant, with what the caller may see
#: (the caller's own requests, no definitions) instead of a refusal.
_READS_WHAT_THE_CALLER_MAY_SEE = frozenset({'approvals'})


def _modules_with_permissions() -> dict[str, list[str]]:
    catalog = cast(
        list[dict[str, Any]], module_registry.get_permissions_catalog()['modules']
    )
    return {
        group['module']: [p['key'] for p in group['permissions']] for group in catalog
    }


def _get_paths_without_parameters(module_name: str) -> list[str]:
    from app.main import app

    prefix = f'/api/v1/{module_name.replace("_", "-")}'
    return sorted(
        path
        for path, operations in app.openapi()['paths'].items()
        if 'get' in operations
        and (path == prefix or path.startswith(f'{prefix}/'))
        and '{' not in path
    )


async def _answer_within(
    client: AsyncClient, path: str, key: str, timeout: float
) -> Response:
    bound = asyncio.timeout(timeout)
    try:
        async with bound:
            return await client.get(path, headers={'X-API-Key': key})
    except TimeoutError:
        if not bound.expired():
            raise
        raise AssertionError(
            f'{path} did not answer within {timeout:g} seconds'
        ) from None


async def _walk_paths(
    client: AsyncClient,
    name: str,
    holder: str,
    stranger: str,
    paths: list[str],
    *,
    timeout: float | None = None,
) -> tuple[list[str], list[str], list[str]]:
    bound = _ANSWER_TIMEOUT_SECONDS if timeout is None else timeout
    shut: list[str] = []
    stale: list[str] = []
    open_to_all: list[str] = []
    for path in paths:
        with_it = await _answer_within(client, path, holder, bound)
        without = await _answer_within(client, path, stranger, bound)
        if path in _ASKS_FOR_MORE:
            if with_it.status_code != 403:
                stale.append(f'{path}: {with_it.status_code}')
        elif with_it.status_code in _REFUSED:
            shut.append(f'{name} {path}: {with_it.status_code}')
        if name not in _READS_WHAT_THE_CALLER_MAY_SEE and without.status_code != 403:
            open_to_all.append(f'{name} {path}: {without.status_code}')
    return shut, stale, open_to_all


async def _key_carrying(
    db: AsyncSession, org: Organization, user: User, permissions: list[str]
) -> str:
    _, raw = await create_api_key_async(
        db,
        organization_id=org.id,
        user_id=user.id,
        name=f'key-{uuid4().hex[:6]}',
        permissions=permissions,
    )
    return raw


async def _organization_and_owner(db: AsyncSession) -> tuple[Organization, User]:
    org = Organization(
        name=f'Every Module {uuid4().hex[:6]}',
        enabled_modules=['core', 'items', 'locations', 'api_keys']
        + [module.metadata.name for module in module_registry.get_all()],
    )
    db.add(org)
    await db.flush()
    user = User(
        email=f'owner-{uuid4().hex[:8]}@example.com',
        hashed_password=get_password_hash('irrelevant'),
        full_name='Key Owner',
        organization_id=org.id,
        role='admin',
        is_active=True,
    )
    db.add(user)
    await db.flush()
    return org, user


@pytest.mark.integration
@pytest.mark.asyncio
class TestEveryModulesPermissionsOpenItsRoutesToAKey:
    async def test_the_walk_covers_modules_that_declare_permissions(self) -> None:
        declared = _modules_with_permissions()

        # An empty walk would pass for every module at once.
        assert {'rentals', 'recipes', 'warehouse'} <= set(declared)
        for name in ('rentals', 'recipes', 'warehouse'):
            assert _get_paths_without_parameters(name), name

    async def test_a_key_with_the_modules_permissions_is_let_in_and_one_without_is_not(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
    ) -> None:
        db = real_async_db_session
        declared = _modules_with_permissions()
        keys: dict[str, tuple[str, str]] = {}
        for name, permissions in declared.items():
            # One organization a module: an organization holds ten keys at most.
            org, user = await _organization_and_owner(db)
            keys[name] = (
                await _key_carrying(db, org, user, permissions),
                await _key_carrying(db, org, user, [_UNRELATED_PERMISSION]),
            )
        await db.commit()

        shut: list[str] = []
        stale: list[str] = []
        open_to_all: list[str] = []
        for name, (holder, stranger) in keys.items():
            module_shut, module_stale, module_open = await _walk_paths(
                real_async_client,
                name,
                holder,
                stranger,
                _get_paths_without_parameters(name),
            )
            shut.extend(module_shut)
            stale.extend(module_stale)
            open_to_all.extend(module_open)

        assert shut == []
        assert stale == []
        assert open_to_all == []

    async def test_the_walk_fails_with_the_route_name_when_a_route_streams_without_end(
        self,
    ) -> None:
        app = FastAPI()
        path = '/api/v1/example/stream'

        @app.get(path)
        async def stream() -> StreamingResponse:
            async def events() -> AsyncIterator[bytes]:
                yield b'event: tick\n\n'
                while True:
                    await asyncio.sleep(10)
                    yield b'event: tick\n\n'

            return StreamingResponse(events(), media_type='text/event-stream')

        async with AsyncClient(
            transport=ASGITransport(app=app), base_url='http://test'
        ) as client:
            with pytest.raises(AssertionError) as failed:
                await asyncio.wait_for(
                    _walk_paths(
                        client, 'example', 'holder', 'stranger', [path], timeout=0.05
                    ),
                    timeout=2.0,
                )

        assert path in str(failed.value)
