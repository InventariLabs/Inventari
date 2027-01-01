"""A key is one credential in either header.

``X-API-Key`` and ``Authorization: Bearer`` carry the same secret: the REST API gives
both the same permissions and the same refusals, and announces the end of neither.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import uuid4

import pytest
from httpx import AsyncClient, Response
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.testing import bearer
from app.models.organization import Organization
from app.models.storage_location import StorageLocation
from app.models.storage_type import StorageType
from app.models.user import User
from app.modules.api_keys.api_key_service import create_api_key_async
from app.modules.api_keys.models import ApiKey

pytestmark = [
    pytest.mark.integration,
    pytest.mark.asyncio,
    pytest.mark.usefixtures('frozen_clock'),
]


@pytest.fixture
async def owner(real_async_db_session: AsyncSession) -> User:
    db = real_async_db_session
    org = Organization(
        name='Either Header', enabled_modules=['core', 'items', 'locations', 'api_keys']
    )
    db.add(org)
    await db.flush()
    user = User(
        email=f'either-{uuid4().hex[:8]}@example.com',
        hashed_password='unused',
        full_name='Key Owner',
        organization_id=org.id,
        role='admin',
        is_active=True,
    )
    db.add(user)
    await db.commit()
    return user


@pytest.fixture
async def shelf_id(real_async_db_session: AsyncSession, owner: User) -> str:
    db = real_async_db_session
    storage_type = StorageType(name='Either Shelf', type_code='EITHER_SHELF')
    db.add(storage_type)
    await db.flush()
    shelf = StorageLocation(
        organization_id=owner.organization_id,
        created_by=owner.id,
        name='Shelf A',
        storage_type_id=storage_type.id,
    )
    db.add(shelf)
    await db.commit()
    return str(shelf.id)


async def _issue(
    db: AsyncSession,
    owner: User,
    *,
    permissions: tuple[str, ...] = ('items:read',),
    scopes: tuple[str, ...] = (),
    expired: bool = False,
    revoked: bool = False,
) -> str:
    assert owner.organization_id is not None
    row, raw = await create_api_key_async(
        db,
        organization_id=owner.organization_id,
        user_id=owner.id,
        name='either header',
        permissions=permissions,
        scopes=scopes,
        expires_at=datetime.now(UTC) - timedelta(hours=1) if expired else None,
    )
    if revoked:
        await db.execute(
            update(ApiKey).where(ApiKey.id == row.id).values(is_active=False)
        )
    await db.commit()
    return raw


async def _in_both_headers(
    client: AsyncClient,
    key: str,
    method: str,
    path: str,
    body: dict[str, object] | None = None,
) -> tuple[Response, Response]:
    own = await client.request(method, path, headers={'X-API-Key': key}, json=body)
    as_bearer = await client.request(method, path, headers=bearer(key), json=body)
    assert 'deprecation' not in own.headers
    assert 'deprecation' not in as_bearer.headers
    return own, as_bearer


@pytest.mark.parametrize('method_path', ['/api/v1/items', '/api/v1/locations'])
async def test_a_key_reads_in_either_header(
    real_async_client: AsyncClient,
    real_async_db_session: AsyncSession,
    owner: User,
    method_path: str,
) -> None:
    key = await _issue(
        real_async_db_session, owner, permissions=('items:read', 'locations:read')
    )

    own, as_bearer = await _in_both_headers(real_async_client, key, 'GET', method_path)

    assert own.status_code == 200, own.text
    assert as_bearer.status_code == 200, as_bearer.text
    assert as_bearer.json() == own.json()


async def test_a_key_writes_in_either_header(
    real_async_client: AsyncClient,
    real_async_db_session: AsyncSession,
    owner: User,
    shelf_id: str,
) -> None:
    key = await _issue(
        real_async_db_session, owner, permissions=('items:read', 'items:write')
    )

    own, as_bearer = await _in_both_headers(
        real_async_client,
        key,
        'POST',
        '/api/v1/items',
        body={'name': 'Beeswax', 'quantity': 1, 'location_id': shelf_id},
    )

    assert own.status_code == 201, own.text
    assert as_bearer.status_code == 201, as_bearer.text


@pytest.mark.parametrize(
    ('issued', 'method', 'path', 'status_code', 'code'),
    [
        pytest.param({}, 'POST', '/api/v1/items', 403, None, id='no-permission'),
        pytest.param({}, 'GET', '/api/v1/api-keys', 403, None, id='closed-to-keys'),
        pytest.param(
            {'scopes': ('printing',)},
            'GET',
            '/api/v1/items',
            403,
            'API_KEY_SCOPE_REFUSED',
            id='outside-its-scope',
        ),
        pytest.param(
            {'expired': True},
            'GET',
            '/api/v1/items',
            401,
            'INVALID_API_KEY',
            id='expired',
        ),
        pytest.param(
            {'revoked': True},
            'GET',
            '/api/v1/items',
            401,
            'INVALID_API_KEY',
            id='revoked',
        ),
        pytest.param(None, 'GET', '/api/v1/items', 401, 'INVALID_API_KEY', id='typo'),
    ],
)
async def test_a_key_is_refused_alike_in_either_header(
    real_async_client: AsyncClient,
    real_async_db_session: AsyncSession,
    owner: User,
    issued: dict[str, Any] | None,
    method: str,
    path: str,
    status_code: int,
    code: str | None,
) -> None:
    key = (
        'inv_live_nosuchkey0123456789'
        if issued is None
        else await _issue(real_async_db_session, owner, **issued)
    )

    own, as_bearer = await _in_both_headers(real_async_client, key, method, path)

    assert own.status_code == status_code, own.text
    assert as_bearer.status_code == status_code, as_bearer.text
    assert as_bearer.json() == own.json()
    if code:
        assert own.json()['detail']['code'] == code
