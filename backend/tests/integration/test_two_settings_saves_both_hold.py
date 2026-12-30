"""A settings save changes what it names and leaves the rest as stored.

Two administrators, or one person in two tabs, each save one setting; neither
undoes the other, one after the other or at the same moment.
"""

from __future__ import annotations

import asyncio
import uuid
from typing import Any

import pytest
from httpx import AsyncClient
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.core.testing import auth_headers_for
from app.models.ai_connection import AiConnection
from app.models.organization import Organization
from app.models.user import User
from app.services import crypto_service

API = '/api/v1'
SMTP = {
    'host': 'mail.example.org',
    'port': 587,
    'user': 'mailer',
    'password': 'a-secret',
}


def _stored(db: Session, org: Organization) -> dict[str, Any]:
    db.rollback()
    db.refresh(org)
    return org.settings or {}


def _with_smtp(db: Session, org: Organization) -> str:
    """Store a mail server and return its password as sealed."""
    sealed = crypto_service.encrypt_value(SMTP['password'])
    org.settings = {'smtp': {**SMTP, 'password': sealed}}
    db.commit()
    return sealed


def _connection(db: Session, org: Organization) -> str:
    connection = AiConnection(
        organization_id=org.id,
        name=f'Reader {uuid.uuid4().hex[:6]}',
        provider='openrouter',
        capabilities=['vision'],
    )
    db.add(connection)
    db.commit()
    return str(connection.id)


@pytest.mark.integration
class TestASaveChangesOnlyWhatItNames:
    def _save(self, client, headers, settings: dict[str, Any]) -> dict[str, Any]:
        response = client.put(
            f'{API}/organizations', json={'settings': settings}, headers=headers
        )
        assert response.status_code == 200, response.text
        return response.json()['settings']

    def test_two_saves_from_screens_read_before_either_both_hold(
        self, client, auth_headers, db_session, test_household
    ):
        sealed = _with_smtp(db_session, test_household)
        read = client.get(f'{API}/organizations/my', headers=auth_headers)
        stale = read.json()['settings']

        self._save(client, auth_headers, {**stale, 'allow_permanent_delete': True})
        answer = self._save(client, auth_headers, {**stale, 'show_module_data': True})

        assert answer['allow_permanent_delete'] is True
        assert answer['show_module_data'] is True
        stored = _stored(db_session, test_household)
        assert stored['allow_permanent_delete'] is True
        assert stored['show_module_data'] is True
        assert stored['smtp']['password'] == sealed

    def test_null_removes_a_setting(
        self, client, auth_headers, db_session, test_household
    ):
        _with_smtp(db_session, test_household)
        self._save(client, auth_headers, {'show_module_data': True})

        answer = self._save(client, auth_headers, {'smtp': None})

        assert 'smtp' not in answer
        assert _stored(db_session, test_household) == {'show_module_data': True}

    def test_a_mail_server_named_without_its_password_keeps_it(
        self, client, auth_headers, db_session, test_household
    ):
        sealed = _with_smtp(db_session, test_household)
        server = {'host': 'new.example.org', 'port': 25}

        self._save(client, auth_headers, {'smtp': server})

        smtp = _stored(db_session, test_household)['smtp']
        assert smtp == {**SMTP, **server, 'password': sealed}

    def test_two_fields_of_the_mail_server_both_hold(
        self, client, auth_headers, db_session, test_household
    ):
        sealed = _with_smtp(db_session, test_household)

        self._save(client, auth_headers, {'smtp': {'from_name': 'Office B'}})
        self._save(client, auth_headers, {'smtp': {'host': 'new.example.org'}})

        assert _stored(db_session, test_household)['smtp'] == {
            **SMTP,
            'host': 'new.example.org',
            'from_name': 'Office B',
            'password': sealed,
        }

    def test_null_removes_a_field_of_the_mail_server(
        self, client, auth_headers, db_session, test_household
    ):
        _with_smtp(db_session, test_household)
        self._save(client, auth_headers, {'smtp': {'from_email': 'a@example.org'}})

        self._save(client, auth_headers, {'smtp': {'from_email': None}})

        assert 'from_email' not in _stored(db_session, test_household)['smtp']

    def test_a_new_mail_server_named_without_a_port_gets_the_usual_one(
        self, client, auth_headers, db_session, test_household
    ):
        self._save(client, auth_headers, {'smtp': {'host': 'mail.example.org'}})

        assert _stored(db_session, test_household)['smtp'] == {
            'host': 'mail.example.org',
            'port': 587,
        }

    def test_the_mail_server_is_checked_with_the_stored_fields(
        self, client, auth_headers, db_session, test_household
    ):
        _with_smtp(db_session, test_household)

        response = client.put(
            f'{API}/organizations',
            json={'settings': {'smtp': {'host': ''}}},
            headers=auth_headers,
        )

        assert response.status_code == 400, response.text
        assert _stored(db_session, test_household)['smtp']['host'] == SMTP['host']

    def test_two_lines_of_the_address_both_hold(
        self, client, auth_headers, db_session, test_household
    ):
        for line in (
            {'city': 'Warsaw'},
            {'street': 'Old Street 1'},
            {'postal_code': '00-001'},
            {'postal_code': None},
        ):
            response = client.put(
                f'{API}/organizations', json={'address': line}, headers=auth_headers
            )
            assert response.status_code == 200, response.text

        db_session.rollback()
        db_session.refresh(test_household)
        assert test_household.address == {
            'city': 'Warsaw',
            'street': 'Old Street 1',
            'postal_code': None,
        }

    def test_a_password_named_empty_is_cleared(
        self, client, auth_headers, db_session, test_household
    ):
        _with_smtp(db_session, test_household)

        self._save(client, auth_headers, {'smtp': {**SMTP, 'password': ''}})

        assert _stored(db_session, test_household)['smtp']['password'] == ''

    def test_binding_a_connection_keeps_a_password_no_key_opens(
        self, client, auth_headers, db_session, test_household
    ):
        unreadable = 'enc:sealed-under-a-key-that-is-gone'
        test_household.settings = {'smtp': {**SMTP, 'password': unreadable}}
        connection = _connection(db_session, test_household)

        response = client.put(
            f'{API}/ai-connections/bindings',
            json={'purpose_key': 'vision.extract', 'connection_id': connection},
            headers=auth_headers,
        )

        assert response.status_code == 200, response.text
        assert _stored(db_session, test_household)['smtp']['password'] == unreadable


