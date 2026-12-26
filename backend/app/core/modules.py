from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core._base_module import BaseModule
from app.core._module_declarations import (
    ALWAYS_ENABLED_MODULES,
    CORE_MODULES,
    CategoryDeclaration,
    LocalizedText,
    ModuleMetadata,
    StorageLocationDeclaration,
    StorageTypeDeclaration,
)
from app.core._require_module import require_module


async def is_module_enabled_async(
    db: AsyncSession, org_id: UUID, module_name: str
) -> bool:
    """Is *module_name* enabled for *org_id*?

    For cross-module APIs to guard writes. It reads the column uncached, as
    ``core_api.organizations`` does; ``_check_module_enabled`` is the cached
    per-request HTTP guard.
    """
    from app.services._org_reads import is_module_enabled_async as read_column

    return await read_column(db, org_id, module_name)


__all__ = [
    'CORE_MODULES',
    'ALWAYS_ENABLED_MODULES',
    'CategoryDeclaration',
    'LocalizedText',
    'StorageLocationDeclaration',
    'StorageTypeDeclaration',
    'ModuleMetadata',
    'BaseModule',
    'require_module',
    'is_module_enabled_async',
]
