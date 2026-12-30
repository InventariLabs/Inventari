import smtplib
import socket
from collections.abc import Callable
from dataclasses import dataclass
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from enum import StrEnum
from typing import Any, cast
from uuid import UUID

import markupsafe

from app.config import settings
from app.core.async_utils import run_sync_in_thread
from app.core.db_retry import mark_external_effect
from app.core.logging import get_logger
from app.core.ssrf_guard import WebhookUrlRejectedError, pin_public_address
from app.i18n import (
    get_invitation_email_content,
    get_password_reset_email_content,
    get_registration_email_content,
)
from app.i18n.service import get_current_lang, get_error_message
from app.models.user import ASSISTANT_EMAIL_DOMAIN

logger = get_logger(__name__)


#: Without it an unreachable host holds the request for the system TCP limit.
SMTP_TIMEOUT_SECONDS = 15


class SmtpEncryption(StrEnum):
    """Transport security, chosen explicitly."""

    NONE = 'none'
    STARTTLS = 'starttls'
    SSL = 'ssl'


def _encryption_implied_by_port(port: int) -> SmtpEncryption:
    """For configurations stored without ``encryption``; 465 is implicit TLS."""
    if port == 465:
        return SmtpEncryption.SSL
    if port == 587:
        return SmtpEncryption.STARTTLS
    return SmtpEncryption.NONE


@dataclass(frozen=True)
class SMTPConfig:
    """Resolved SMTP configuration (per-call override or system default)."""

    host: str | None
    port: int
    user: str | None
    password: str | None
    from_email: str | None
    from_name: str | None
    encryption: SmtpEncryption
    #: The host is one an organization named, not the installation's.
    own_server: bool = False

    @property
    def problem(self) -> str | None:
        """Why a message cannot leave with this configuration, or None.

        A relay without a login is fine; only one of username and password is not.
        """
        if not self.host:
            return 'SMTP is not configured'
        if bool(self.user) != bool(self.password):
            return (
                'SMTP username and password must both be set, or both left empty '
                'for a relay that does not ask for a login'
            )
        return None

    @property
    def is_configured(self) -> bool:
        return self.problem is None


@dataclass(frozen=True)
class EmailDeliveryResult:
    """Whether the message left, and — when it did not — what stopped it."""

    ok: bool
    error: str | None = None


def _resolve_smtp_config(smtp_config: dict[str, Any] | None) -> SMTPConfig:
    """Resolve SMTP config: per-call override, then system settings, then defaults.

    A demo drops the override: visitors are admins there and could reach any
    host and bypass the Mailpit inbox.
    """
    cfg = {} if settings.INVENTARI_DEMO else (smtp_config or {})
    port = cfg.get('port') or settings.SMTP_PORT or 587
    stored = cfg.get('encryption') or settings.SMTP_ENCRYPTION
    # A server named in the override brings its own login or none: the
    # installation's credentials must not be offered to it.
    own_server = bool(cfg.get('host'))
    return SMTPConfig(
        host=cfg.get('host') or settings.SMTP_HOST,
        port=port,
        user=cfg.get('user') or (None if own_server else settings.SMTP_USER),
        password=cfg.get('password')
        or (None if own_server else settings.SMTP_PASSWORD),
        from_email=cfg.get('from_email') or settings.EMAILS_FROM_EMAIL,
        from_name=cfg.get('from_name') or settings.EMAILS_FROM_NAME,
        encryption=SmtpEncryption(stored)
        if stored
        else _encryption_implied_by_port(port),
        own_server=own_server,
    )


def warn_if_system_smtp_is_plaintext() -> bool:
    """Warn when the deployment's own relay carries no TLS (fine for a local one).

    Returns whether it warned, for tests.
    """
    if not settings.SMTP_HOST:
        return False

    cfg = _resolve_smtp_config(None)
    if cfg.encryption is not SmtpEncryption.NONE:
        return False

    logger.warning(
        'SMTP is configured without TLS (host=%s port=%s): the relay password '
        'and every invitation and reset link cross the network in the clear. '
        'Set SMTP_ENCRYPTION=starttls (587) or ssl (465), or leave it as it is '
        'if the relay is on this host.',
        cfg.host,
        cfg.port,
    )
    return True


