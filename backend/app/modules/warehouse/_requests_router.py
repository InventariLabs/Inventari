"""The request screen's endpoints.

Apart from the module's router, which asks ``warehouse:read`` or
``warehouse:write`` of everything under it: asking takes ``warehouse:request``
alone.
"""

from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.dtos import UserContextDTO
from app.core.deps import (
    get_async_db,
    get_current_user_context,
    require_org,
    require_permission,
)
from app.core.exceptions import map_service_errors
from app.core.module_sdk import PaginatedResponse
from app.core.modules import require_module

from ._schemas_requests import RequestableProduct, RequestCreate, RequestSchema
from .request_service import (
    create_request_async,
    describe_requests_async,
    offered_products_async,
    own_requests_async,
)
from .router import router as guarded_router

router = APIRouter(
    prefix='/requests',
    dependencies=[
        Depends(require_module('warehouse')),
        require_permission('warehouse:request'),
    ],
)


@router.get('/products', response_model=PaginatedResponse[RequestableProduct])
@map_service_errors
async def list_requestable_products(
    search: str = Query('', max_length=100),
    limit: int = Query(10, ge=1, le=50),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> PaginatedResponse[RequestableProduct]:
    """The products a name, code or SKU finds, with what is on hand."""
    items = await offered_products_async(db, org_id, search, limit)
    return PaginatedResponse.from_slice(items, 0, limit, len(items))


@router.get('', response_model=PaginatedResponse[RequestSchema])
@map_service_errors
async def list_own_requests(
    offset: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=100),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> PaginatedResponse[RequestSchema]:
    """The caller's own requests, newest first."""
    items, total = await own_requests_async(
        db, org_id, current_user.id, offset=offset, limit=limit
    )
    return PaginatedResponse.from_slice(items, offset, limit, total)


@router.post('', response_model=RequestSchema, status_code=status.HTTP_201_CREATED)
@map_service_errors
async def create_request(
    data: RequestCreate,
    idempotency_key: str | None = Header(None, min_length=8, max_length=64),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> RequestSchema:
    """Ask the warehouse for goods.

    Saved as a draft internal issue, or sent to approval where one is asked.
    Sending the same ``Idempotency-Key`` again returns the first request.
    """
    doc = await create_request_async(
        db, org_id, data, current_user.id, post_key=idempotency_key
    )
    return (await describe_requests_async(db, org_id, [doc]))[0]


#: What the module mounts. Side by side: the guarded router asks read or write
#: of all it holds, and somebody who may only ask for goods has neither.
module_router = APIRouter()
module_router.include_router(guarded_router)
module_router.include_router(router)
