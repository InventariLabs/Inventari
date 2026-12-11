"""A refused notification socket is accepted before it names its close code.

A close sent before ``accept()`` is not a WebSocket close: uvicorn answers the
handshake with HTTP 403, and the browser reports 1006. The client reads 1006 as
a dropped connection and retries a dead credential for as long as the tab
stays open. The refusal only reaches the client when it arrives on an accepted
socket, so these tests enter the connection first — a close before accept
raises there instead — and then read the code.
"""

from __future__ import annotations

from typing import Any

import pytest
from starlette.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.api import websocket as ws_module
from app.services.token_service import create_access_token, create_refresh_token

pytestmark = pytest.mark.usefixtures('frozen_clock')

WS_URL = '/api/v1/ws/notifications'


def _refusal(
    client: TestClient, subprotocols: list[str] | None = None
) -> tuple[int, str, str | None]:
    """Open the socket, then read the refusal the browser would see."""
    with client.websocket_connect(WS_URL, subprotocols=subprotocols) as socket:
        with pytest.raises(WebSocketDisconnect) as exc_info:
            socket.receive_text()
        return (
            exc_info.value.code,
            str(exc_info.value.reason or ''),
            socket.accepted_subprotocol,
        )


@pytest.mark.integration
class TestARefusedSocketOpensBeforeItCloses:
    def test_a_missing_token_closes_with_4001_after_the_handshake(
        self, client: TestClient
    ) -> None:
        code, reason, subprotocol = _refusal(client)

        assert (code, reason, subprotocol) == (4001, 'Missing token', None)

    def test_a_token_without_a_subject_closes_with_4001_after_the_handshake(
        self, client: TestClient
    ) -> None:
        token = create_access_token(data={})

        code, reason, subprotocol = _refusal(client, ['bearer', token])

        assert (code, reason, subprotocol) == (4001, 'Invalid token', 'bearer')

    def test_a_refresh_token_closes_with_4001_after_the_handshake(
        self, client: TestClient, async_test_user: Any
    ) -> None:
        """The socket takes an access token, never the long-lived refresh one."""
        token = create_refresh_token({'sub': str(async_test_user.id)})

        code, reason, subprotocol = _refusal(client, ['bearer', token])

        assert (code, reason, subprotocol) == (4001, 'Invalid token', 'bearer')

    def test_a_user_without_an_organization_closes_with_4001_after_the_handshake(
        self, client: TestClient, async_test_user: Any, monkeypatch: Any
    ) -> None:
        async def _stub_no_organization(user_id: Any) -> tuple[Any, Any, bool]:
            return (async_test_user.id, None, False)

        monkeypatch.setattr(
            ws_module, 'resolve_notification_user', _stub_no_organization
        )
        token = create_access_token(data={'sub': str(async_test_user.id)})

        code, reason, subprotocol = _refusal(client, ['bearer', token])

        assert (code, reason, subprotocol) == (
            4001,
            'User has no organization',
            'bearer',
        )

    def test_a_blocked_user_closes_with_4003_after_the_handshake(
        self, client: TestClient, async_test_user: Any, monkeypatch: Any
    ) -> None:
        async def _stub_blocked(user_id: Any) -> tuple[Any, Any, bool]:
            return (async_test_user.id, async_test_user.organization_id, True)

        monkeypatch.setattr(ws_module, 'resolve_notification_user', _stub_blocked)
        token = create_access_token(data={'sub': str(async_test_user.id)})

        code, reason, subprotocol = _refusal(client, ['bearer', token])

        assert (code, reason, subprotocol) == (4003, 'User blocked', 'bearer')
