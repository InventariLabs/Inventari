"""A host or origin saved from the address bar answers for what it names.

The transport security compares the whole ``Host`` and ``Origin`` headers
with the saved lists, so the saved line has to be in the form the header
carries: the bare host for an allowed host, the scheme and host for an
allowed origin.
"""

from __future__ import annotations

from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.core.testing import auth_headers_for
from app.models.organization import Organization
from app.models.user import User
from app.services.auth_service import get_password_hash

PATH = '/api/v1/mcp-server/mcp'
SETTINGS = '/api/v1/modules/mcp_server/settings'
_PROTOCOL = '2026-07-28'


def _call(
    client: TestClient,
    key: str,
    *,
    host: str | None = None,
    origin: str | None = None,
):
    headers = {
        'Content-Type': 'application/json',
        'Mcp-Protocol-Version': _PROTOCOL,
        'Mcp-Method': 'tools/list',
        'X-API-Key': key,
    }
    if host is not None:
        headers['Host'] = host
    if origin is not None:
        headers['Origin'] = origin
    body = {
        'jsonrpc': '2.0',
        'id': 1,
        'method': 'tools/list',
        'params': {
            '_meta': {
                'io.modelcontextprotocol/protocolVersion': _PROTOCOL,
                'io.modelcontextprotocol/clientCapabilities': {},
            }
        },
    }
    return client.post(PATH, json=body, headers=headers)


@pytest.fixture
def mcp_admin_headers(db_session: Session, mcp_org: Organization) -> dict[str, str]:
    user = User(
        email=f'mcp-admin-{uuid4().hex[:8]}@example.com',
        hashed_password=get_password_hash('irrelevant'),
        full_name='MCP admin',
        organization_id=mcp_org.id,
        role='admin',
        is_active=True,
    )
    db_session.add(user)
    db_session.commit()
    return auth_headers_for(user)


def test_a_saved_url_answers_for_the_host_it_names(
    client: TestClient,
    mcp_key: str,
    mcp_admin_headers: dict[str, str],
) -> None:
    saved = client.put(
        SETTINGS,
        json={'allowed_hosts': ['https://magazyn.zlotanic.pl']},
        headers=mcp_admin_headers,
    )
    assert saved.status_code == 200, saved.text

    stored = client.get(SETTINGS, headers=mcp_admin_headers).json()['settings']
    assert stored['allowed_hosts'] == ['magazyn.zlotanic.pl']

    answer = _call(client, mcp_key, host='magazyn.zlotanic.pl')

    assert answer.status_code == 200, answer.text


def test_a_saved_page_address_answers_for_its_origin(
    client: TestClient,
    mcp_key: str,
    mcp_admin_headers: dict[str, str],
) -> None:
    saved = client.put(
        SETTINGS,
        json={'allowed_origins': ['https://panel.zlotanic.pl/szukaj?q=1']},
        headers=mcp_admin_headers,
    )
    assert saved.status_code == 200, saved.text

    stored = client.get(SETTINGS, headers=mcp_admin_headers).json()['settings']
    assert stored['allowed_origins'] == ['https://panel.zlotanic.pl']

    answer = _call(client, mcp_key, origin='https://panel.zlotanic.pl')

    assert answer.status_code == 200, answer.text


def test_an_origin_that_is_not_a_web_address_is_kept_as_sent(
    client: TestClient,
    mcp_key: str,
    mcp_admin_headers: dict[str, str],
) -> None:
    """A desktop app calls with its own scheme; the transport matches it whole."""
    saved = client.put(
        SETTINGS,
        json={'allowed_origins': ['app://obsidian.md']},
        headers=mcp_admin_headers,
    )
    assert saved.status_code == 200, saved.text

    stored = client.get(SETTINGS, headers=mcp_admin_headers).json()['settings']
    assert stored['allowed_origins'] == ['app://obsidian.md']

    answer = _call(client, mcp_key, origin='app://obsidian.md')

    assert answer.status_code == 200, answer.text


def test_a_stored_origin_a_desktop_app_sends_still_answers(
    client: TestClient,
    db_session: Session,
    mcp_org: Organization,
    mcp_key: str,
) -> None:
    """An installation that saved a client's own scheme keeps answering it."""
    mcp_org.settings = {
        'module:mcp_server': {
            'allowed_hosts': ['testserver'],
            'allowed_origins': ['app://obsidian.md'],
        }
    }
    db_session.commit()

    answer = _call(client, mcp_key, origin='app://obsidian.md')

    assert answer.status_code == 200, answer.text


def test_a_host_line_that_names_no_host_is_refused_with_the_line(
    client: TestClient,
    mcp_admin_headers: dict[str, str],
) -> None:
    response = client.put(
        SETTINGS,
        json={
            'allowed_hosts': [
                'https://magazyn.zlotanic.pl',
                'zła nazwa hosta',
            ]
        },
        headers=mcp_admin_headers,
    )

    assert response.status_code == 400, response.text
    detail = response.json()['detail']
    assert detail['code'] == 'ALLOWED_HOST_INVALID'
    assert "'zła nazwa hosta'" in detail['message']
    assert 'line 2' in detail['message']


def test_a_scheme_that_lost_its_colon_is_refused_with_the_line(
    client: TestClient,
    mcp_admin_headers: dict[str, str],
) -> None:
    """`https//host` is a mistyped address, not the host named `https`."""
    response = client.put(
        SETTINGS,
        json={'allowed_hosts': ['https//magazyn.zlotanic.pl']},
        headers=mcp_admin_headers,
    )

    assert response.status_code == 400, response.text
    detail = response.json()['detail']
    assert detail['code'] == 'ALLOWED_HOST_INVALID'
    assert "'https//magazyn.zlotanic.pl'" in detail['message']
    assert 'line 1' in detail['message']


def test_an_origin_line_that_names_no_origin_is_refused_with_the_line(
    client: TestClient,
    mcp_admin_headers: dict[str, str],
) -> None:
    response = client.put(
        SETTINGS,
        json={'allowed_origins': ['panel.zlotanic.pl']},
        headers=mcp_admin_headers,
    )

    assert response.status_code == 400, response.text
    detail = response.json()['detail']
    assert detail['code'] == 'ALLOWED_ORIGIN_INVALID'
    assert "'panel.zlotanic.pl'" in detail['message']
    assert 'line 1' in detail['message']


def test_the_refusal_speaks_the_readers_language(
    client: TestClient,
    mcp_admin_headers: dict[str, str],
) -> None:
    response = client.put(
        SETTINGS,
        json={'allowed_hosts': ['zła nazwa hosta']},
        headers={**mcp_admin_headers, 'Accept-Language': 'pl'},
    )

    assert response.status_code == 400, response.text
    detail = response.json()['detail']
    assert 'wierszu 1' in detail['message']
    assert "'zła nazwa hosta'" in detail['message']
    assert detail['lang'] == 'pl'


def test_a_host_saved_before_the_reduction_still_answers(
    client: TestClient,
    db_session: Session,
    mcp_org: Organization,
    mcp_key: str,
) -> None:
    """A stored list that still carries an address answers for its host."""
    mcp_org.settings = {
        'module:mcp_server': {
            'allowed_hosts': ['https://legacy.zlotanic.pl'],
            'allowed_origins': ['https://legacy.zlotanic.pl/panel'],
        }
    }
    db_session.commit()

    answer = _call(
        client,
        mcp_key,
        host='legacy.zlotanic.pl',
        origin='https://legacy.zlotanic.pl',
    )

    assert answer.status_code == 200, answer.text
