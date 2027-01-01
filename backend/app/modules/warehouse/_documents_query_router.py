from datetime import date, datetime
from decimal import Decimal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts.dtos import UserContextDTO
from app.core.deps import get_async_db, get_current_user_context, require_org
from app.core.module_sdk import PaginatedResponse
from app.core.public_api import core_api

from . import document_types as dt
from ._order_side import order_side_async
from ._schemas_work_items import WorkItemState, WorkItemView
from .document_profile_service import get_profile, resolve_document_tax_rate
from .document_query_service import document_row, get_last_purchase_price_async
from .document_register_service import (
    DEFAULT_ROWS_LIMIT,
    get_register_csv,
    get_register_rows_async,
    get_register_summary_async,
)
from .document_todo_service import (
    awaiting_approval_documents_async,
    backorder_drafts_async,
    own_drafts_async,
    quarantine_holds_async,
    requested_drafts_async,
    todo_documents_async,
)
from .schemas import (
    DocumentListResponse,
    DocumentsTodoDecisions,
    DocumentsTodoResponse,
    DocumentsTodoSection,
    PriceHintResponse,
    QuarantineTodoSection,
    RegisterDocumentRow,
    RegisterResponse,
)
from .tax_rate_assignment_service import product_tax_rates_async
from .work_item_service import UNASSIGNED, assemble_work_items_async

# Read-only queries split from ``router.py`` for the line limit;
# ``require_module('warehouse')`` is inherited from the parent router.
query_router = APIRouter()

#: The most tasks one request lists.
_MAX_WORK_LIMIT = 1000
#: A filtered view reads every row of each source: filtering only the first rows would
#: silently drop a column, person or overdue card.
_EVERY_ROW = 2**31 - 1


