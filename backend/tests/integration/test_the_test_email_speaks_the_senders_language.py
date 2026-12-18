"""The message an administrator sends to try the mail server."""

from unittest.mock import MagicMock

import pytest

from app.services.email_service import EmailDeliveryResult, EmailService


@pytest.mark.integration
class TestTestEmailLanguage:
    def test_the_test_email_is_written_in_the_senders_language(
        self, client, auth_headers, test_user, monkeypatch
    ) -> None:
        deliver = MagicMock(return_value=EmailDeliveryResult(ok=True))
        monkeypatch.setattr(EmailService, 'deliver', deliver)

        response = client.post(
            '/api/v1/organizations/my/test-email',
            headers={**auth_headers, 'Accept-Language': 'pl'},
            json={'host': 'smtp.example.com', 'port': 587},
        )

        assert response.status_code == 200, response.text
        to_email, subject, html = deliver.call_args.args
        assert to_email == test_user.email
        assert subject == 'Inventari - e-mail testowy'
        assert 'Ustawienia serwera poczty działają.' in html
        assert f'Wysłano na adres: <b>{test_user.email}</b>' in html
