from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import (
    StorageTypeCreateDTO,
    StorageTypeDTO,
    StorageTypeUpdateDTO,
    SystemPermission,
    UserContextDTO,
)
from app.core.deps import (
    get_async_db,
    get_current_user_context,
    require_org,
    require_permission,
)
from app.core.exceptions import (
    NotFoundException,
    map_service_errors,
    refuse_named_nulls,
)
from app.core.public_api import core_api
from app.i18n.service import get_current_lang
from app.schemas.pagination import PaginatedResponse

router = APIRouter()

# Everything a profile seeds or a module declares is offered; only these are held back.
# An allow-list would have to grow with every new vertical.
_HIDDEN_CODES = {
    # Type of the virtual locations (consumption, loss, production), never a place the
    # user picks.
    'SYSTEM',
    # Retired: kept for organizations that still have locations on them.
    'WINE_CELLAR',
    'DRY_STORAGE',
    'TOOLBOX',
    'BOOKSHELF',
    # Retired too: the equipment module declares its own types for the same places
    # ("Server Room", "IT Storage / Warehouse"), and only those carry the equipment
    # fields.
    'IT_RACK',
    'ASSET_STORAGE',
}


def _filter_and_dedupe(
    types_: list[StorageTypeDTO], extra_hidden: set[str] | None = None
) -> list[StorageTypeDTO]:
    """Group by type_code, hide internal/retired types, keep one row per code.

    Creation refuses a duplicate code within an organization, but older rows may still
    share one. The first row wins, and the service sorts deterministically, so the
    answer does not depend on the table's physical order.
    """
    hidden = _HIDDEN_CODES | (extra_hidden or set())
    type_map: dict[str, StorageTypeDTO] = {}
    for st in types_:
        if st.type_code in hidden:
            continue
        if st.type_code not in type_map:
            type_map[st.type_code] = st
    return list(type_map.values())


async def _codes_declared_by_disabled_modules(
    db: AsyncSession, org_id: UUID
) -> set[str]:
    """Storage-type codes declared by the modules this organization turned off.

    Without the equipment module nothing explains the fields of its "Server Room", so
    the list holds such types back until the module returns. The rows stay in the
    database, because locations stand on them. Matching goes by declared code, the
    identity the seeder upserts by.
    """
    from app.core.module_registry import module_registry
    from app.core.modules import is_module_enabled_async

    codes: set[str] = set()
    for module in module_registry.get_all():
        if not module.metadata.storage_types:
            continue
        if await is_module_enabled_async(db, org_id, module.metadata.name):
            continue
        codes.update(decl.code for decl in module.metadata.storage_types)
    return codes


@router.get('', response_model=PaginatedResponse[StorageTypeDTO])
async def get_storage_types(
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    current_user: UserContextDTO = Depends(get_current_user_context),
    _: object = require_permission(SystemPermission.STORAGES_READ),
) -> Any:
    """
    List the storage location types of the caller's organization.

    One row per type_code, in a stable order. Types declared by a module the
    organization does not have enabled are left out.
    """
    org_id = require_org(current_user)
    types_ = await core_api.location_types.list_for_org_async(db, org_id)
    visible = _filter_and_dedupe(
        types_, await _codes_declared_by_disabled_modules(db, org_id)
    )
    return PaginatedResponse.from_full_list(visible, offset=offset, limit=limit)


@router.post('', response_model=StorageTypeDTO, status_code=status.HTTP_201_CREATED)
async def create_storage_type(
    storage_type_in: StorageTypeCreateDTO,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    _: object = require_permission(SystemPermission.STORAGES_WRITE),
) -> Any:
    """Create a storage location type owned by the caller's organization."""
    require_org(current_user)
    return await core_api.location_types.create_async(
        db, storage_type_in, current_user, get_current_lang()
    )


@router.get('/{location_type_id}', response_model=StorageTypeDTO)
async def get_storage_type(
    location_type_id: UUID,
    db: AsyncSession = Depends(get_async_db, scope='function'),
    current_user: UserContextDTO = Depends(get_current_user_context),
    _: object = require_permission(SystemPermission.STORAGES_READ),
) -> Any:
    """Storage location type details."""
    lang = get_current_lang()
    org_id = require_org(current_user)
    # Org-scoped: only a type of the caller's organization or a system type.
    storage_type = await core_api.location_types.get_by_id_async(
        db, location_type_id, org_id
    )
    if not storage_type:
        raise NotFoundException('storage_type', lang)

    return storage_type


@router.put('/{location_type_id}', response_model=StorageTypeDTO)
@map_service_errors
async def update_storage_type(
    location_type_id: UUID,
    storage_type_in: StorageTypeUpdateDTO,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    _: object = require_permission(SystemPermission.STORAGES_WRITE),
) -> Any:
    """
    Update a storage location type.
    If it's a global system type, fork it for the organization first.
    """
    refuse_named_nulls(
        storage_type_in,
        {'name', 'behavior_mode', 'context_schema', 'field_definitions'},
    )
    lang = get_current_lang()
    result = await core_api.location_types.update_async(
        db, location_type_id, storage_type_in, current_user, lang
    )
    if result is None:
        raise NotFoundException('storage_type', lang)
    return result


@router.delete('/{location_type_id}', status_code=status.HTTP_204_NO_CONTENT)
@map_service_errors
async def delete_storage_type(
    location_type_id: UUID,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    _: object = require_permission(SystemPermission.STORAGES_WRITE),
) -> None:
    """Delete a storage location type (only non-system types that are not in use)."""
    lang = get_current_lang()
    deleted = await core_api.location_types.delete_async(
        db, location_type_id, current_user
    )
    if not deleted:
        raise NotFoundException('storage_type', lang)
    return None
