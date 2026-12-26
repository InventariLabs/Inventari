"""Module-safe transactional email API.

An organization's mail leaves through the server it named in Settings → Email, or the
installation's own when it named none. SMTP is best-effort: treat the boolean result as
informational and never let an email failure block business logic.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.public_api._access import reads, writes
from app.services.email_service import (
    EmailService,
    email_button,
    email_fallback_link,
    email_shell,
)


class CoreEmailAPI:
    """Public Core API for sending transactional email from modules."""

    @staticmethod
    @reads
    def render_shell(heading: str, body_html: str, footer: str) -> str:
        """The card every transactional email arrives in.

        *body_html* is inserted as it is: escape anything a person typed first.
        """
        return email_shell(heading, body_html, footer)

    @staticmethod
    @reads
    def render_button(url: str, label: str) -> str:
        """The one centred call to action these emails carry."""
        return email_button(url, label)

    @staticmethod
    @reads
    def render_fallback_link(intro: str, url: str) -> str:
        """The address spelled out, for a client that shows no button."""
        return email_fallback_link(intro, url)

    @staticmethod
    @reads
    def is_configured() -> bool:
        """Whether the installation's own server could send a message at all.

        It ignores the server an organization set up; for a mail that belongs to one,
        ask ``can_send_async``.
        """
        return EmailService.is_configured()

    @staticmethod
    @reads
    async def can_send_async(db: AsyncSession, organization_id: UUID) -> bool:
        """Whether a message ``send_async`` queues for this organization could leave.

        Counts both the server the organization named and the installation's own.
        ``send_async`` answers ``True`` once the row is queued, mail server or not, so
        ask this first when the reader must be told that nothing will arrive.
        """
        from app.services.auth_service import AuthService

        return EmailService.is_configured(
            await AuthService.get_org_smtp_config_async(db, organization_id)
        )

    @staticmethod
    @writes
    async def send_async(
        to_email: str,
        subject: str,
        html_content: str,
        smtp_config: dict[str, Any] | None = None,
        *,
        organization_id: UUID,
    ) -> bool:
        """Send an HTML email asynchronously (SMTP I/O offloaded to a thread).

        Returns ``True`` on success, ``False`` on failure.

        ``organization_id`` is the tenant the mail belongs to. The durable queue retries
        for about seven minutes and then marks the row failed, and a person meets that
        row only through its organization: a mail queued without one fails unseen.
        """
        return await EmailService.send_email_async(
            to_email,
            subject,
            html_content,
            smtp_config,
            organization_id=organization_id,
        )

    @staticmethod
    @writes
    async def send_with_attachment_async(
        to_email: str,
        subject: str,
        html_content: str,
        attachment_bytes: bytes,
        attachment_filename: str,
        smtp_config: dict[str, Any] | None = None,
        *,
        organization_id: UUID,
    ) -> bool:
        """Send an HTML email with an attachment via the durable queue.

        ``organization_id`` tags the queued row with its tenant. Returns ``True`` on
        success, ``False`` on failure — best-effort, never block business logic on it.
        """
        return await EmailService.send_email_with_attachment_async(
            to_email=to_email,
            subject=subject,
            html_content=html_content,
            attachment_bytes=attachment_bytes,
            attachment_filename=attachment_filename,
            smtp_config=smtp_config,
            organization_id=organization_id,
        )