class _PublicAddressOnly(smtplib.SMTP):
    """Dials the address the guard checked; TLS still verifies the name."""

    def _get_socket(self, host: str, port: int, timeout: float) -> socket.socket:
        try:
            address = pin_public_address(host, port)
        except WebhookUrlRejectedError as exc:
            key = 'unresolved' if exc.reason == 'unresolved' else 'private'
            # An OSError, so it is reported like any other failure to connect.
            raise OSError(
                get_error_message(f'smtp_host_{key}', get_current_lang(), host=host)
            ) from exc
        # smtplib's own seam for the socket, which its type stubs leave out.
        dial: Callable[[str, int, float], socket.socket] = cast(
            Any, super()
        )._get_socket
        return dial(address, port, timeout)


class _PublicAddressOnlySSL(smtplib.SMTP_SSL, _PublicAddressOnly):
    """``SMTP_SSL`` wraps the socket the guarded class opens."""


def _connect(cfg: SMTPConfig) -> smtplib.SMTP:
    """Open the connection the configuration asked for, with a time limit."""
    assert cfg.host is not None
    ssl_wanted = cfg.encryption is SmtpEncryption.SSL
    if cfg.own_server and not settings.SMTP_ALLOW_PRIVATE_NETWORKS:
        guarded = _PublicAddressOnlySSL if ssl_wanted else _PublicAddressOnly
        return guarded(cfg.host, cfg.port, timeout=SMTP_TIMEOUT_SECONDS)
    plain = smtplib.SMTP_SSL if ssl_wanted else smtplib.SMTP
    return plain(cfg.host, cfg.port, timeout=SMTP_TIMEOUT_SECONDS)


def _send_message(cfg: SMTPConfig, msg: MIMEMultipart) -> None:
    """Send a built message with the configured encryption."""
    # An assistant has no mailbox, so its mail is dropped here.
    if str(msg['To'] or '').endswith(f'@{ASSISTANT_EMAIL_DOMAIN}'):
        return
    with _connect(cfg) as server:
        if cfg.encryption is SmtpEncryption.STARTTLS:
            server.starttls()
        if cfg.user and cfg.password:
            server.login(cfg.user, cfg.password)
        server.send_message(msg)


#: The card every transactional email arrives in, shared with module mails.
_SHELL = """<html>
    <body style="font-family: sans-serif; line-height: 1.6; color: #333;">
        <div style="max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #eee; border-radius: 10px;">
            <h2 style="color: #2563eb;">{heading}</h2>
{body}
            <hr style="border: 0; border-top: 1px solid #eee; margin: 20px 0;">
            <p style="font-size: 12px; color: #999;">{footer}</p>
        </div>
    </body>
</html>"""


def email_shell(heading: str, body_html: str, footer: str) -> str:
    """One card around every transactional email.

    *body_html* is inserted unescaped: anything a person typed must be escaped
    before it gets here.
    """
    return _SHELL.format(heading=heading, body=body_html, footer=footer)


def email_button(url: str, label: str) -> str:
    """The centred call-to-action button."""
    return (
        '            <div style="text-align: center; margin: 30px 0;">\n'
        f'                <a href="{url}" style="background-color: #2563eb; '
        'color: white; padding: 12px 25px; text-decoration: none; '
        f'border-radius: 8px; font-weight: bold;">{label}</a>\n'
        '            </div>'
    )


def email_fallback_link(intro: str, url: str) -> str:
    """The address spelled out, for clients that do not render the button."""
    return (
        f'            <p style="font-size: 12px; color: #666;">{intro}<br>\n'
        f'            <a href="{url}">{url}</a></p>'
    )


