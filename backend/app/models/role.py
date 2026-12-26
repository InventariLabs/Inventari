import uuid
from datetime import UTC, datetime
from typing import TYPE_CHECKING

from sqlalchemy import DateTime, ForeignKey, String
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base

if TYPE_CHECKING:
    from app.models.organization import Organization
    from app.models.user import User


class Role(Base):
    """A named set of permissions that can be assigned to users.

    ``organization_id`` is required: a row without one could be read as belonging to
    every organization and grant its permissions in all of them. ``is_system`` marks a
    role an organization's administrator may not edit. The four built-in levels are not
    rows: they live on ``User.role`` and their permissions are computed.
    """

    __tablename__ = 'roles'

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id'), index=True, nullable=False
    )
    name: Mapped[str] = mapped_column(String(100))
    # List of permission strings, e.g. ['items:read', 'pos:sell']
    permissions: Mapped[list[str]] = mapped_column(
        JSONB, default=list, server_default='[]'
    )
    # System roles cannot be deleted by org admins
    is_system: Mapped[bool] = mapped_column(default=False, server_default='false')
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )

    organization: Mapped['Organization'] = relationship(foreign_keys=[organization_id])
    user_roles: Mapped[list['UserRole']] = relationship(
        back_populates='role', cascade='all, delete-orphan'
    )


class UserRole(Base):
    """Many-to-many join between users and roles."""

    __tablename__ = 'user_roles'

    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey('users.id'), primary_key=True)
    role_id: Mapped[uuid.UUID] = mapped_column(ForeignKey('roles.id'), primary_key=True)

    user: Mapped['User'] = relationship(back_populates='user_roles')
    role: Mapped['Role'] = relationship(back_populates='user_roles')
