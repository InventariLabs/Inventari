from typing import Any
from uuid import UUID

from fastapi import Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import SystemPermission, UserContextDTO
from app.core.deps import get_async_db
from app.core.exceptions import ForbiddenException
from app.core.public_api import core_api
from app.i18n.service import get_current_lang, get_error_message
from app.services.identity_service import get_current_user, get_current_user_context


def _check_admin(current_user: UserContextDTO) -> None:
    """Allow the built-in admin level or any custom role holding admin:access.

    API-key contexts are refused: their permission set never contains it.
    """
    if current_user.role == 'admin':
        return
    if current_user.has_permission(SystemPermission.ADMIN_ACCESS):
        return
    raise ForbiddenException(
        get_error_message('admin_permissions_required', get_current_lang())
    )


async def get_current_admin_user(
    current_user: UserContextDTO = Depends(get_current_user_context),
) -> UserContextDTO:
    """Return the current user if they may act as an organization administrator (see
    ``_check_admin``).
    """
    _check_admin(current_user)
    return current_user


async def get_superuser(
    current_user: Any = Depends(get_current_user),
) -> object:
    """Ensures the current user is a system-wide superuser."""
    if not current_user.is_superuser:
        raise ForbiddenException(
            get_error_message('superuser_required', get_current_lang())
        )
    return current_user


async def get_user_storage_ids(
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> list[UUID]:
    """Dependency to get storage IDs for the current user."""
    if not current_user.organization_id:
        return []
    return await core_api.locations.list_storage_ids_async(
        db, current_user.organization_id
    )
