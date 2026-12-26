import uuid
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import JSON, Boolean, DateTime, ForeignKey, String
from sqlalchemy.orm import Mapped, deferred, mapped_column, relationship

# `module_registry` re-exports the same set but pulls in the loader.
from app.core.module_safety import ALWAYS_ON_MODULES, is_always_on
from app.database import Base

if TYPE_CHECKING:
    from app.models.item import Item
    from app.models.storage_location import StorageLocation
    from app.models.storage_type import StorageType
    from app.models.user import User


class Organization(Base):
    """An organization, shared by multiple users; the storage locations belong to it,
    not to a user.
    """

    __tablename__ = 'organizations'

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(255))  # e.g. "Smith Family"
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id', use_alter=True)
    )

    # Modules enabled for this organization, at first only the always-on set. Onboarding
    # adds the chosen profile's modules to it, so a feature listed in this default would
    # reach every organization, whatever its profile leaves out.
    enabled_modules: Mapped[list[str]] = mapped_column(
        JSON,
        # Effective always-on: a dropped directory named like a feature
        # must not sit in every new organisation's enablement.
        default=lambda: sorted(
            name for name in ALWAYS_ON_MODULES if is_always_on(name)
        ),
    )

    # SaaS: Modules that the organization is ALLOWED to enable (premium features)
    # If null, only standard modules are allowed.
    allowed_modules: Mapped[list[str] | None] = mapped_column(JSON, nullable=True)

    # Global organization settings (LLM config, notifications, etc.)
    settings: Mapped[dict[str, Any]] = mapped_column(JSON, default=lambda: {})

    # SaaS/Cloud identifier
    short_id: Mapped[str | None] = mapped_column(String(20), unique=True, index=True)

    # Product profile selected during onboarding; the ids are defined in
    # ``app/seed_profiles`` (the neutral one is 'clean_core').
    # Using deferred to prevent crashes if migration is not yet applied.
    active_profile_id: Mapped[str | None] = deferred(
        mapped_column(String(50), nullable=True, server_default=None)
    )

    # Onboarding state: False until the org completes the starter-pack selection screen.
    # Using deferred to prevent crashes if migration is not yet applied.
    onboarding_completed: Mapped[bool | None] = deferred(
        mapped_column(Boolean, nullable=True, default=False, server_default='false')
    )

    # Single-module mode: the module the organization has focused on, or NULL
    # for the ordinary multi-module workspace. Deferred like the profile fields
    # so a not-yet-migrated database does not crash on import.
    focus_module: Mapped[str | None] = deferred(
        mapped_column(String(50), nullable=True, server_default=None)
    )

    # The enabled set captured on entering focus mode; leaving restores it —
    # the state before the choice, not the active profile's defaults. NULL
    # whenever the organization is not in focus mode.
    pre_focus_enabled_modules: Mapped[list[str] | None] = deferred(
        mapped_column(JSON, nullable=True, server_default=None)
    )

    # Modules the admin switched on (or back off) through POST /modules/toggle before
    # onboarding finished. A fresh organization holds only the always-on set, so these
    # are explicit decisions, and onboarding keeps them beside the profile's set. It
    # runs once (a second setup answers 409), so the column is read once. NULL whenever
    # nothing was toggled by hand.
    pre_onboarding_manual_modules: Mapped[list[str] | None] = deferred(
        mapped_column(JSON, nullable=True, server_default=None)
    )

    # Localization
    currency: Mapped[str] = mapped_column(
        String(3), default='USD', server_default='USD'
    )
    timezone: Mapped[str] = mapped_column(
        String(50), default='UTC', server_default='UTC'
    )

    tax_id: Mapped[str | None] = mapped_column(String(50), nullable=True)
    country: Mapped[str | None] = mapped_column(String(2), nullable=True)

    # The paper this organization's office prints on: 'a4' or 'letter'. NULL lets the
    # country column decide (``app.core.print_page_size``). Deferred like the other late
    # columns, so a not-yet-migrated database does not crash.
    print_page_size: Mapped[str | None] = deferred(
        mapped_column(String(10), nullable=True, server_default=None)
    )

    # Issuer identity for printed documents. The address holds no country: the
    # ``country`` column above does. ``logo_url`` is the file path in the org-scoped
    # storage (<org_id>/organizations/logo.<ext>).
    address: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    logo_url: Mapped[str | None] = mapped_column(String(500), nullable=True)

    # Relationships
    members: Mapped[list['User']] = relationship(
        back_populates='organization', foreign_keys='User.organization_id'
    )
    storage_locations: Mapped[list['StorageLocation']] = relationship(
        back_populates='organization', cascade='all, delete-orphan'
    )
    storage_types: Mapped[list['StorageType']] = relationship(
        back_populates='organization', cascade='all, delete-orphan'
    )
    creator: Mapped['User | None'] = relationship(
        foreign_keys=[created_by], back_populates='created_organizations'
    )
    invitations: Mapped[list['OrganizationInvitation']] = relationship(
        back_populates='organization',
        cascade='all, delete-orphan',
    )
    items: Mapped[list['Item']] = relationship(
        back_populates='organization', cascade='all, delete-orphan'
    )

    @staticmethod
    def is_module_enabled_value(
        enabled_modules: list[Any] | None, module_name: str
    ) -> bool:
        """Module-enablement check against a raw ``enabled_modules`` value.

        Shared by the ORM method and the CoreAPI column getter.
        """
        from app.core.module_safety import is_always_on, is_withheld

        if is_withheld(module_name):
            return False
        if is_always_on(module_name):
            return True
        if not enabled_modules:
            from app.core.module_registry import module_registry

            registered = module_registry.get(module_name)
            if registered:
                return not registered.metadata.is_premium
            return False
        return module_name in enabled_modules

    def is_module_enabled(self, module_name: str) -> bool:
        """Checks if a given module is enabled for this organization."""
        return self.is_module_enabled_value(self.enabled_modules, module_name)


class OrganizationInvitation(Base):
    """Invitation codes for joining an organization.

    A row names the address it was issued for and the account that redeemed it. With
    ``invited_email`` NULL it is a bearer code.
    """

    __tablename__ = 'organization_invitations'

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    organization_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey('organizations.id', ondelete='CASCADE')
    )
    code: Mapped[str] = mapped_column(String(10), unique=True, index=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(UTC)
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    created_by: Mapped[uuid.UUID] = mapped_column(ForeignKey('users.id'))
    is_used: Mapped[bool] = mapped_column(default=False)
    # What the account that redeems this code becomes. The join flow reads it from
    # the code, so inviting a manager needs no promotion after they arrive.
    role: Mapped[str] = mapped_column(String(50), default='user', server_default='user')
    # An org-scoped custom role the account that redeems this code gets on top
    # of the base level in `role`. NULL for plain enum-level invitations;
    # SET NULL when the role is deleted — the code degrades to its enum level.
    role_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('roles.id', ondelete='SET NULL'), default=None
    )
    # The address the code was issued for. Redemption checks it, so a link
    # sitting in the wrong mailbox for a week is worth nothing.
    invited_email: Mapped[str | None] = mapped_column(String(255), default=None)
    # Who redeemed it and when; SET NULL keeps the row readable after the account is
    # gone.
    used_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey('users.id', ondelete='SET NULL'), default=None
    )
    used_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), default=None
    )
    # Withdrawn by an administrator. The row stays so the history of who was
    # invited survives the withdrawal.
    revoked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), default=None
    )

    # Relationships
    organization: Mapped['Organization'] = relationship(back_populates='invitations')
    creator: Mapped['User'] = relationship(foreign_keys=[created_by])
