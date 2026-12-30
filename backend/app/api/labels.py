import io
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, status
from fastapi.responses import Response, StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core.barcode import is_carton_gtin, normalize_product_code
from app.core.contracts import (
    LabelPoolCreateDTO,
    LabelScanDTO,
    SystemPermission,
    UserContextDTO,
)
from app.core.deps import (
    Idempotency,
    get_async_db,
    get_current_user_context,
    idempotency,
    module_scopes_held,
    require_any_permission,
    require_org,
    require_permission,
)
from app.core.events import SystemEvent
from app.core.exceptions import (
    AppException,
    ForbiddenException,
    NotFoundException,
    catalogue_refusal,
    map_service_errors,
)
from app.core.limiter import limiter
from app.core.public_api import core_api
from app.core.scan_registry import extract_scan_code, scan_registry
from app.i18n.service import get_current_lang, get_error_message
from app.schemas._common import LabelUnassignResponse
from app.schemas.item import Item as ItemSchema
from app.schemas.label_pool import (
    LabelAssignRequest,
    LabelFromCodesRequest,
    LabelPoolListResponse,
    LabelPoolResponse,
    LabelScanResponse,
)
from app.services.items import assign_label_or_barcode

router = APIRouter()

# A label is a sticker on a physical thing, so the pool rides on ITEMS_WRITE: the role
# that adds and edits products is the one that prints, frees and reassigns their labels.
# A read-only account generating labels would put codes on paper that duplicate ones
# already on shelves.
_ITEMS_WRITE = require_permission(SystemPermission.ITEMS_WRITE)

#: The equipment register prints its assets' labels by downloading this sheet, so its
#: read admits it. The same names bound the answer: a holder of the module's read draws
#: the labels assigned to the module's records and never the free pool, because the
#: sheet carries the assigned product's caption and marking a label printed spends it.
#: Generating, assigning and deleting labels stay behind _ITEMS_WRITE.
_MODULE_READS = ('equipment:read',)
_READS_LABELS = require_any_permission(SystemPermission.ITEMS_READ, *_MODULE_READS)


