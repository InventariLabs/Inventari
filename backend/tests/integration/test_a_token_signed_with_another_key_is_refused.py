"""A token signed with a key the server does not hold authenticates nothing.

Every place that turns a token into an identity checks its signature. Each
forgery here carries exactly the claims of a genuine token — subject, type,
session, issue time and expiry — signed with another key, so the signature is
the only thing that tells the two apart, and every test shows the genuine
token passing the same door first. A malformed string such as
``'invalid.jwt.token'`` proves nothing here: it fails to decode with the
signature check or without it.
"""

from uuid import uuid4

import jwt
import pytest
from fastapi import status
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.config import settings
from app.services.token_service import (
    create_access_token,
    create_demo_sandbox_token,
    create_password_reset_token,
    create_refresh_token,
    read_demo_sandbox_subject,
)

# Long enough for an HMAC-SHA256 key, so the forgery is refused for its
# signature and not for the length of the key behind it.
_ANOTHER_KEY = 'a-key-this-server-never-held-0123456789abcdef'


def _signed_with_another_key(token: str) -> str:
    """The claims of *token*, unchanged, under a signature the server cannot verify."""
    claims = jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
    return jwt.encode(claims, _ANOTHER_KEY, algorithm=settings.ALGORITHM)


def _bearer(token: str) -> dict[str, str]:
    return {'Authorization': f'Bearer {token}'}


@pytest.mark.integration
class TestATokenSignedWithAnotherKeyIsRefused:
    def test_an_access_token_does_not_open_an_authenticated_route(
        self, client: TestClient, test_user
    ) -> None:
        genuine = create_access_token({'sub': str(test_user.id), 'sid': 'forgery'})

        allowed = client.get('/api/v1/auth/me', headers=_bearer(genuine))
        assert allowed.status_code == 200
        refused = client.get(
            '/api/v1/auth/me', headers=_bearer(_signed_with_another_key(genuine))
        )
        assert refused.status_code == status.HTTP_401_UNAUTHORIZED
        assert refused.json()['detail']['code'] == 'TOKEN_INVALID'

    def test_a_refresh_cookie_does_not_rotate_into_a_session(
        self, client: TestClient, test_user
    ) -> None:
        genuine = create_refresh_token({'sub': str(test_user.id), 'sid': 'forgery'})

        client.cookies.set('refresh_token', _signed_with_another_key(genuine))
        refused = client.post('/api/v1/auth/refresh')
        assert refused.status_code == status.HTTP_401_UNAUTHORIZED

        client.cookies.set('refresh_token', genuine)
        assert client.post('/api/v1/auth/refresh').status_code == 200

    def test_a_refresh_cookie_does_not_open_a_stored_file(
        self, client: TestClient, test_user
    ) -> None:
        """``<img>`` and downloads authenticate with the refresh cookie alone."""
        genuine = create_refresh_token({'sub': str(test_user.id), 'sid': 'forgery'})
        # A file nobody stored: the genuine cookie gets past authentication
        # and finds nothing, the forged one is stopped before the lookup.
        path = f'/uploads/{test_user.organization_id}/items/{uuid4()}/cover.png'

        client.cookies.set('refresh_token', genuine)
        assert client.get(path).status_code == status.HTTP_404_NOT_FOUND
        client.cookies.set('refresh_token', _signed_with_another_key(genuine))
        refused = client.get(path)
        assert refused.status_code == status.HTTP_401_UNAUTHORIZED
        assert refused.json()['detail']['code'] == 'NOT_AUTHENTICATED'

    def test_an_access_token_does_not_open_the_notification_socket(
        self, client: TestClient, test_user
    ) -> None:
        url = '/api/v1/ws/notifications'
        genuine = create_access_token({'sub': str(test_user.id), 'sid': 'forgery'})

        with client.websocket_connect(url, subprotocols=['bearer', genuine]) as ws:
            assert ws.accepted_subprotocol == 'bearer'
        forged = _signed_with_another_key(genuine)
        with pytest.raises(WebSocketDisconnect) as refused:
            with client.websocket_connect(url, subprotocols=['bearer', forged]):
                pass
        assert refused.value.code == 4001
        assert refused.value.reason == 'Invalid token'

    def test_a_reset_link_does_not_reach_the_password(
        self, client: TestClient, test_user
    ) -> None:
        """The check and the confirm read the link through the same door."""
        genuine = create_password_reset_token(test_user.id)
        url = '/api/v1/auth/password-reset/check'

        assert client.post(url, json={'token': genuine}).status_code == 204
        refused = client.post(url, json={'token': _signed_with_another_key(genuine)})
        assert refused.status_code == status.HTTP_400_BAD_REQUEST
        assert refused.json()['detail']['code'] == 'INVALID_RESET_TOKEN'

    def test_a_sandbox_cookie_does_not_lead_into_an_account(self) -> None:
        account = uuid4()
        genuine = create_demo_sandbox_token(account)

        assert read_demo_sandbox_subject(genuine) == account
        assert read_demo_sandbox_subject(_signed_with_another_key(genuine)) is None
