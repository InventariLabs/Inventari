"""A link sealed under one key is copied again after the key is rotated."""

from __future__ import annotations

from collections.abc import Iterator

import pytest
from fastapi.testclient import TestClient

from app.cli.commands_secrets import reencrypt_secrets_impl
from app.config import settings
from app.core.testing import ModuleTestHelper
from app.models.partner import Partner
from app.modules.order_link.tests.conftest import API, issue
from app.services import crypto_service

pytestmark = [pytest.mark.integration]


def _forget_keys() -> None:
    for cached in (
        crypto_service._get_fernet,
        crypto_service._previous_fernets,
        crypto_service._get_module_aead,
        crypto_service._previous_module_aeads,
    ):
        cached.cache_clear()


@pytest.fixture
def rotate(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    yield
    _forget_keys()


class TestASealedTokenAndTheKey:
    def test_the_same_address_is_copied_under_the_new_key_alone(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        headers: dict[str, str],
        customer: Partner,
        monkeypatch: pytest.MonkeyPatch,
        rotate: None,
    ) -> None:
        # Its own key from the start: the signing key is always tried as well,
        # and would open a token nothing had rewritten.
        monkeypatch.setattr(settings, 'ENCRYPTION_KEY', 'the-key-it-was-sealed-under')
        _forget_keys()
        token = issue(client, headers, customer)

        monkeypatch.setattr(settings, 'ENCRYPTION_KEY', 'a-key-set-after-the-link')
        monkeypatch.setattr(
            settings, 'PREVIOUS_ENCRYPTION_KEY', 'the-key-it-was-sealed-under'
        )
        _forget_keys()

        reencrypt_secrets_impl(h.db)
        h.db.commit()
        monkeypatch.setattr(settings, 'PREVIOUS_ENCRYPTION_KEY', '')
        _forget_keys()

        copied = client.post(f'{API}/partners/{customer.id}/link/copy', headers=headers)

        assert copied.status_code == 200, copied.text
        assert copied.json()['url'].endswith(f'#{token}')
