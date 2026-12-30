import functools
import uuid
from datetime import UTC, datetime
from typing import TYPE_CHECKING

from sqlalchemy import BigInteger, CheckConstraint, DateTime, ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base

if TYPE_CHECKING:
    from app.models.organization import Organization
    from app.models.role import UserRole
    from app.models.storage_location import StorageLocation
    from app.modules.stock_takes.models import StockTake


@functools.cache
def get_default_language() -> str:
    """Get default language from environment or return 'en'."""
    import os

    return os.getenv('DEFAULT_LANGUAGE', 'en')


#: Stored in place of a password hash on an account that has no password.
UNUSABLE_HASH = '!'
#: The domain of the placeholder that fills an assistant's unique e-mail
#: column: nothing is delivered there (RFC 2606), and no screen shows it.
ASSISTANT_EMAIL_DOMAIN = 'assistant.invalid'


class User(Base):
    __tablename__ = 'users'
    __table_args__ = (
        CheckConstraint(
            "NOT is_assistant OR (role IN ('viewer', 'user') "
            "AND NOT is_superuser AND hashed_password = '!')",
            name='ck_users_assistant_ceiling',
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    hashed_password: Mapped[str] = mapped_column(String(255))
    full_name: Mapped[str | None] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(UTC),
        onupdate=lambda: datetime.now(UTC),
    )

    # Language preference; NULL until somebody chooses one, and then the first
    # sign-in stores the browser's.
    preferred_language: Mapped[str | None] = mapped_column(
        String(10),
        default=get_default_language,
        server_default=get_default_language(),
    )

    # Multi-user support
    role: Mapped[str] = mapped_column(String(50), default='user')  # 'admin', 'user'
    is_active: Mapped[bool] = mapped_column(default=False, server_default='false')
    is_superuser: Mapped[bool] = mapped_column(
        default=False, server_default='false', index=True
    )

    #: An account an AI agent or an automation acts through: no e-mail of its
    #: own and no password, reached only by its API keys, never an
    #: administrator or an approver.
    is_assistant: Mapped[bool] = mapped_column(default=False, server_default='false')

    @property
    def journal_name(self) -> str:
        """What an audit entry calls this account.

        An assistant's address is a placeholder, so its marked name stands in.
        """
        if self.is_assistant and self.full_name:
            return self.full_name
        return self.email

    # SaaS Blocking
    is_blocked: Mapped[bool] = mapped_column(default=False, server_default='false')
    blocked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    blocking_reason: Mapped[str | None] = mapped_column(String(500))

    #: When the password was last replaced. API keys issued before it are refused;
    #: sessions are ended by the token blacklist, whose markers expire with them.
    credentials_changed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True)
    )

    # Brute-force protection
    failed_login_count: Mapped[int | None] = mapped_column(
        BigInteger, default=0, server_default='0'
    )
    locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    organization_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('organizations.id', use_alter=True),
        index=True,
    )

    #: The one module this member chose to see, or NULL for all of them. It only
    #: hides screens, and counts only while the organization covers it
    #: (``focus_mode_service``), so a switched-off module's name may sit here.
    focus_module: Mapped[str | None] = mapped_column(String(50), nullable=True)

    # Relationships
    organization: Mapped['Organization'] = relationship(
        back_populates='members', foreign_keys=[organization_id], lazy='selectin'
    )
    created_organizations: Mapped[list['Organization']] = relationship(
        back_populates='creator', foreign_keys='Organization.created_by'
    )
    storage_locations: Mapped[list['StorageLocation']] = relationship(
        back_populates='user', cascade='all, delete-orphan'
    )
    stock_takes: Mapped[list['StockTake']] = relationship(
        back_populates='user', cascade='all, delete-orphan'
    )
    user_roles: Mapped[list['UserRole']] = relationship(
        back_populates='user', cascade='all, delete-orphan'
    )

    @property
    def organization_name(self) -> str | None:
        """Helper to get organization name for admin views."""
        return self.organization.name if self.organization else None

    @property
    def has_password(self) -> bool:
        return self.hashed_password != UNUSABLE_HASH


class RegistrationRequest(Base):
    __tablename__ = 'registration_requests'

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    full_name: Mapped[str | None] = mapped_column(String(255))
    token: Mapped[str | None] = mapped_column(String(255), unique=True, index=True)
    preferred_language: Mapped[str] = mapped_column(
        String(10), default='en', server_default='en'
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    rejected_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    is_rejected: Mapped[bool] = mapped_column(default=False, server_default='false')

    approved_by_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey('users.id'))
    approved_by: Mapped['User | None'] = relationship(foreign_keys=[approved_by_id])
