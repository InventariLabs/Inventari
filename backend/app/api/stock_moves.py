"""GET /api/v1/stock-moves — the organization's movement ledger.

Served from Core, because Core itself writes movements
(``services/items/_stock_quant.py``): an organization without the warehouse module can
open its ledger too. One where nothing was ever recorded gets an empty page, not a 404.

Read-only by design: movements are recorded by the services that move stock, never
posted through the API.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import StockMoveRowDTO, SystemPermission, UserContextDTO
from app.core.cursor import decode_keyset_cursor, encode_keyset_cursor
from app.core.db_utils import LIST_COUNT_CAP, count_window
from app.core.deps import (
    get_async_db,
    get_current_user_context,
    require_org,
    require_permission,
)
from app.core.exceptions import catalogue_refusal
from app.core.public_api import core_api
from app.core.xlsx_export import xlsx_response_async
from app.schemas.pagination import KeysetPaginatedResponse
from app.services.analytics._common import org_timezone_async
from app.services.lot_trace_service import describe_references_async
from app.services.stock_moves_service import (
    DIRECTION_IN,
    DIRECTION_INTERNAL,
    DIRECTION_OUT,
    rows_to_export_frame,
)

router = APIRouter()

_DIRECTIONS = f'{DIRECTION_IN}|{DIRECTION_OUT}|{DIRECTION_INTERNAL}'

#: How many rows one sheet may carry. Beyond this the export is refused with the number:
#: a truncated ledger that looks complete is worse than none.
EXPORT_ROW_LIMIT = 50_000


@router.get('/stock-moves', response_model=KeysetPaginatedResponse[StockMoveRowDTO])
async def list_stock_moves(
    product_template_id: UUID | None = Query(
        None,
        description='Only movements of this product.',
    ),
    location_id: UUID | None = Query(
        None,
        description=(
            'Only movements with either end in this location or anywhere '
            'below it — a location is a tree.'
        ),
    ),
    lot_id: UUID | None = Query(None, description='Only movements of this batch.'),
    reference_type: str | None = Query(
        None,
        max_length=20,
        description="What the movement came from, e.g. 'document'.",
    ),
    reference_id: UUID | None = Query(
        None,
        description='The source itself, e.g. one delivery note.',
    ),
    user_id: UUID | None = Query(
        None, description='Only movements recorded by this person.'
    ),
    direction: str | None = Query(
        None,
        pattern=f'^({_DIRECTIONS})$',
        description=(
            "Read off the pair of locations: 'in' arrived from outside, "
            "'out' left, 'internal' moved between two of your own places. "
            'A quantity correction belongs to neither side.'
        ),
    ),
    since: datetime | None = Query(
        None,
        description='Only movements that happened at or after this instant.',
    ),
    until: datetime | None = Query(
        None,
        description='Only movements that happened at or before this instant.',
    ),
    exclude_module_contexts: bool = Query(
        False,
        description=(
            'Leave out the movements of products whose every record belongs to '
            'a vertical module, as the general product list does.'
        ),
    ),
    limit: int = Query(100, ge=1, le=500),
    cursor: str | None = Query(
        None,
        description=(
            "The previous page's next_cursor: the page that follows it. The cost "
            'of a page stays its size however deep the ledger goes, and the '
            'count is taken on the first page and carried, so it does not move.'
        ),
    ),
    offset: int = Query(
        0,
        ge=0,
        description=(
            'Deprecated: counts rows from the top on every call, so a deep page '
            'costs every row above it. Page with `cursor`.'
        ),
    ),
    _: object = require_permission(SystemPermission.ITEMS_READ),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    current_user: UserContextDTO = Depends(get_current_user_context),
) -> Any:
    """List this organization's stock movements, newest first."""
    org_id = require_org(current_user)
    position = decode_keyset_cursor(cursor) if cursor else None
    served_before = position.offset if position else offset
    # The first page counts only so far (``LIST_COUNT_CAP``): counting a month of a
    # large warehouse's movements would take most of the page's time.
    window = count_window(served_before, limit, LIST_COUNT_CAP)
    # One row more than asked: whether it exists answers "is there a next page" without
    # a count.
    rows, total = await core_api.stock_moves.list_rows_for_org_async(
        db,
        org_id,
        product_template_id=product_template_id,
        location_id=location_id,
        lot_id=lot_id,
        reference_type=reference_type,
        reference_id=reference_id,
        user_id=user_id,
        direction=direction,
        since=since,
        until=until,
        exclude_module_contexts=exclude_module_contexts,
        limit=limit + 1,
        offset=0 if position else offset,
        after=(position.sort_value, position.row_id) if position else None,
        known_total=position.total if position else None,
        count_up_to=window,
    )
    total_capped = position.total_capped if position else total > window
    total = min(total, window)
    page = rows[:limit]
    # The number a person knows each source by, asked once a page of the module that
    # wrote it. The export prints the reference itself.
    sources = await describe_references_async(
        db, org_id, {(row.reference_type, row.reference_id) for row in page}
    )
    for row in page:
        source = sources.get((row.reference_type, row.reference_id))
        row.reference_label = source.label if source else None
    next_cursor = None
    if len(rows) > limit:
        last = page[-1]
        moved_at = last.completed_at or last.created_at
        if moved_at is None:  # unreachable: created_at is NOT NULL
            raise RuntimeError(f'stock move {last.id} has no date to page by')
        next_cursor = encode_keyset_cursor(
            moved_at,
            last.id,
            total=total,
            offset=served_before + len(page),
            total_capped=total_capped,
        )
    return KeysetPaginatedResponse.from_keyset(
        items=page,
        offset=served_before,
        limit=limit,
        total=total,
        next_cursor=next_cursor,
        total_capped=total_capped,
    )


