from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING
from uuid import UUID

from pydantic import BaseModel

from ._system_dtos import SystemPermission

if TYPE_CHECKING:
    from ._core_dtos import OrganizationDTO


class UserContextDTO(BaseModel):
    """Authenticated user context with granular permissions."""

    id: UUID
    organization_id: UUID | None = None
    organization: OrganizationDTO | None = None
    role: str = 'user'
    email: str | None = None
    is_superuser: bool = False
    permissions: set[SystemPermission] = set()
    # Custom permissions modules register (e.g. 'pos:sell').
    extra_permissions: set[str] = set()

    def has_permission(self, permission: SystemPermission | str) -> bool:
        """Check if user has a specific permission.

        Accepts a SystemPermission or a string a module declared in its manifest (e.g.
        'approvals:approve'). Admins bypass all checks.
        """
        if self.role == 'admin':
            return True
        # `SystemPermission` is a StrEnum, so a system permission named by its string
        # ('items:read') is found here too.
        if permission in self.permissions:
            return True
        return str(permission) in self.extra_permissions


class AssistantDTO(BaseModel):
    """An account an AI agent or an automation acts through."""

    id: UUID
    #: The name as an administrator typed it.
    name: str
    #: The name everything else shows, marked as an assistant's.
    display_name: str
    is_active: bool
    #: The built-in level; ``role_id`` set means the custom role governs.
    role: str
    role_id: UUID | None = None
    role_name: str | None = None
    #: What its custom role carries and no assistant may hold: without effect.
    ignored_permissions: list[str] = []
    created_at: datetime
