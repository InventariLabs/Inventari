"""An imported recipe is saved, without its cover, when the storage cannot keep it.

The storage providers are the real ones, broken the way an installation breaks
them; only the remote host is stood in for.
"""

from __future__ import annotations

import asyncio
import io
import logging
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock

import pytest
from PIL import Image
from sqlalchemy import select
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.core.exceptions import AppException
from app.core.file_storage.providers import (
    LocalStorageProvider,
    S3StorageProvider,
    StorageProvider,
)
from app.core.file_storage.service import FileStorageService
from app.models.uom import Uom
from app.models.user import User
from app.modules.recipes import _recipe_cover
from app.modules.recipes.models import Recipe

RECIPE_URL = '/api/v1/recipes'


def _png() -> bytes:
    buffer = io.BytesIO()
    Image.new('RGB', (40, 30), (200, 30, 30)).save(buffer, format='PNG')
    return buffer.getvalue()


def _unwritable_local(tmp_path: Path) -> LocalStorageProvider:
    """A provider whose directory cannot be created in: its root is a file.

    A permission bit would not stop a test that runs as root.
    """
    root = tmp_path / 'uploads'
    provider = LocalStorageProvider(root)
    root.rmdir()
    root.write_bytes(b'')
    return provider


def _use(monkeypatch: pytest.MonkeyPatch, provider: StorageProvider) -> None:
    monkeypatch.setattr(FileStorageService(), '_provider', provider, raising=False)


@pytest.fixture(params=['local', 's3', 'hanging', 'refusing'])
def broken_storage(
    request: pytest.FixtureRequest, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> str:
    """The name of the exception that says what is wrong with the storage."""
    monkeypatch.setattr(
        _recipe_cover,
        'fetch_remote_cover',
        AsyncMock(return_value=(_png(), 'image/png')),
    )
    if request.param == 's3':
        monkeypatch.setenv('AWS_MAX_ATTEMPTS', '1')
        # Port 1 on loopback refuses every connection.
        _use(
            monkeypatch,
            S3StorageProvider(
                'bucket', 'key', 'secret', endpoint_url='http://127.0.0.1:1'
            ),
        )
        return 'EndpointConnectionError'

    provider = _unwritable_local(tmp_path)
    _use(monkeypatch, provider)
    if request.param == 'hanging':

        async def never_answers(*_args: Any) -> None:
            await asyncio.sleep(5)
            raise AssertionError('the write was waited for')

        monkeypatch.setattr(provider, 'save', never_answers)
        monkeypatch.setattr(_recipe_cover, '_STORE_TIMEOUT', 0.05)
        return 'TimeoutError'
    if request.param == 'refusing':
        refusal = AppException(status_code=500, code='OTHER', message='refused')
        monkeypatch.setattr(provider, 'save', AsyncMock(side_effect=refusal))
        return 'AppException'
    return 'NotADirectoryError'


@pytest.mark.integration
def test_the_recipe_is_saved_without_its_cover_and_the_cause_is_logged(
    client: TestClient,
    auth_headers: dict[str, str],
    db_session: Session,
    test_user: User,
    broken_storage: str,
    caplog: pytest.LogCaptureFixture,
) -> None:
    unit = db_session.scalars(select(Uom).limit(1)).first()
    assert unit is not None

    with caplog.at_level(logging.ERROR, logger=_recipe_cover.__name__):
        response = client.post(
            RECIPE_URL,
            json={
                'name': 'Imported Pizza',
                'servings': 2,
                'ingredients': [
                    {'name': 'Flour', 'quantity': '500', 'uom_id': str(unit.id)}
                ],
                'image_source_url': 'https://example.com/dish.png',
            },
            headers=auth_headers,
        )

    assert response.status_code == 201, response.text
    assert response.json()['image_url'] is None

    db_session.expire_all()
    saved = db_session.scalars(
        select(Recipe).where(
            Recipe.organization_id == test_user.organization_id,
            Recipe.name == 'Imported Pizza',
        )
    ).one()
    assert saved.image_url is None
    assert [line.name for line in saved.ingredients] == ['Flour']

    logged = [r for r in caplog.records if r.name == _recipe_cover.__name__]
    assert [r.levelno for r in logged] == [logging.ERROR]
    assert logged[0].exc_info is not None
    assert logged[0].exc_info[0] is not None
    assert logged[0].exc_info[0].__name__ == broken_storage


@pytest.mark.integration
def test_a_cover_uploaded_by_hand_reports_the_failure(
    client: TestClient,
    auth_headers: dict[str, str],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    created = client.post(
        RECIPE_URL,
        json={'name': 'Pizza', 'servings': 2, 'ingredients': []},
        headers=auth_headers,
    )
    assert created.status_code == 201, created.text
    _use(monkeypatch, _unwritable_local(tmp_path))

    with pytest.raises(NotADirectoryError):
        client.post(
            f'{RECIPE_URL}/{created.json()["id"]}/image',
            headers=auth_headers,
            files={'image': ('dish.png', _png(), 'image/png')},
        )