def client_timezone(name: str | None) -> ZoneInfo | None:
    """The clock the person who clicked Export is reading, if they said.

    The screens format timestamps in the browser's zone, and a sheet in the
    organization's zone would disagree with them. An unknown name is not worth an error:
    the caller falls back to the organization's own clock.
    """
    if not name:
        return None
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError):
        return None


@router.get('/stock-moves/export/xlsx', response_model=None)
async def export_stock_moves_xlsx(
    product_template_id: UUID | None = Query(None),
    location_id: UUID | None = Query(None),
    lot_id: UUID | None = Query(None),
    reference_type: str | None = Query(None),
    reference_id: UUID | None = Query(None),
    user_id: UUID | None = Query(None),
    direction: str | None = Query(None, pattern=f'^({_DIRECTIONS})$'),
    since: datetime | None = Query(None),
    until: datetime | None = Query(None),
    exclude_module_contexts: bool = Query(False),
    tz: str | None = Query(
        None,
        max_length=64,
        description=(
            "The reader's own IANA time zone, so the sheet agrees with the "
            'screen it was exported from. Falls back to the organization.'
        ),
    ),
    _: object = require_permission(SystemPermission.ITEMS_READ),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    current_user: UserContextDTO = Depends(get_current_user_context),
) -> Any:
    """The movements the list shows for the same filters, as one spreadsheet.

    The file carries every matching row or none at all: more than ``EXPORT_ROW_LIMIT``
    is refused with the count.
    """
    org_id = require_org(current_user)
    filters: dict[str, Any] = {
        'product_template_id': product_template_id,
        'location_id': location_id,
        'lot_id': lot_id,
        'reference_type': reference_type,
        'reference_id': reference_id,
        'user_id': user_id,
        'direction': direction,
        'since': since,
        'until': until,
        'exclude_module_contexts': exclude_module_contexts,
    }
    rows, total = await core_api.stock_moves.list_rows_for_org_async(
        db, org_id, limit=EXPORT_ROW_LIMIT, offset=0, **filters
    )
    if total > EXPORT_ROW_LIMIT:
        raise catalogue_refusal(
            'stock_moves_export_too_many', total=total, limit=EXPORT_ROW_LIMIT
        )
    clock = client_timezone(tz) or await org_timezone_async(db, org_id)
    return await xlsx_response_async(
        rows_to_export_frame(rows, clock),
        sheet_name='Movements',
        filename_stem='inventari_stock_moves',
    )
