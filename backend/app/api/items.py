from typing import Any
from uuid import UUID

from fastapi import (
    APIRouter,
    Depends,
    Query,
    status,
)
from sqlalchemy.ext.asyncio import AsyncSession

from app.api._items_actions import router as actions_router
from app.api._items_crud import router as crud_router
from app.api._items_images import router as images_router
from app.api._items_import_export import router as import_export_router
from app.api._items_params import parse_template_ids
from app.api._items_product_templates import router as templates_router
from app.api._items_queries import router as queries_router
from app.core.contracts import SystemPermission, UserContextDTO
from app.core.db_utils import LIST_COUNT_CAP
from app.core.deps import (
    Idempotency,
    get_async_db,
    get_current_user_context,
    idempotency,
    require_permission,
)
from app.core.exceptions import (
    AppException,
    map_service_errors,
    refuse_named_nulls,
)
from app.core.interceptors import InterceptorError
from app.core.public_api import core_api
from app.schemas._common import BulkUpdateResponse
from app.schemas.item import (
    Item as ItemSchema,
)
from app.schemas.item import (
    ItemBulkUpdate,
    ItemCreate,
    ItemListResponse,
    ItemListRow,
    ProductPacks,
)
from app.services.items import (
    bulk_update_items as bulk_update_items_service,
)
from app.services.items import (
    create_item as create_item_service,
)
from app.services.items import (
    get_items as get_items_service,
)

router = APIRouter()
router.include_router(import_export_router)
router.include_router(queries_router)
# Must be registered before crud_router: its `/product-templates` would otherwise be
# swallowed by `/{item_id}` and answer 422.
router.include_router(templates_router)
router.include_router(crud_router)
router.include_router(actions_router)
router.include_router(images_router)