class EmailService:
    @staticmethod
    def is_configured(smtp_config: dict[str, Any] | None = None) -> bool:
        """Whether a message with this configuration could leave at all."""
        return _resolve_smtp_config(smtp_config).is_configured

    @staticmethod
    def deliver(
        to_email: str,
        subject: str,
        html_content: str,
        smtp_config: dict[str, Any] | None = None,
    ) -> EmailDeliveryResult:
        """Send an HTML email and report what happened.

        ``send_email`` answers only yes or no; the test-email endpoint needs the
        reason.
        """

        cfg = _resolve_smtp_config(smtp_config)

        if cfg.problem:
            logger.warning('%s. Email NOT sent.', cfg.problem)
            return EmailDeliveryResult(ok=False, error=cfg.problem)

        assert cfg.host is not None
        try:
            msg = MIMEMultipart()
            msg['From'] = f'{cfg.from_name} <{cfg.from_email}>'
            msg['To'] = to_email
            msg['Subject'] = subject

            msg.attach(MIMEText(html_content, 'html'))

            _send_message(cfg, msg)

            logger.info(f'Email sent successfully to {to_email}')
            return EmailDeliveryResult(ok=True)
        except (smtplib.SMTPException, OSError) as e:
            logger.error(f'Failed to send email to {to_email}: {e}')
            return EmailDeliveryResult(ok=False, error=str(e))

    @staticmethod
    def send_email(
        to_email: str,
        subject: str,
        html_content: str,
        smtp_config: dict[str, Any] | None = None,
    ) -> bool:
        """Send an HTML email with the given or default SMTP settings."""
        return EmailService.deliver(
            to_email, subject, html_content, smtp_config=smtp_config
        ).ok

    @staticmethod
    async def send_registration_link_async(
        to_email: str,
        registration_link: str,
        lang: str = 'en',
        smtp_config: dict[str, Any] | None = None,
        organization_id: UUID | None = None,
        failure_notice: dict[str, str] | None = None,
    ) -> bool:
        """Render and queue the registration email (durable ``email_jobs`` queue;
        TESTING sends directly)."""
        full_url = f'{settings.FRONTEND_URL.rstrip("/")}{registration_link}'

        t = get_registration_email_content(lang)

        html = email_shell(
            t['greeting'],
            f'            <p>{t["body"]}</p>\n            <p>{t["action"]}</p>\n'
            + email_button(full_url, t['button'])
            + '\n'
            + email_fallback_link(t['footer'], full_url),
            t['auto_gen'],
        )
        return await EmailService.send_email_async(
            to_email,
            t['subject'],
            html,
            smtp_config=smtp_config,
            organization_id=organization_id,
            failure_notice=failure_notice,
        )

    @staticmethod
    async def send_invitation_async(
        to_email: str,
        join_link: str,
        organization_name: str,
        role: str,
        lang: str = 'en',
        smtp_config: dict[str, Any] | None = None,
        organization_id: UUID | None = None,
        inviter_name: str | None = None,
    ) -> bool:
        """Render and queue the organization-invitation email.

        Without *inviter_name* the mail says "an administrator". *role* is a
        built-in level, which is translated, or a custom role's name, used as
        typed.
        """
        full_url = f'{settings.FRONTEND_URL.rstrip("/")}{join_link}'

        t = get_invitation_email_content(lang)
        role_label = t['roles'].get(role, role)

        # Both names are admin-typed and land in another person's mail client, so
        # they are escaped.
        safe_org = markupsafe.escape(organization_name)
        safe_role = markupsafe.escape(role_label)
        body = (
            t['body_named'].format(
                inviter=markupsafe.escape(inviter_name), organization=safe_org
            )
            if inviter_name
            else t['body'].format(organization=safe_org)
        )

        html = email_shell(
            t['greeting'],
            f'            <p>{body}</p>\n'
            f'            <p>{t["role_line"].format(role=safe_role)}</p>\n'
            f'            <p>{t["action"]}</p>\n'
            + email_button(full_url, t['button'])
            + '\n'
            + email_fallback_link(t['footer'], full_url)
            + f'\n            <p style="font-size: 12px; color: #666;">{t["expiry"]}</p>',
            t['auto_gen'],
        )
        subject = t['subject'].format(organization=organization_name)

        return await EmailService.send_email_async(
            to_email,
            subject,
            html,
            smtp_config=smtp_config,
            organization_id=organization_id,
        )

    @staticmethod
    async def send_password_reset_email_async(
        to_email: str,
        reset_link: str,
        lang: str = 'en',
        smtp_config: dict[str, Any] | None = None,
        organization_id: UUID | None = None,
    ) -> bool:
        """Render and queue the password-reset email (TESTING sends directly)."""
        full_url = f'{settings.FRONTEND_URL.rstrip("/")}{reset_link}'

        t = get_password_reset_email_content(lang)

        html = email_shell(
            t['greeting'],
            f'            <p>{t["body"]}</p>\n            <p>{t["action"]}</p>\n'
            + email_button(full_url, t['button'])
            + '\n'
            + email_fallback_link(t['footer'], full_url)
            + f'\n            <p style="font-size: 12px; color: #b91c1c;">{t["expiry"]}</p>',
            t['auto_gen'],
        )

        return await EmailService.send_email_async(
            to_email,
            t['subject'],
            html,
            smtp_config=smtp_config,
            organization_id=organization_id,
        )

    # ── async wrappers (avoids blocking the event loop) ──────────────────

    @staticmethod
    def _send_email_with_attachment(
        to_email: str,
        subject: str,
        html_content: str,
        attachment_bytes: bytes,
        attachment_filename: str,
        smtp_config: dict[str, Any] | None = None,
    ) -> EmailDeliveryResult:
        """Send an HTML email with an attachment (sync SMTP I/O).

        Only the email-jobs worker and the TESTING path call it; others use
        ``send_email_with_attachment_async``, which avoids a sync/async twin.
        Returns the reason for the job row.
        """
        from email import encoders
        from email.mime.base import MIMEBase

        cfg = _resolve_smtp_config(smtp_config)
        if cfg.problem:
            logger.warning('%s. Email NOT sent.', cfg.problem)
            return EmailDeliveryResult(ok=False, error=cfg.problem)
        assert cfg.host is not None
        try:
            msg = MIMEMultipart()
            msg['From'] = f'{cfg.from_name} <{cfg.from_email}>'
            msg['To'] = to_email
            msg['Subject'] = subject
            msg.attach(MIMEText(html_content, 'html'))
            part = MIMEBase('application', 'octet-stream')
            part.set_payload(attachment_bytes)
            encoders.encode_base64(part)
            part.add_header(
                'Content-Disposition',
                f'attachment; filename="{attachment_filename}"',
            )
            msg.attach(part)
            _send_message(cfg, msg)
            logger.info(f'Email with attachment sent to {to_email}')
            return EmailDeliveryResult(ok=True)
        except (smtplib.SMTPException, OSError) as e:
            logger.error(f'Failed to send email with attachment to {to_email}: {e}')
            return EmailDeliveryResult(ok=False, error=str(e))

    @staticmethod
    async def send_email_async(
        to_email: str,
        subject: str,
        html_content: str,
        smtp_config: dict[str, Any] | None = None,
        organization_id: UUID | None = None,
        failure_notice: dict[str, str] | None = None,
    ) -> bool:
        """Queue the email for durable delivery.

        Returns True once the ``email_jobs`` row is accepted; the worker retries.
        TESTING sends at once in a thread. ``organization_id`` tags the tenant.
        """
        # Neither path is undone by a rollback (the job row commits in the queue's
        # own transaction), so a retried request would send twice.
        mark_external_effect('email:queued')
        if settings.TESTING:
            return await run_sync_in_thread(
                lambda: EmailService.send_email(
                    to_email, subject, html_content, smtp_config
                )
            )
        from app.services.email_jobs import enqueue_email_job

        job_id = await enqueue_email_job(
            to_email,
            subject,
            html_content,
            smtp_config=smtp_config,
            organization_id=organization_id,
            failure_notice=failure_notice,
        )
        return job_id is not None

    @staticmethod
    async def send_email_with_attachment_async(
        to_email: str,
        subject: str,
        html_content: str,
        attachment_bytes: bytes,
        attachment_filename: str,
        smtp_config: dict[str, Any] | None = None,
        organization_id: UUID | None = None,
    ) -> bool:
        """``send_email_async`` for a message with an attachment."""
        mark_external_effect('email:queued-with-attachment')
        if settings.TESTING:
            result = await run_sync_in_thread(
                lambda: EmailService._send_email_with_attachment(
                    to_email,
                    subject,
                    html_content,
                    attachment_bytes,
                    attachment_filename,
                    smtp_config,
                )
            )
            return result.ok
        from app.services.email_jobs import enqueue_email_job

        job_id = await enqueue_email_job(
            to_email,
            subject,
            html_content,
            smtp_config=smtp_config,
            attachment_bytes=attachment_bytes,
            attachment_filename=attachment_filename,
            organization_id=organization_id,
        )
        return job_id is not None


email_service = EmailService()
