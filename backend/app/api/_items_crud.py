from typing import Any
from uuid import UUID

from fastapi import (
    APIRouter,
    Depends,
    Header,
    Query,
    Response,
    status,
)
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_user_storage_ids
from app.core.contracts import SystemPermission, UserContextDTO
from app.core.deps import (
    get_async_db,
    get_current_user_context,
    module_scopes_held,
    require_any_permission,
    require_permission,
)
from app.core.edit_version import etag_of
from app.core.exceptions import (
    AppException,
    ConflictException,
    NotFoundException,
    refuse_named_nulls,
)
from app.core.interceptors import InterceptorError
from app.core.module_ownership import item_belongs_to_module
from app.core.module_scope import get_context_tags_of
from app.schemas.item import (
    Item as ItemSchema,
)
from app.schemas.item import (
    ItemDeleteRequest,
    ItemUpdate,
)
from app.services.items import (
    delete_item as delete_item_service,
)
from app.services.items import (
    purge_item as purge_item_service,
)
from app.services.items import (
    restore_item as restore_item_service,
)
from app.services.items import (
    update_item as update_item_service,
)
from app.services.items._query_get import get_any_item_in_locations_or_404_async
from app.services.items._query_special import (
    get_item_or_404_async,
    production_order_number_for_item_async,
)

router = APIRouter()

#: The equipment register's asset card opens a record, archived or not, by id through
#: this Core read, so the register's read admits it. The same names bound the answer: a
#: holder of the module's read opens that module's records only, and any other product
#: is a 404. Changing or deleting a record keeps the Core write keys.
_MODULE_READS = ('equipment:read',)
_READS_ONE_ITEM = require_any_permission(SystemPermission.ITEMS_READ, *_MODULE_READS)


@router.get('/{item_id}', response_model=ItemSchema)
async def get_item(
    item_id: UUID,
    response: Response,
    include_archived: bool = Query(
        False,
        description='Answer an archived product instead of the '
        'archive-pointing 404. A screen whose record stays reachable after '
        'archiving — the Equipment card, linked from assignment history — '
        'asks for it; the live lists never do.',
    ),
    user_storage_ids: list[UUID] = Depends(get_user_storage_ids),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    _: object = _READS_ONE_ITEM,
) -> Any:
    """Product details, with the version an edit names in ``If-Match`` as the ETag."""
    item = await get_item_or_404_async(
        db, item_id, user_storage_ids, include_archived=include_archived
    )
    if not current_user.has_permission(SystemPermission.ITEMS_READ) and not any(
        item_belongs_to_module(item, module, get_context_tags_of(module))
        for module in module_scopes_held(current_user, _MODULE_READS)
    ):
        raise NotFoundException('item')
    response.headers['ETag'] = etag_of(item.version)
    production_order_number = await production_order_number_for_item_async(db, item.id)
    return ItemSchema.model_validate(item).model_copy(
        update={'production_order_number': production_order_number}
    )


@router.put('/{item_id}', response_model=ItemSchema)
async def update_item(
    item_id: UUID,
    item_in: ItemUpdate,
    response: Response,
    if_match: str | None = Header(
        None,
        description='The ETag of the copy the edit was made on. When the '
        'product has been changed since, the edit is refused with 409 '
        'EDIT_CONFLICT and nothing is written. Without it the edit is '
        'applied whatever changed in the meantime.',
    ),
    user_storage_ids: list[UUID] = Depends(get_user_storage_ids),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    _: object = require_permission(SystemPermission.ITEMS_WRITE),
) -> Any:
    """Update product; the answer's ETag is the version the next edit names."""
    refuse_named_nulls(item_in, {'name', 'quantity', 'location_id'})
    # An edit with a quantity is a read-modify-write (``delta = new - old``), so the
    # record is locked: two edits measured against the same stale ``old`` would leave
    # the record and the stock it stands for at different numbers. An edit naming its
    # copy takes the same lock, so nobody moves the record between the version
    # comparison and the write.
    item = await get_item_or_404_async(
        db,
        item_id,
        user_storage_ids,
        for_update=item_in.quantity is not None or if_match is not None,
    )
    try:
        updated = await update_item_service(
            db=db, item=item, item_in=item_in, user=current_user, if_match=if_match
        )
        response.headers['ETag'] = etag_of(updated.version)
        return updated
    except InterceptorError as exc:
        raise AppException(
            status_code=422,
            code=exc.error_code or 'INTERCEPTOR_ERROR',
            message=exc.message,
        ) from exc


@router.delete('/{item_id}', status_code=status.HTTP_204_NO_CONTENT)
async def delete_item(
    item_id: UUID,
    delete_data: ItemDeleteRequest | None = None,
    user_storage_ids: list[UUID] = Depends(get_user_storage_ids),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    _: object = require_permission(SystemPermission.ITEMS_DELETE),
) -> None:
    """Soft-delete product (archive). Item is hidden but recoverable."""
    item = await get_any_item_in_locations_or_404_async(db, item_id, user_storage_ids)
    reason = delete_data.reason if delete_data else None
    notes = delete_data.notes if delete_data else None
    try:
        await delete_item_service(db, item, current_user, reason=reason, notes=notes)
    except InterceptorError as exc:
        # A veto is a state conflict (e.g. the asset is still checked out), so 409 with
        # the interceptor's code, as on the retire path.
        raise AppException(
            status_code=status.HTTP_409_CONFLICT,
            code=exc.error_code or 'INTERCEPTOR_ERROR',
            message=exc.message,
        ) from exc
    return None


@router.post('/{item_id}/restore', response_model=ItemSchema)
async def restore_item(
    item_id: UUID,
    user_storage_ids: list[UUID] = Depends(get_user_storage_ids),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    _: object = require_permission(SystemPermission.ITEMS_WRITE),
) -> Any:
    """Restore a soft-deleted product back to active state."""
    item = await get_any_item_in_locations_or_404_async(db, item_id, user_storage_ids)
    return await restore_item_service(db, item, current_user)


@router.delete('/{item_id}/purge', status_code=status.HTTP_204_NO_CONTENT)
async def purge_item(
    item_id: UUID,
    reason: str | None = Query(None, max_length=500),
    user_storage_ids: list[UUID] = Depends(get_user_storage_ids),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    _: object = require_permission(SystemPermission.ITEMS_PURGE),
) -> None:
    """Permanently delete an archived product. Cannot be undone."""
    item = await get_any_item_in_locations_or_404_async(db, item_id, user_storage_ids)
    try:
        await purge_item_service(db, item, current_user, reason=reason)
    except PermissionError as exc:
        # The organization disabled permanent deletion: 403 with an explicit code,
        # whatever the caller's permissions.
        raise AppException(
            status_code=status.HTTP_403_FORBIDDEN,
            code='PURGE_DISABLED',
            message=str(exc),
        ) from exc
    except InterceptorError as exc:
        # A module vetoed the purge (posted document lines, stock-take evidence, ...):
        # 409 with the blocker list from the interceptor's details.
        raise ConflictException(
            code=exc.error_code or 'PURGE_BLOCKED',
            message=exc.message,
            details=exc.details,
        ) from exc
    return None