@router.post(
    '/pool/generate',
    # list-envelope-exception: a bulk result, the labels this request just created
    response_model=list[LabelPoolResponse],
    status_code=status.HTTP_201_CREATED,
)
async def generate_label_pool(
    request: LabelPoolCreateDTO,
    _: object = _ITEMS_WRITE,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> Any:
    """Generates a pool of N unique labels for the user's organization."""
    require_org(current_user)

    labels = await core_api.labels.generate_pool_async(db, request, current_user)
    await core_api.events.emit_transactional_async(
        db,
        SystemEvent.LABEL_BATCH_GENERATED,
        {
            'organization_id': str(current_user.organization_id),
            'count': len(labels),
            'label_type': request.label_type,
            'prefix': request.prefix,
            'label_ids': [str(lbl.id) for lbl in labels],
            'created_by': str(current_user.id),
        },
    )
    return labels


@router.post(
    '/pool/from-codes',
    # list-envelope-exception: a bulk result, the labels this request just created
    response_model=list[LabelPoolResponse],
    status_code=status.HTTP_201_CREATED,
)
async def create_labels_from_codes(
    request: LabelFromCodesRequest,
    _: object = _ITEMS_WRITE,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> Any:
    """Create labels from explicit short_codes (e.g. equipment serials).

    Per-org uniqueness: a short_code already used in the org, or duplicated
    within the request, is rejected with 409.
    """
    require_org(current_user)
    from app.core.contracts import LabelCodeItemDTO

    code_dtos = [LabelCodeItemDTO(**c.model_dump()) for c in request.codes]
    labels = await core_api.labels.create_from_codes_async(
        db,
        code_dtos,
        current_user,
        label_type=request.label_type,
        context_tag=request.context_tag,
    )
    await core_api.events.emit_transactional_async(
        db,
        SystemEvent.LABEL_BATCH_GENERATED,
        {
            'organization_id': str(current_user.organization_id),
            'count': len(labels),
            'label_type': request.label_type,
            'label_ids': [str(lbl.id) for lbl in labels],
            'created_by': str(current_user.id),
        },
    )
    return labels


@router.get('/pool', response_model=LabelPoolListResponse)
async def get_label_pool(
    unassigned_only: bool = Query(False, description='Only unassigned labels'),
    label_type: str | None = Query(None, description='Filter by label type'),
    status: str | None = Query(
        None, description='Pool status: FREE, PRINTED, ASSIGNED, ARCHIVED'
    ),
    limit: int | None = Query(None, ge=1, le=200),
    offset: int = Query(0, ge=0),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    _: object = require_permission(SystemPermission.ITEMS_READ),
) -> Any:
    """List of labels for the user's organization - Optimized."""
    items, total = await core_api.labels.list_for_org_with_relations_async(
        db,
        current_user.organization_id,  # type: ignore[arg-type]
        unassigned_only=unassigned_only,
        label_type=label_type,
        status=status,
        offset=offset,
        limit=limit,
    )
    # With no limit asked for, the envelope still needs a number: with the total,
    # `from_slice` answers that there is no next page.
    effective_limit = limit if limit is not None else total
    # The service hands back `LabelPoolDTO`; the envelope declares `LabelPoolResponse`.
    return LabelPoolListResponse.from_slice(
        items=[LabelPoolResponse.model_validate(label) for label in items],
        offset=offset,
        limit=effective_limit,
        total=total,
    )


@router.get('/pool/stats', response_model=dict)
async def get_label_stats(
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    _: object = require_permission(SystemPermission.ITEMS_READ),
) -> Any:
    """Returns statistics for the label pool."""
    return await core_api.labels.get_pool_stats_async(db, current_user.organization_id)  # type: ignore[arg-type]


@router.delete('/pool/{label_id}', status_code=status.HTTP_204_NO_CONTENT)
async def delete_label(
    label_id: UUID,
    _: object = _ITEMS_WRITE,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> Response:
    """Deletes a specific label."""
    org_id = require_org(current_user)
    label = await core_api.labels.get_by_id_async(db, label_id, org_id)
    if not label:
        raise NotFoundException('label')

    item = None
    if label.is_assigned and label.item_id:
        item = await core_api.items.get_async(
            db,
            org_id,
            label.item_id,
        )
        if item and not item.is_deleted:
            raise catalogue_refusal('label_in_use_by_product')

    deleted = await core_api.labels.delete_async(
        db, label_id, org_id, user_id=current_user.id
    )
    if not deleted:
        raise NotFoundException('label')
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# 120 a minute per user is faster than a wedge scanner is worked, and still stops a
# camera that keeps re-reading one symbol. The scope is named because slowapi otherwise
# keys a bucket by URL, and every code is a URL of its own: the limit would never be
# reached on distinct codes.
@router.get('/scan/{short_code:path}', response_model=LabelScanResponse)
@limiter.shared_limit('120/minute', scope='label-scan')
async def scan_label(
    request: Request,
    short_code: str,
    code: str | None = None,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    _: object = require_permission(SystemPermission.ITEMS_READ),
) -> Any:
    """Endpoint called after scanning a QR code (Place or Product) or Barcode."""

    input_code = short_code
    if code:
        if '?' not in input_code:
            input_code = f'{short_code}?code={code}'

    result = await scan_registry.scan(input_code, current_user, db)

    if result:
        # A provider may answer with the contract DTO, because a module cannot reach
        # this API's published subclass. The payload has the same shape.
        if isinstance(result, LabelScanDTO):
            return LabelScanResponse.model_validate(result.model_dump())
        return result

    # Nothing resolved the code. The product provider tries every code as a barcode or
    # SKU, so even a label-shaped miss is "nothing matched", and the screens offer the
    # search. `product_code` answers what a product would save this as, or null when no
    # product can carry it (a long web address, a character the scanner refuses), so the
    # add offer is never made for a save that would then be refused. A carton's GTIN is
    # no product's barcode either; `carton` lets the screen lead to the product instead.
    scanned = extract_scan_code(input_code)
    carton = is_carton_gtin(scanned)
    raise AppException(
        status_code=404,
        code='SCAN_UNRECOGNIZED',
        message=get_error_message(
            'scan_carton_code' if carton else 'scan_unrecognized', get_current_lang()
        ),
        extra={
            'product_code': None if carton else normalize_product_code(scanned),
            'carton': carton,
        },
    )


@router.post(
    '/pool/{short_code}/unassign',
    response_model=LabelUnassignResponse,
    status_code=status.HTTP_200_OK,
)
async def unassign_label(
    short_code: str,
    _: object = _ITEMS_WRITE,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> Any:
    """Manually frees a label from an archived/deleted item."""
    org_id = require_org(current_user)
    label = await core_api.labels.unassign_async(
        db, short_code, org_id, user_id=current_user.id
    )
    if label is None:
        raise NotFoundException('label')

    return LabelUnassignResponse(message='Label is now free for reuse')


@router.post('/pool/{short_code}/assign-item', response_model=LabelPoolResponse)
async def assign_label_to_existing_item(
    short_code: str,
    item_id: UUID,
    _: object = _ITEMS_WRITE,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
) -> Any:
    """Assigns a free label to an already-existing item (ITAM flow)."""

    org_id = require_org(current_user)
    label = await core_api.labels.get_by_short_code_async(db, short_code, org_id)
    if not label:
        raise NotFoundException('label')
    if label.is_assigned:
        raise catalogue_refusal('label_already_assigned')

    item = await core_api.items.get_async(
        db,
        org_id,
        item_id,
    )
    if not item:
        raise NotFoundException('item')

    assigned = await core_api.labels.assign_to_existing_item_async(
        db, short_code, item_id, org_id, user_id=current_user.id
    )
    if assigned is None:
        raise NotFoundException('label')
    return assigned


@router.post('/scan/{short_code:path}/assign', response_model=ItemSchema)
@map_service_errors
async def assign_label_to_item(
    short_code: str,
    data: LabelAssignRequest,
    _: object = _ITEMS_WRITE,
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    once: Idempotency = Depends(idempotency),
) -> Any:
    """Assigns a label to a newly created product OR creates a product with a barcode.

    Its refusals, the item limit included, have the shapes of ``POST /items``.

    ``Idempotency-Key`` names the save: sent again, it is answered with the record the
    first save made or added to instead of writing a second time.
    """
    return await once.run(
        lambda: assign_label_or_barcode(db, short_code, data, current_user)
    )


@router.get('/pool/export/png', response_model=None)
async def export_labels_png(
    count: int = Query(50, ge=1, le=200),
    label_ids: list[str] | None = Query(None),
    short_codes: list[str] | None = Query(
        None, description='Resolve labels by short_code (e.g. item.label_code)'
    ),
    width: float = Query(50.0, ge=10.0, le=300.0, description='Width in mm'),
    height: float = Query(24.0, ge=5.0, le=300.0, description='Height in mm'),
    base_url: str | None = Query(
        None, max_length=500, description='Base URL for QR codes'
    ),
    description: str | None = Query(
        None, description='Custom description for single label print'
    ),
    columns: int | None = Query(
        None, ge=1, le=100, description='Number of columns (default: all in one row)'
    ),
    qr_only: bool = Query(
        False,
        description=(
            'Leave the caption off the label — including the one filled in '
            'from the assigned product when none is sent. Independent of '
            'show_code, so the two together print the short code alone.'
        ),
    ),
    show_code: bool = Query(
        False,
        description=(
            'Print the short code under the QR, small. Off by default: a '
            'shelf is read by caption, and the code is for the moment a scan '
            'fails and somebody types it in.'
        ),
    ),
    mark_printed: bool = Query(
        True,
        description=(
            'Whether to mark the exported labels as printed. The preview asks '
            'for the same image and must not spend the pool to show it.'
        ),
    ),
    dpi: float = Query(
        300.0,
        ge=72.0,
        le=1200.0,
        description=(
            "Resolution to draw at; a print agent names its printer's, so a "
            'QR lands on whole dots.'
        ),
    ),
    max_height_px: int | None = Query(
        None,
        ge=8,
        le=10000,
        description=(
            'The most dots the printer prints across: a taller label is '
            'scaled down as a whole to fit.'
        ),
    ),
    edge_to_edge: bool = Query(
        False,
        description=(
            'The printer leaves a white edge of its own above and below the '
            'label, as a tape wider than its head does: a bare QR is drawn as '
            'tall as the label.'
        ),
    ),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    _: object = _READS_LABELS,
) -> Any:
    """Exports labels as one PNG: each label at its size, in mm, at 300 dpi."""
    org_id = require_org(current_user)

    module_scopes: frozenset[str] | None = None
    if not current_user.has_permission(SystemPermission.ITEMS_READ):
        module_scopes = frozenset(module_scopes_held(current_user, _MODULE_READS))
        if not (label_ids or short_codes):
            # The free pool belongs to the organization, not to a module, and printing
            # one of its labels spends it. The register prints the labels of the records
            # its screens show, by id or code.
            raise ForbiddenException(
                get_error_message('insufficient_permissions', get_current_lang())
            )

    if label_ids:
        labels_dto = await core_api.labels.list_in_ids_async(
            db, [UUID(i) for i in label_ids], org_id, module_scopes=module_scopes
        )
        labels_map = {str(lbl.id): lbl for lbl in labels_dto}
        labels = []
        for lid in label_ids:
            if lid in labels_map:
                labels.append(labels_map[lid])
    elif short_codes:
        labels_dto = await core_api.labels.list_by_short_codes_async(
            db, short_codes, org_id, module_scopes=module_scopes
        )
        codes_map = {lbl.short_code: lbl for lbl in labels_dto}
        labels = [codes_map[sc] for sc in short_codes if sc in codes_map]
    else:
        labels_dto = await core_api.labels.list_unprinted_unassigned_async(
            db,
            org_id,
            limit=count,
        )
        labels = list(labels_dto)

    if not labels:
        if module_scopes:
            # None of the labels asked for is the module's own: the same 404 whether
            # such a label exists or not.
            raise NotFoundException('label')
        # Its own code, not VALIDATION_ERROR: the print agent polls this endpoint, an
        # empty pool is its normal state, and it must tell that from a refusal without
        # reading a translated message.
        raise AppException(
            status_code=400,
            code='NO_LABELS_AVAILABLE',
            message=get_error_message('no_labels_available', get_current_lang()),
        )

    if description:
        for label in labels:
            label.description = description
    else:
        # No caption typed for this print run: the assigned product supplies one.
        from app.services.label_service import label_caption

        for label in labels:
            label.description = label_caption(label)

    target_base_url = base_url if base_url else settings.FRONTEND_URL

    from app.core.label_rendering import render_label_batch_png, render_label_png

    if len(labels) == 1:
        png_data = render_label_png(
            labels[0],
            width_mm=width,
            height_mm=height,
            base_url=target_base_url,
            qr_only=qr_only,
            show_code=show_code,
            dpi=dpi,
            max_height_px=max_height_px,
            edge_to_edge=edge_to_edge,
        )
    else:
        final_cols = columns if columns is not None else 100
        png_data = render_label_batch_png(
            labels,
            width_mm=width,
            height_mm=height,
            base_url=target_base_url,
            columns=final_cols,
            qr_only=qr_only,
            show_code=show_code,
            dpi=dpi,
            max_height_px=max_height_px,
            edge_to_edge=edge_to_edge,
        )
    if not mark_printed:
        # A preview must not consume the labels or announce an export nobody has taken
        # yet.
        return StreamingResponse(io.BytesIO(png_data), media_type='image/png')

    if current_user.has_permission(
        SystemPermission.ITEMS_READ
    ) and not current_user.has_permission(SystemPermission.ITEMS_WRITE):
        # For a products reader this is a read: it takes the file and leaves the pool as
        # it was, because marking a label printed changes its state. A module's register
        # reader prints its own register's labels on purpose, and that printing spends
        # them.
        return StreamingResponse(
            io.BytesIO(png_data),
            media_type='image/png',
            headers={
                'Content-Disposition': (
                    f'attachment; filename=labels_{len(labels)}pcs.png'
                )
            },
        )

    await core_api.labels.mark_as_printed_by_ids_async(
        db, [lbl.id for lbl in labels], org_id
    )
    await core_api.events.emit_transactional_async(
        db,
        SystemEvent.LABEL_BATCH_EXPORTED,
        {
            'organization_id': str(current_user.organization_id),
            'count': len(labels),
            'label_ids': [str(lbl.id) for lbl in labels],
            'width_mm': width,
            'height_mm': height,
        },
    )

    return StreamingResponse(
        io.BytesIO(png_data),
        media_type='image/png',
        headers={
            'Content-Disposition': f'attachment; filename=labels_{len(labels)}pcs.png'
        },
    )