#: The other requests that write the settings column:
#: method, path, body and the key each writes.
_WRITERS = {
    'another setting': (
        'PUT',
        '/organizations',
        {'settings': {'show_module_data': True}},
        'show_module_data',
    ),
    'module settings': (
        'PUT',
        '/modules/warehouse/settings',
        {'over_receipt_tolerance_percent': 7},
        'module:warehouse',
    ),
    'sku schema': (
        'PUT',
        '/items/product-templates/sku-schema',
        {'enabled': True, 'prefix': 'AB'},
        'sku_schema',
    ),
    'internal barcode': (
        'POST',
        '/items/product-templates/generate-barcode',
        None,
        'internal_barcode_next',
    ),
    'ai binding': (
        'PUT',
        '/ai-connections/bindings',
        {'purpose_key': 'vision.extract'},
        'ai',
    ),
}


async def _until_both_wait(db: Session, requests: asyncio.Future[Any]) -> None:
    waiting = text(
        'SELECT count(*) FROM pg_stat_activity '
        "WHERE datname = current_database() AND wait_event_type = 'Lock'"
    )
    async with asyncio.timeout(30):
        while not requests.done() and (db.scalar(waiting) or 0) < 2:
            # The view is a snapshot per transaction.
            db.execute(text('SELECT pg_stat_clear_snapshot()'))
            await asyncio.sleep(0.02)


@pytest.mark.integration
@pytest.mark.asyncio
@pytest.mark.parametrize('other', list(_WRITERS))
async def test_two_saves_at_the_same_moment_both_hold(
    other: str,
    real_async_client: AsyncClient,
    db_session: Session,
    test_household: Organization,
    test_user: User,
) -> None:
    method, path, body, key = _WRITERS[other]
    if other == 'ai binding':
        body = {**body, 'connection_id': _connection(db_session, test_household)}
    headers = auth_headers_for(test_user)
    # Both requests are held at the row, so each has started before either wrote.
    db_session.scalar(
        select(Organization.id)
        .where(Organization.id == test_household.id)
        .with_for_update()
    )
    requests = asyncio.gather(
        real_async_client.put(
            f'{API}/organizations',
            json={'settings': {'allow_permanent_delete': True}},
            headers=headers,
        ),
        real_async_client.request(method, f'{API}{path}', json=body, headers=headers),
    )
    await _until_both_wait(db_session, requests)
    db_session.commit()

    for response in await requests:
        assert response.is_success, response.text
    stored = _stored(db_session, test_household)
    assert stored['allow_permanent_delete'] is True
    assert key in stored


@pytest.mark.integration
@pytest.mark.asyncio
async def test_two_address_lines_saved_at_the_same_moment_both_hold(
    real_async_client: AsyncClient,
    db_session: Session,
    test_household: Organization,
    test_user: User,
) -> None:
    headers = auth_headers_for(test_user)
    db_session.scalar(
        select(Organization.id)
        .where(Organization.id == test_household.id)
        .with_for_update()
    )
    requests = asyncio.gather(
        *(
            real_async_client.put(
                f'{API}/organizations', json={'address': line}, headers=headers
            )
            for line in ({'city': 'Warsaw'}, {'street': 'Old Street 1'})
        )
    )
    await _until_both_wait(db_session, requests)
    db_session.commit()

    for response in await requests:
        assert response.is_success, response.text
    db_session.rollback()
    db_session.refresh(test_household)
    assert test_household.address == {'city': 'Warsaw', 'street': 'Old Street 1'}
