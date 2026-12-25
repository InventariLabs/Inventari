"""An assistant has no mailbox: nothing addressed to it leaves the server."""

from email.mime.multipart import MIMEMultipart
from unittest.mock import patch

import pytest

from app.models.user import ASSISTANT_EMAIL_DOMAIN
from app.services import email_service

pytestmark = pytest.mark.unit


def _message_to(address: str) -> MIMEMultipart:
    message = MIMEMultipart()
    message['To'] = address
    return message


@pytest.mark.parametrize(
    ('address', 'connections'),
    [(f'assistant-1@{ASSISTANT_EMAIL_DOMAIN}', 0), ('person@example.com', 1)],
)
def test_only_a_person_is_connected_to(address: str, connections: int) -> None:
    cfg = email_service.SMTPConfig(
        host='mail.example.com',
        port=25,
        user=None,
        password=None,
        from_email='app@example.com',
        from_name=None,
        encryption=email_service.SmtpEncryption.NONE,
    )
    with patch.object(email_service, '_connect') as connect:
        email_service._send_message(cfg, _message_to(address))

    assert connect.call_count == connections
