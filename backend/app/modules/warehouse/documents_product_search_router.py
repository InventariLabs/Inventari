from collections.abc import Sequence
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import SystemPermission
from app.core.contracts.dtos import UserContextDTO
from app.core.deps import (
    get_async_db,
    get_current_user_context,
    require_org,
    require_permission,
)
from app.core.exceptions import (
    ServiceRejectionError,
)
from app.core.module_sdk import ScannedCode, parse_gs1
from app.core.public_api import core_api

from ._document_workflow_helpers import resolve_line_tax_rates_async
from ._types import ProductHit
from .document_profile_service import get_or_create_profile
from .product_search_service import search_products_async, search_stock_items_async
from .product_stub_service import quick_create_stub_async
from .schemas import ProductSearchResult, QuickCreateStub, ScannedGoods

router = APIRouter()


@router.get(
    '/product-search',
    # list-envelope-exception: search hits for a picker, capped by limit
    response_model=list[ProductSearchResult],
)
async def product_search(
    q: str = Query(''),
    limit: int = Query(10, ge=1, le=50),
    location_id: UUID | None = Query(
        None,
        description=(
            'Narrow a stock search to this location. A shelf is exact: only '
            'its own records. A zone also offers the shelves below it. '
            'On its own it also selects the stock search, for callers written '
            'before the explicit flag.'
        ),
    ),
    stock: bool = Query(
        False,
        description=(
            'Answer with the stock on hand rather than the product catalogue. '
            'Results then carry item_id, which the lines of a document taking '
            'goods off a shelf require. Combine with location_id to narrow it.'
        ),
    ),
    merge: bool = Query(
        False,
        description=(
            'Fold records nothing on a row can tell apart into one hit '
            'carrying the shelf total. Only for documents whose executor '
            'pulls across records — a transfer moves a single record and '
            'needs the rows one by one.'
        ),
    ),
    partner_id: UUID | None = Query(
        None,
        description=(
            'The partner the document serves. A stock search then leaves out '
            'the places that stand at any other partner, whose goods are '
            'offered to that partner only.'
        ),
    ),
    reserved: bool = Query(
        False,
        description=(
            'A stock search only: answer with the matching records whose stock '
            'is all reserved, instead of those that can be taken. A picker '
            'asks this after an empty answer, to say why it is empty.'
        ),
    ),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> list[ProductSearchResult]:
    if not q or not q.strip():
        raise ServiceRejectionError('search_query_empty')
    org_id = require_org(current_user)
    found: Sequence[ProductHit]
    if stock or location_id is not None:
        found = await search_stock_items_async(
            db,
            org_id,
            q,
            location_id,
            limit=limit,
            merge=merge,
            partner_id=partner_id,
            reserved=reserved,
        )
    else:
        found = await search_products_async(db, org_id, q, limit=limit)
    profile = await get_or_create_profile(db, org_id)
    template_ids = [
        UUID(row['product_template_id'])
        for row in found
        if row.get('product_template_id')
    ]
    rates = await resolve_line_tax_rates_async(db, org_id, profile, template_ids)
    return [
        ProductSearchResult.model_validate(
            {
                **row,
                'tax_rate': (
                    rates.get(UUID(row['product_template_id']))
                    if row.get('product_template_id')
                    else None
                ),
            }
        )
        for row in found
    ]


@router.get('/product-search/gs1', response_model=ScannedGoods | None)
async def read_gs1_code(
    code: Annotated[ScannedCode, Query(max_length=500)],
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> ScannedGoods | None:
    """What a supplier's GS1 code says: the GTIN to look the product up by
    and the lot and date for its row. ``null`` for any other code. The code's
    lot is flagged when the product already holds it on record."""
    org_id = require_org(current_user)
    gs1 = parse_gs1(code)
    if gs1 is None:
        return None
    lot_known = False
    if gs1.lot:
        # The same ranked match the receiving card looks the product up by:
        # exact barcode first, then the other ways a code can name it.
        templates = await core_api.product_templates.search_ranked_async(
            db, org_id, gs1.product_code, limit=1
        )
        if templates:
            lot_known = (
                await core_api.stock.get_lot_by_name_async(
                    db, org_id, templates[0].id, gs1.lot
                )
                is not None
            )
    return ScannedGoods(
        product_code=gs1.product_code,
        batch_number=gs1.lot,
        expiry_date=gs1.lot_date,
        carton=gs1.is_carton,
        lot_unclear=gs1.lot_unclear,
        lot_known=lot_known,
    )


@router.post(
    '/product-search/quick-create',
    response_model=ProductSearchResult,
    status_code=status.HTTP_201_CREATED,
)
async def product_quick_create(
    data: QuickCreateStub,
    # Founding a product template is items work: the door requires items-write,
    # since the record it founds is real.
    _: object = require_permission(SystemPermission.ITEMS_WRITE),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> ProductSearchResult:
    org_id = require_org(current_user)
    tpl = await quick_create_stub_async(
        db, org_id, data.name, data.barcode, current_user.id
    )
    is_stub = tpl.meta_data.get('is_stub', False) if tpl.meta_data else False
    uom_symbol = None
    if tpl.uom_id:
        uom_dto = await core_api.uoms.get_async(db, tpl.uom_id, org_id)
        if uom_dto:
            uom_symbol = uom_dto.symbol
    return ProductSearchResult(
        product_template_id=str(tpl.id),
        name=tpl.name,
        sku=tpl.sku,
        barcode=tpl.barcode,
        brand=tpl.brand,
        uom_id=str(tpl.uom_id) if tpl.uom_id else None,
        uom_symbol=uom_symbol,
        image_url=tpl.image_url,
        is_stub=is_stub,
    )
