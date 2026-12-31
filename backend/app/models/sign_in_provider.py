import uuid
from datetime import UTC, date, datetime

from sqlalchemy import Date, DateTime, ForeignKey, String
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class SignInProvider(Base):
    """The OpenID Connect provider people sign in with; one row per installation.

    Not per organization: whoever names the provider decides whose address it
    vouches for, across every organization here.
    """

    __tablename__ = 'sign_in_providers'

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    #: The words on the sign-in button.
    name: Mapped[str] = mapped_column(String(80))
    issuer: Mapped[str] = mapped_column(String(255))
    client_id: Mapped[str] = mapped_column(String(255))
    client_secret_enc: Mapped[str] = mapped_column(String)
    #: As the administrator gave it; the provider does not tell.
    client_secret_expires_on: Mapped[date | None] = mapped_column(Date)
    #: The warning already sent about that date: 'soon' or 'due'.
    client_secret_warned: Mapped[str | None] = mapped_column(String(8))
    is_enabled: Mapped[bool] = mapped_column(default=False)
    #: When a superuser last proved the current connection by signing in with it.
    proved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    #: Only ever True while the provider is enabled and proved.
    passwords_disabled: Mapped[bool] = mapped_column(default=False)
    #: Whether a person with no account or invitation becomes a member of
    #: ``organization_id``, with ``member_role``, from one of ``member_domains``.
    creates_members: Mapped[bool] = mapped_column(default=False)
    member_role: Mapped[str] = mapped_column(String(50), default='user')
    member_domains: Mapped[list[str]] = mapped_column(JSONB, default=list)
    organization_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('organizations.id', ondelete='SET NULL')
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(UTC),
        onupdate=lambda: datetime.now(UTC),
    )
