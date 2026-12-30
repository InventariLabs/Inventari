"""An organization's own mail server must be a public address.

On a shared server an organization administrator names the host and the port,
so without the guard the server connects anywhere they point it, its own
network included. The installation's relay is the operator's and is not judged.
"""

from __future__ import annotations

import socket
import ssl
from typing import Any
from unittest.mock import MagicMock

import pytest
from fastapi import status

from app.config import settings
from app.services.email_service import EmailService

PUBLIC = '93.184.216.34'


@pytest.fixture
def connections(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, int]]:
    """Every address the mail code opens a connection to; none is reached."""
    opened: list[tuple[str, int]] = []

    def refuse(address: tuple[str, int], *args: Any, **kwargs: Any) -> Any:
        opened.append(address)
        raise ConnectionRefusedError('nobody listens in a test')

    monkeypatch.setattr(socket, 'create_connection', refuse)
    monkeypatch.setattr(settings, 'INVENTARI_DEMO', False)
    monkeypatch.setattr(settings, 'SMTP_ALLOW_PRIVATE_NETWORKS', False)
    return opened


def _names_resolve_to(monkeypatch: pytest.MonkeyPatch, address: str) -> None:
    monkeypatch.setattr(
        socket,
        'getaddrinfo',
        lambda host, port, *args, **kwargs: [
            (socket.AF_INET, socket.SOCK_STREAM, 6, '', (address, port))
        ],
    )


def _send(host: str, port: int = 25, encryption: str = 'none') -> Any:
    return EmailService.deliver(
        'someone@example.com',
        'Subject',
        '<p>Body</p>',
        smtp_config={'host': host, 'port': port, 'encryption': encryption},
    )


@pytest.mark.unit
class TestTheOrganizationsOwnServer:
    @pytest.mark.parametrize(
        'host', ['127.0.0.1', 'localhost', '10.0.0.5', '169.254.169.254', '::1']
    )
    def test_a_private_address_is_refused_without_a_connection(
        self, connections: list[tuple[str, int]], host: str
    ) -> None:
        result = _send(host)

        assert result.ok is False
        assert 'SMTP_ALLOW_PRIVATE_NETWORKS' in result.error
        assert connections == []

    def test_a_name_pointing_inside_is_refused(
        self,
        connections: list[tuple[str, int]],
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        _names_resolve_to(monkeypatch, '172.18.0.2')

        result = _send('relay.example.com')

        assert result.ok is False
        assert '172.18.0.2' not in result.error
        assert connections == []

    def test_an_attachment_takes_the_same_guard(
        self, connections: list[tuple[str, int]]
    ) -> None:
        result = EmailService._send_email_with_attachment(
            'someone@example.com',
            'Subject',
            '<p>Body</p>',
            b'file',
            'file.pdf',
            {'host': '127.0.0.1', 'port': 25},
        )

        assert result.ok is False
        assert connections == []

    def test_a_public_name_is_dialled_at_the_address_that_was_checked(
        self,
        connections: list[tuple[str, int]],
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        _names_resolve_to(monkeypatch, PUBLIC)

        _send('relay.example.com', 2525)

        assert connections == [(PUBLIC, 2525)]

    def test_tls_still_verifies_the_name(
        self, monkeypatch: pytest.MonkeyPatch, connections: list[tuple[str, int]]
    ) -> None:
        _names_resolve_to(monkeypatch, PUBLIC)
        monkeypatch.setattr(socket, 'create_connection', lambda *a, **k: MagicMock())
        asked: list[str] = []

        def handshake(self: Any, sock: Any, **kwargs: Any) -> Any:
            asked.append(kwargs['server_hostname'])
            raise ssl.SSLError('no server behind a test')

        monkeypatch.setattr(ssl.SSLContext, 'wrap_socket', handshake)

        _send('relay.example.com', 465, 'ssl')

        assert asked == ['relay.example.com']

    def test_the_operator_may_allow_a_private_relay(
        self,
        connections: list[tuple[str, int]],
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        monkeypatch.setattr(settings, 'SMTP_ALLOW_PRIVATE_NETWORKS', True)

        _send('127.0.0.1')

        assert connections == [('127.0.0.1', 25)]

    def test_the_installations_relay_is_not_judged(
        self,
        connections: list[tuple[str, int]],
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        monkeypatch.setattr(settings, 'SMTP_HOST', '127.0.0.1')

        EmailService.deliver('someone@example.com', 'Subject', '<p>Body</p>')

        assert [address for address, _ in connections] == ['127.0.0.1']


@pytest.mark.integration
class TestTheTestEmailEndpoint:
    def test_it_refuses_a_private_host_and_says_what_would_allow_it(
        self,
        client: Any,
        auth_headers: dict[str, str],
        connections: list[tuple[str, int]],
    ) -> None:
        response = client.post(
            '/api/v1/organizations/my/test-email',
            headers=auth_headers,
            json={'host': '127.0.0.1', 'port': 6379},
        )

        assert response.status_code == status.HTTP_502_BAD_GATEWAY
        assert 'SMTP_ALLOW_PRIVATE_NETWORKS' in response.json()['detail']['message']
        assert connections == []