@router.get('', response_model=ItemListResponse)
async def get_items(
    location_id: UUID | None = Query(None, description='Filter by location'),
    include_inside: bool = Query(
        False,
        description=(
            'With location_id: also the records of every location below it, '
            'at any depth, so a search scoped to a place reaches its sub-places.'
        ),
    ),
    category_id: UUID | None = Query(None, description='Filter by category'),
    context_tag: str | None = Query(
        None, description='Filter by category context_tag (e.g. equipment)'
    ),
    exclude_module_contexts: bool = Query(
        False,
        description='Hide items whose category belongs to a vertical module',
    ),
    location_usage: str | None = Query(
        'internal',
        description='Filter by location usage (internal, customer, inventory)',
    ),
    include_empty: bool = Query(
        False,
        description=(
            'Also return records with nothing left (quantity <= 0), wherever '
            'they sit — consuming the last unit files one under the virtual '
            'Consumed location, outside the internal default.'
        ),
    ),
    search: str | None = Query(
        None, description='Search by name, brand, barcode or label code'
    ),
    expiring_days: int | None = Query(
        None, description='Products expiring within X days'
    ),
    only_expired: bool = Query(False, description='Show only expired items'),
    only_low_stock: bool = Query(
        False,
        description=(
            'Show only records of products running low: each product is '
            'measured against its own low-stock threshold'
        ),
    ),
    needs_attention: bool = Query(
        False,
        description=(
            'Records that need attention: expired, expiring within the '
            'expiry horizon, or of a product at its low-stock threshold — '
            'the records behind GET /items/attention-counts'
        ),
    ),
    source_document_id: UUID | None = Query(
        None,
        description=(
            'Only products whose history names this document: any receipt, '
            'issue, transfer or count that touched the product, not only the '
            'one that created it'
        ),
    ),
    template_ids: str = Query(
        '',
        description=(
            'Comma-separated product template UUIDs. Narrows the list to items '
            'built on those templates; a module supplies the set (e.g. the '
            'templates that have a formula). Empty means no filter.'
        ),
    ),
    per_product: bool = Query(
        False,
        description=(
            'One row per product instead of one per record: the record that '
            'goes first stands for the matching records of its product, and '
            '`packs` says what they hold together. `total`, the page and the '
            'sorting then count products. Records counted in units that do '
            'not convert into one another stay in separate rows.'
        ),
    ),
    limit: int = Query(100, ge=1, le=1000),
    offset: int = Query(0, ge=0),
    sort_by: str | None = Query(
        None, description='Field to sort by (created_at, name, quantity, expiry_date)'
    ),
    sort_order: str = Query('desc', pattern='^(asc|desc)$'),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    _: object = require_permission(SystemPermission.ITEMS_READ),
) -> Any:
    """List of all user's products with advanced filters and pagination."""

    # An empty value is "no filter", never "match nothing": a chip whose ids have not
    # loaded yet must not blank the list.
    parsed_template_ids = parse_template_ids(template_ids)

    claimed_tags: set[str] = set()
    if exclude_module_contexts:
        from app.core.module_scope import get_claimed_context_tags

        claimed_tags = get_claimed_context_tags()

    # An explicit location is more specific than the usage default. The virtual
    # counterparts hold real records, such as an item consumed to zero, and this list is
    # the way back to them.
    if location_id is not None and location_usage == 'internal':
        location_usage = None

    inside_ids: list[UUID] | None = None
    if (
        location_id is not None
        and include_inside
        and current_user.organization_id is not None
    ):
        inside_ids = [location_id] + await core_api.locations.descendant_ids_async(
            db, current_user.organization_id, location_id
        )

    # Expiry filters cut on the organization's day, not the server's.
    today = (
        await core_api.organizations.today_async(db, current_user.organization_id)
        if current_user.organization_id is not None
        else None
    )

    packs: dict[UUID, ProductPacks] = {}
    items, total = await db.run_sync(
        lambda s: get_items_service(
            db=s,
            user=current_user,
            storage_id=None if inside_ids else location_id,
            storage_ids=inside_ids,
            category_id=category_id,
            context_tag=context_tag,
            claimed_tags=claimed_tags or None,
            location_usage=location_usage,
            include_empty=include_empty,
            search=search,
            expiring_days=expiring_days,
            only_expired=only_expired,
            only_low_stock=only_low_stock,
            needs_attention=needs_attention,
            offset=offset,
            limit=limit,
            # Naming the organization, instead of listing its locations, lets the page
            # be walked in the organization's index order rather than read whole and
            # sorted.
            user_organization_id=current_user.organization_id,
            sort_by=sort_by,
            sort_order=sort_order,
            source_document_id=source_document_id,
            template_ids=parsed_template_ids or None,
            today=today,
            # A large organization's list is not counted to the last row on every page;
            # the footer's sums carry the exact count.
            count_cap=LIST_COUNT_CAP,
            product_packs=packs if per_product else None,
        )
    )

    return ItemListResponse.from_slice(
        items=[
            ItemListRow.model_validate(i).model_copy(update={'packs': packs.get(i.id)})
            for i in items
        ],
        offset=offset,
        limit=limit,
        total=total,
        count_cap=LIST_COUNT_CAP,
    )


@router.post('', response_model=ItemSchema, status_code=status.HTTP_201_CREATED)
@map_service_errors
async def create_item(
    item_in: ItemCreate,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    _: object = require_permission(SystemPermission.ITEMS_WRITE),
    once: Idempotency = Depends(idempotency),
) -> Any:
    """Add product manually.

    ``unit_confirmed_over_template`` travels on the body (see ``ItemCreate``): a unit
    that differs from the matched product template's is refused unless the request says
    it was chosen on purpose.

    The item limit is refused in the same envelope the scan endpoint gives it.

    ``Idempotency-Key`` names the save: sent again, it is answered with the record the
    first save made instead of a second one.
    """
    return await once.run(
        lambda: create_item_service(db=db, item_in=item_in, user=current_user)
    )


@router.patch(
    '/bulk', response_model=BulkUpdateResponse, status_code=status.HTTP_200_OK
)
async def bulk_update_items(
    bulk_data: ItemBulkUpdate,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    _: object = require_permission(SystemPermission.ITEMS_WRITE),
) -> Any:
    """Bulk update multiple items."""
    refuse_named_nulls(bulk_data.update_data, {'name', 'quantity', 'location_id'})
    try:
        count = await bulk_update_items_service(
            db=db, bulk_data=bulk_data, user=current_user
        )
        return {'updated': count}
    except InterceptorError as exc:
        # As on the single edit: 422 with the interceptor's sentence and its own code.
        raise AppException(
            status_code=422,
            code=exc.error_code or 'INTERCEPTOR_ERROR',
            message=exc.message,
        ) from exc