@query_router.get('/todo', response_model=DocumentsTodoResponse)
async def get_documents_todo(
    date_to: date = Query(
        ...,
        description=(
            'The last day a document may be planned for and still be in the '
            "queue — the reader's own today, so the queue follows their "
            'calendar rather than the server timezone.'
        ),
    ),
    limit: int = Query(50, ge=1, le=200),
    inbound_offset: int = Query(
        0,
        ge=0,
        description='Rows of the inbound list already read, so its own next page starts here.',
    ),
    outbound_offset: int = Query(
        0,
        ge=0,
        description='Rows of the outbound list already read, so its own next page starts here.',
    ),
    work_limit: int | None = Query(
        None,
        ge=1,
        le=_MAX_WORK_LIMIT,
        description=(
            'Tasks to list when that is more than `limit`; the sections of '
            'the queue keep `limit`.'
        ),
    ),
    view: WorkItemView = Query(
        'all',
        description=(
            "Narrow the tasks to the reader's own (`mine`) or the overdue "
            'ones before they are cut to the page.'
        ),
    ),
    state: WorkItemState | None = Query(
        None,
        description='Narrow the tasks to one board column before they are cut to the page.',
    ),
    assignee: str | None = Query(
        None,
        pattern=f'^({UNASSIGNED}|[0-9a-fA-F-]{{36}})$',
        description=(
            "Narrow the tasks to one person's (a user id) or to those nobody "
            f'has (`{UNASSIGNED}`): neither given to anyone nor being worked on. '
            'Applied before they are cut to the page.'
        ),
    ),
    location_id: UUID | None = Query(
        None,
        description=(
            'Keep the documents and put-away tasks of one warehouse (and the '
            'shelves under it). Tasks that name no place, such as orders, '
            'counts and custom tasks, are listed either way.'
        ),
    ),
    include_done: bool = Query(
        False,
        description='Also list what was done in the last day, after the open tasks.',
    ),
    done_since: datetime | None = Query(
        None,
        description=(
            'Also list what was done since this instant, after the open tasks '
            '(so a reader can ask for their own calendar day); never further '
            'back than the last day.'
        ),
    ),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> DocumentsTodoResponse:
    """The floor's queue: inbound and outbound work, and what needs a decision.

    Each side lists documents with the work stage and next action (derived from their
    sessions, picked quantities and packages; the document status is unchanged), its own
    server total and offset.

    ``decisions`` holds backorder drafts, documents this person can approve and goods in
    quarantine. Reading the queue confirms nothing.

    ``work_items`` is the same work as one list of tasks, plus ordered deliveries not
    yet received, planned production, due counts, hand-added tasks and the reader's own
    unfinished drafts. Each carries its assignee and the action that moves it on.
    """
    page = work_limit or limit
    location_ids = (
        [
            location_id,
            *await core_api.locations.descendant_ids_async(db, org_id, location_id),
        ]
        if location_id is not None
        else None
    )
    # A document done in the window stays with the place its shelf stood in
    # when it was done; the open work reads the tree as it stands.
    location_epochs = (
        await core_api.locations.subtree_epochs_async(db, org_id, location_id)
        if location_id is not None
        else None
    )
    # A filter has to look through the sources, not only their first page.
    narrowed = view != 'all' or state is not None or assignee is not None
    reach = _EVERY_ROW if narrowed else page
    approvals_enabled = await core_api.organizations.is_module_enabled_async(
        db, org_id, 'approvals'
    )
    (
        inbound,
        inbound_total,
        outbound,
        outbound_total,
        stage_updates,
    ) = await todo_documents_async(
        db,
        org_id,
        date_to=date_to,
        limit=max(limit, reach),
        inbound_offset=inbound_offset,
        outbound_offset=outbound_offset,
        approvals_enabled=approvals_enabled,
        location_ids=location_ids,
    )
    backorders, backorders_total = await backorder_drafts_async(
        db, org_id, limit=max(limit, reach), location_ids=location_ids
    )
    drafts, drafts_total = await own_drafts_async(
        db, org_id, current_user.id, limit=max(limit, reach), location_ids=location_ids
    )
    approvals, approvals_total = await awaiting_approval_documents_async(
        db,
        org_id,
        current_user,
        limit=max(limit, reach),
        location_ids=location_ids,
    )
    requests, requests_total = await requested_drafts_async(
        db, org_id, limit=max(limit, reach), location_ids=location_ids
    )
    quarantine, quarantine_total = await quarantine_holds_async(db, org_id, limit=limit)
    work_items = await assemble_work_items_async(
        db,
        org_id,
        current_user,
        date_to=date_to,
        limit=page,
        reach=reach,
        include_done=include_done,
        done_since=done_since,
        view=view,
        state=state,
        assignee=assignee,
        inbound=inbound,
        outbound=outbound,
        stage_updates=stage_updates,
        backorders=backorders,
        approvals=approvals,
        drafts=drafts,
        requests=requests,
        documents_total=(
            inbound_total
            + outbound_total
            + backorders_total
            + drafts_total
            + approvals_total
            + requests_total
        ),
        location_ids=location_ids,
        location_epochs=location_epochs,
    )
    return DocumentsTodoResponse(
        inbound=DocumentsTodoSection(
            items=[
                document_row(doc).model_copy(update=stage_updates.get(doc.id, {}))
                for doc in inbound[:limit]
            ],
            total=inbound_total,
        ),
        outbound=DocumentsTodoSection(
            items=[
                document_row(doc).model_copy(update=stage_updates.get(doc.id, {}))
                for doc in outbound[:limit]
            ],
            total=outbound_total,
        ),
        decisions=DocumentsTodoDecisions(
            backorders=DocumentsTodoSection(
                items=[document_row(doc) for doc in backorders[:limit]],
                total=backorders_total,
            ),
            approvals=DocumentsTodoSection(
                items=[document_row(doc) for doc in approvals[:limit]],
                total=approvals_total,
            ),
            quarantine=QuarantineTodoSection(
                items=quarantine,
                total=quarantine_total,
            ),
        ),
        work_items=work_items,
    )


@query_router.get('/awaiting-my-approval', response_model=DocumentListResponse)
async def list_documents_awaiting_my_approval(
    limit: int = Query(50, ge=1, le=500),
    offset: int = Query(0, ge=0),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> DocumentListResponse:
    """List documents the current user can act on (PENDING/IN_PROGRESS).

    For the "To approve" submenu and To do's *Needs a decision*: the approvals module
    must be on, the reader must hold ``approvals:approve`` and be named by the open
    stage. A disabled module reads as empty; a failed lookup is a 500.
    """
    documents, total = await awaiting_approval_documents_async(
        db, org_id, current_user, limit=limit, offset=offset
    )
    items = [document_row(d) for d in documents]
    return DocumentListResponse.from_slice(
        items=items,
        offset=offset,
        limit=limit,
        total=total,
    )


@query_router.get('/price-hint', response_model=PriceHintResponse)
async def get_price_hint(
    template_id: UUID = Query(..., description='Product template id'),
    partner_id: UUID | None = Query(
        None, description='Partner id for supplier pricelist lookup'
    ),
    quantity: Decimal | None = Query(
        None,
        gt=0,
        description='Line quantity; a volume price it does not reach is not offered',
    ),
    document_type: str | None = Query(
        None,
        description=(
            'Type of the document the line is on; a delivery to a partner '
            '(OUT) is offered the rate of tax and no price'
        ),
    ),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> PriceHintResponse:
    """Suggested unit price for a product on a document.

    The partner's pricelist offer (when the purchase orders module is enabled), else the
    most recent priced purchase, else nothing. These are costs: a delivery (customer
    price) gets only the tax rate; an internal issue is valued at cost and keeps the
    chain.
    """
    profile = await get_profile(db, org_id)
    # The rate the document itself will apply: the product's or category's, else the
    # profile's, else the country's.
    tax_rate = (await product_tax_rates_async(db, org_id, [template_id])).get(
        template_id
    )
    if tax_rate is None and profile:
        tax_rate = await resolve_document_tax_rate(db, org_id, profile)
    if document_type is not None and dt.is_external_out(dt.normalize(document_type)):
        return PriceHintResponse(tax_rate=tax_rate)

    orders = await order_side_async(db, org_id) if partner_id is not None else None
    if partner_id is not None and orders is not None:
        # A disabled orders module is ``None``; an error from the lookup is a defect,
        # not a reason to fall back to another price. The offer must fit this line:
        # valid today, its quantity tier reached (no quantity yet is one unit), house
        # currency first.
        best = await orders.get_best_offer_for_partner_async(
            db,
            org_id,
            partner_id,
            template_id,
            quantity=quantity if quantity is not None else Decimal('1'),
        )
        if best is not None:
            return PriceHintResponse(
                unit_price=best.unit_price,
                tax_rate=tax_rate,
                currency=best.currency,
                source='pricelist',
            )

    last = await get_last_purchase_price_async(db, org_id, template_id)
    if last is not None:
        return PriceHintResponse(
            unit_price=last.unit_price,
            tax_rate=tax_rate,
            currency=last.currency,
            source='last_purchase',
        )

    return PriceHintResponse(tax_rate=tax_rate)


_NUMBER_SEARCH = (
    'Only documents whose number holds this text; the date window then does not apply.'
)
_REGISTER_STATUS = (
    'List and total documents of this status only. Without it every numbered '
    'document is listed and the totals count completed ones.'
)


@query_router.get('/register/summary', response_model=RegisterResponse)
async def get_document_register_summary(
    date_from: date = Query(..., description='Start date (inclusive)'),
    date_to: date = Query(..., description='End date (inclusive)'),
    type: str | None = Query(default=None, description='Filter by document type'),
    status: str | None = Query(default=None, description=_REGISTER_STATUS),
    partner_id: UUID | None = Query(default=None),
    location_id: UUID | None = Query(default=None),
    group_by: str = Query(
        default='type', description='type | partner | location | month'
    ),
    number: str | None = Query(default=None, description=_NUMBER_SEARCH),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> RegisterResponse:
    """Groups and totals for the whole window, no document rows."""
    return await get_register_summary_async(
        db=db,
        org_id=org_id,
        date_from=date_from,
        date_to=date_to,
        doc_type=type,
        status_filter=status,
        partner_id=partner_id,
        location_id=location_id,
        group_by=group_by,
        number=number,
    )


@query_router.get(
    '/register/rows', response_model=PaginatedResponse[RegisterDocumentRow]
)
async def get_document_register_rows(
    date_from: date = Query(..., description='Start date (inclusive)'),
    date_to: date = Query(..., description='End date (inclusive)'),
    type: str | None = Query(default=None, description='Filter by document type'),
    status: str | None = Query(default=None, description=_REGISTER_STATUS),
    partner_id: UUID | None = Query(default=None),
    location_id: UUID | None = Query(default=None),
    group_by: str = Query(
        default='type', description='type | partner | location | month'
    ),
    group_key: str = Query(
        default='',
        description="The group to page through; '' is the no-partner/no-location bucket",
    ),
    offset: int = Query(0, ge=0),
    limit: int = Query(DEFAULT_ROWS_LIMIT, ge=1, le=200),
    number: str | None = Query(default=None, description=_NUMBER_SEARCH),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> PaginatedResponse[RegisterDocumentRow]:
    """One group's documents, one page; `total` counts the group."""
    return await get_register_rows_async(
        db=db,
        org_id=org_id,
        date_from=date_from,
        date_to=date_to,
        doc_type=type,
        status_filter=status,
        partner_id=partner_id,
        location_id=location_id,
        group_by=group_by,
        group_key=group_key,
        offset=offset,
        limit=limit,
        number=number,
    )


@query_router.get('/register')
async def export_document_register_csv(
    date_from: date = Query(..., description='Start date (inclusive)'),
    date_to: date = Query(..., description='End date (inclusive)'),
    type: str | None = Query(default=None, description='Filter by document type'),
    status: str | None = Query(default=None, description=_REGISTER_STATUS),
    partner_id: UUID | None = Query(default=None),
    location_id: UUID | None = Query(default=None),
    number: str | None = Query(default=None, description=_NUMBER_SEARCH),
    current_user: UserContextDTO = Depends(get_current_user_context),
    db: AsyncSession = Depends(get_async_db, scope='function'),
    org_id: UUID = Depends(require_org),
) -> Response:
    """The register of the asked range and filters as a file, unpaged."""
    csv_content = await get_register_csv(
        db=db,
        org_id=org_id,
        date_from=date_from,
        date_to=date_to,
        doc_type=type,
        status_filter=status,
        partner_id=partner_id,
        location_id=location_id,
        number=number,
    )
    # A search by number reads every date, so its file is not named for a range.
    name = 'search' if (number or '').strip() else f'{date_from}_{date_to}'
    return Response(
        content=csv_content,
        media_type='text/csv',
        headers={'Content-Disposition': f'attachment; filename="register_{name}.csv"'},
    )
