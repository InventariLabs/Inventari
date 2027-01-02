"""The records the warehouse, label, count and waste screens of a QA organization need.

Called by ``_qa_screen_seed.seed_screens`` and bound by its rules: a step writes only
what is missing, through the services the screens use, with dates counted from today.
Stock stands on products and places of its own, so no other step's record changes.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import TYPE_CHECKING
from uuid import UUID

from sqlalchemy import select

from app.core.contracts import LotStatus
from app.core.public_api import core_api
from app.core.template_models import DocumentTemplate
from app.models.item import Item
from app.models.label_pool import LabelPool
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.approvals.approvals_api import approvals_api
from app.modules.purchase_orders.replenishment_service import RESERVE_SETTING
from app.modules.stock_takes._stock_take_crud import count_item_and_commit
from app.modules.stock_takes.models import StockTake, StockTakeItem
from app.modules.stock_takes.schemas import StockTakeItemCountUpdate
from app.modules.stock_takes.stock_take_service import create_stock_take_from_storage
from app.modules.warehouse import cost_variance_service, request_service
from app.modules.warehouse import inventory_period_service as periods
from app.modules.warehouse._document_workflow_crud import create_document
from app.modules.warehouse._document_workflow_transitions import (
    confirm_document,
    post_document_now,
)
from app.modules.warehouse._picking_helpers import (
    start_pick_session_over_documents_async,
)
from app.modules.warehouse._picking_session_ops import confirm_short_pick_async
from app.modules.warehouse._receiving_area import set_receiving_mode_async
from app.modules.warehouse._receiving_helpers import start_receive_session_async
from app.modules.warehouse._receiving_session_ops import confirm_short_receive_async
from app.modules.warehouse._schemas_requests import (
    RequestCreate,
    RequestLineCreate,
)
from app.modules.warehouse.document_profile_service import (
    get_or_create_profile,
    name_quarantine_shelf,
)
from app.modules.warehouse.document_type_config_service import upsert_type_config
from app.modules.warehouse.documents_templates_router import (
    _TEMPLATES_DIR,
    _example_context,
    _read_built_ins,
)
from app.modules.warehouse.home_shelf_service import set_home_shelf_async
from app.modules.warehouse.models import (
    Document,
    DocumentDiscrepancyCode,
    DocumentType,
    ExtraCostKind,
    PutawayRule,
)
from app.modules.warehouse.schemas import DocumentCreate, DocumentLineCreate
from app.modules.warehouse.warehouse_api import warehouse_api
from app.schemas.item import (
    ItemConsumeRequest,
    ItemCreate,
    ItemDiscardRequest,
    ItemMove,
)
from app.schemas.label_pool import LabelPoolCreate
from app.schemas.storage_location import StorageLocationUpdate
from app.services.items._create import _default_piece_uom_id_async, create_item_async
from app.services.items.move_service import consume_item, discard_item, move_item
from app.services.label_service import LabelService
from app.services.storage._writes import update_storage

if TYPE_CHECKING:
    from app.cli._qa_screen_seed import _Seed

#: Stocked goods, one product per row a list should show.
GOODS = 'QA Warehouse Goods'
#: Ordered goods without a home shelf, so putting them away offers one.
ARRIVALS = 'QA Arrival Goods'
#: The one product kept in batches, and its batch.
BATCHED = 'QA Batch Goods'
BATCH = 'QA-BATCH-1'

_WASTE_REASONS = ('wasted', 'expired', 'damaged')
_LABEL_NOTE = 'QA labels'


async def seed_warehouse(seed: _Seed, product: ProductTemplate) -> None:
    """Fill the warehouse screens; *product* is the one the other steps stand on."""
    # Built and committed on first use: do it before anything here is loaded.
    await get_or_create_profile(seed.db, seed.org_id)

    await _received_and_walked(seed, product)
    await _keep_the_dispatch_place(seed)
    shelf = await _place(seed, 'QA Goods Shelf')
    goods = await _goods_and_waste(seed, shelf)
    arrivals = await _product(seed, ARRIVALS)
    await _batch(seed, shelf)
    await _labels(seed, goods)
    await _receipts(seed, arrivals, goods[0], shelf)
    await _dispatches(seed, goods, shelf)
    await _requests(seed, goods[0])
    await _held_receipt(seed, goods, shelf)
    await _put_away(seed, arrivals, goods, shelf)
    await _reserve_stock(seed, product)
    await _counts(seed, goods)
    await _approvals(seed, goods[0], shelf)
    await _templates(seed)
    await _closed_months(seed)


# ---------------------------------------------------------------------------
# What the steps share
# ---------------------------------------------------------------------------


async def _today(seed: _Seed) -> date:
    return await core_api.organizations.today_async(seed.db, seed.org_id)


async def _place(seed: _Seed, name: str, parent_id: UUID | None = None) -> UUID:
    """A place of the fixture's own, made as the screen makes one: with a code."""
    place = await seed.first(StorageLocation, StorageLocation.name == name)
    if place is not None:
        return place.id
    made = await core_api.locations.create_async(
        seed.db, seed.org_id, name=name, user_id=seed.user.id, parent_id=parent_id
    )
    seed.note('warehouse_location')
    return made.id


async def _stock(
    seed: _Seed, template: ProductTemplate, place: UUID, quantity: int
) -> Item:
    return await seed.record(
        template, await seed.db.get_one(StorageLocation, place), quantity
    )


async def _product(
    seed: _Seed, name: str, *, removal_strategy: str | None = None
) -> ProductTemplate:
    template = await seed.first(ProductTemplate, ProductTemplate.name == name)
    if template is None:
        template = ProductTemplate(
            organization_id=seed.org_id,
            name=name,
            uom_id=await _default_piece_uom_id_async(seed.db, seed.org_id),
            removal_strategy=removal_strategy,
        )
        seed.db.add(template)
        await seed.db.flush()
    return template


async def _partner(seed: _Seed, kind: str) -> UUID:
    partner = await seed.one(
        Partner, Partner.type.in_((kind, 'BOTH')), Partner.is_active.is_(True)
    )
    return partner.id


async def _written(seed: _Seed, reference: str) -> bool:
    found = await seed.first(Document, Document.external_reference == reference)
    return found is not None


async def _draft(
    seed: _Seed,
    doc_type: DocumentType,
    reference: str,
    lines: list[DocumentLineCreate],
    *,
    source: UUID | None = None,
    target: UUID | None = None,
    user_id: UUID | None = None,
) -> Document:
    receipt = doc_type is DocumentType.IN
    document = await create_document(
        seed.db,
        seed.org_id,
        DocumentCreate(
            type=doc_type,
            partner_id=await _partner(seed, 'SUPPLIER' if receipt else 'CUSTOMER'),
            source_location_id=source,
            target_location_id=target,
            external_reference=reference,
            lines=lines,
        ),
        user_id or seed.user.id,
    )
    await seed.db.flush()
    seed.note('warehouse_document')
    return document


def _line(
    template: ProductTemplate, quantity: int, **fields: object
) -> DocumentLineCreate:
    return DocumentLineCreate(
        product_template_id=template.id,
        expected_quantity=Decimal(quantity),
        unit_price=Decimal('10'),
        **fields,
    )


async def _record_on(seed: _Seed, template: ProductTemplate, place: UUID) -> Item:
    return await seed.one(
        Item,
        Item.template_id == template.id,
        Item.storage_location_id == place,
        Item.is_deleted.is_(False),
    )


# ---------------------------------------------------------------------------
# Stock: goods, batch, waste, labels
# ---------------------------------------------------------------------------


async def _keep_the_dispatch_place(seed: _Seed) -> None:
    """Keep the one place dispatches came from, before more places are added."""
    place = await warehouse_api.default_dispatch_location_async(seed.db, seed.org_id)
    if place is not None:
        await upsert_type_config(
            seed.db, seed.org_id, 'OUT', {'default_source_location_id': place}
        )


async def _goods_and_waste(seed: _Seed, shelf: UUID) -> list[ProductTemplate]:
    """The stocked goods; a new set loses some to each waste reason."""
    names = [f'{GOODS} {number}' for number in range(1, seed.wanted + 1)]
    fresh = await seed.first(ProductTemplate, ProductTemplate.name == names[0]) is None
    goods = [await _product(seed, name) for name in names]
    if not fresh:
        return goods
    for template in goods:
        await _stock(seed, template, shelf, 50)
    for number, reason in enumerate(_WASTE_REASONS):
        record = await _record_on(seed, goods[number % len(goods)], shelf)
        await discard_item(
            seed.db,
            record,
            ItemDiscardRequest(quantity=Decimal(number + 1), reason=reason),
            seed.context,
        )
        seed.note('waste_removal')
    return goods


async def _batch(seed: _Seed, shelf: UUID) -> None:
    """One batch on two places, moved, used, held and released."""
    if await seed.first(ProductTemplate, ProductTemplate.name == BATCHED) is not None:
        return
    template = await _product(seed, BATCHED, removal_strategy='FEFO')
    first_shelf = await _place(seed, 'QA Batch Shelf')
    second_shelf = await _place(seed, 'QA Batch Overflow')
    records = [
        await create_item_async(
            seed.db,
            ItemCreate(
                name=template.name,
                quantity=quantity,
                location_id=place,
                template_id=template.id,
                expiry_date=await _batch_expiry(seed),
            ),
            seed.context,
            lot_name=BATCH,
        )
        for place, quantity in ((shelf, 6), (first_shelf, 4))
    ]
    await consume_item(
        seed.db,
        records[0],
        ItemConsumeRequest(quantity=Decimal('1')),
        seed.context,
    )
    await move_item(
        seed.db, records[1], ItemMove(to_location_id=second_shelf), seed.context
    )
    lot_id = records[0].lot_id
    assert lot_id is not None
    for status, reason in (
        (LotStatus.QUARANTINED, 'Held until the label is checked'),
        (LotStatus.ACTIVE, 'Label checked and correct'),
    ):
        await core_api.stock.set_lot_status_async(
            seed.db,
            seed.org_id,
            lot_id,
            status,
            reason=reason,
            user_id=seed.user.id,
        )
    seed.note('batch')


async def _batch_expiry(seed: _Seed) -> date:
    return await _today(seed) + timedelta(days=90)


async def _labels(seed: _Seed, goods: list[ProductTemplate]) -> None:
    """Free labels, and in a list of several as many assigned to goods.

    The one-row organization gets a single free label: a second one would make its
    label screen a list.
    """
    if await seed.first(LabelPool, LabelPool.description == _LABEL_NOTE) is not None:
        return
    assigned = goods if seed.several else []
    labels = await LabelService.generate_label_pool_async(
        seed.db,
        LabelPoolCreate(
            count=seed.wanted + len(assigned), prefix='QA', description=_LABEL_NOTE
        ),
        seed.context,
    )
    shelf = await _place(seed, 'QA Goods Shelf')
    for label, template in zip(labels, assigned, strict=False):
        record = await _record_on(seed, template, shelf)
        await LabelService.assign_to_existing_item_async(
            seed.db, label, record.id, user_id=seed.user.id
        )
    seed.note('label', len(labels))
    await _place(seed, 'QA Empty Coded Shelf')


# ---------------------------------------------------------------------------
# Deliveries, dispatches and requests
# ---------------------------------------------------------------------------


async def _received_and_walked(seed: _Seed, product: ProductTemplate) -> None:
    """A delivery received but not yet booked, and a walk over two dispatches.

    The delivery stays confirmed with receiving finished: its screen then opens on
    the receiving summary.
    """
    if not await _written(seed, 'QA-RECEIVED'):
        shelf = await seed.shelf_of(product)
        document = await _draft(
            seed, DocumentType.IN, 'QA-RECEIVED', [_line(product, 2)], target=shelf
        )
        await confirm_document(seed.db, seed.org_id, document.id, seed.user.id)
        await _receive(seed, document.id, whole_lines=1)

    # One session over several deliveries takes several documents, and the
    # one-row board holds exactly one.
    if not seed.several or await _written(seed, 'QA-PICK-1'):
        return
    ids = [
        await _confirmed_dispatch(seed, f'QA-PICK-{number}', [(product, 2)])
        for number in (1, 2)
    ]
    await start_pick_session_over_documents_async(
        seed.db, ids, seed.org_id, seed.user.id
    )
    seed.note('picking_session')


async def _receive(seed: _Seed, document_id: UUID, *, whole_lines: int) -> None:
    """Start receiving a confirmed receipt and count its first *whole_lines*."""
    session = await start_receive_session_async(
        seed.db, document_id, seed.org_id, seed.user.id
    )
    for line in list(session.lines)[:whole_lines]:
        await confirm_short_receive_async(
            seed.db, session.id, seed.org_id, line.id, line.expected_quantity
        )
    seed.note('receiving_session')


async def _receipts(
    seed: _Seed, arrivals: ProductTemplate, goods: ProductTemplate, shelf: UUID
) -> None:
    """One delivery nobody has started on, and one half received.

    The first names each line's shelf, so posting it offers to keep those shelves.
    """
    if not await _written(seed, 'QA-ARRIVING'):
        batched = await _product(seed, BATCHED)
        document = await _draft(
            seed,
            DocumentType.IN,
            'QA-ARRIVING',
            [
                _line(arrivals, 5, target_location_id=shelf),
                _line(
                    batched,
                    3,
                    target_location_id=shelf,
                    batch_number=BATCH,
                    expiry_date=await _batch_expiry(seed),
                ),
            ],
            target=shelf,
        )
        await confirm_document(seed.db, seed.org_id, document.id, seed.user.id)

    if not await _written(seed, 'QA-RECEIVING'):
        document = await _draft(
            seed,
            DocumentType.IN,
            'QA-RECEIVING',
            [_line(arrivals, 4), _line(goods, 2)],
            target=shelf,
        )
        await confirm_document(seed.db, seed.org_id, document.id, seed.user.id)
        await _receive(seed, document.id, whole_lines=1)


async def _confirmed_dispatch(
    seed: _Seed, reference: str, wanted: list[tuple[ProductTemplate, int]]
) -> UUID:
    """A confirmed dispatch of each (product, quantity) off the record holding it."""
    lines: list[DocumentLineCreate] = []
    places: list[UUID] = []
    for template, quantity in wanted:
        record = await seed.one(
            Item,
            Item.template_id == template.id,
            Item.is_deleted.is_(False),
            Item.quantity >= quantity,
        )
        places.append(record.storage_location_id)
        lines.append(_line(template, quantity, item_id=record.id))
    document = await _draft(seed, DocumentType.OUT, reference, lines, source=places[0])
    await confirm_document(seed.db, seed.org_id, document.id, seed.user.id)
    return document.id


async def _dispatches(seed: _Seed, goods: list[ProductTemplate], shelf: UUID) -> None:
    """A dispatch picked and waiting to be packed, and a walk of a single line."""
    if not await _written(seed, 'QA-TO-PACK'):
        document_id = await _confirmed_dispatch(
            seed, 'QA-TO-PACK', [(template, 3) for template in goods[:2]]
        )
        session = await start_pick_session_over_documents_async(
            seed.db, [document_id], seed.org_id, seed.user.id
        )
        for line in list(session.lines):
            await confirm_short_pick_async(
                seed.db, session.id, seed.org_id, line.id, line.expected_quantity
            )
        seed.note('picked_dispatch')

    if not await _written(seed, 'QA-PICK-SINGLE'):
        document_id = await _confirmed_dispatch(seed, 'QA-PICK-SINGLE', [(goods[0], 1)])
        await start_pick_session_over_documents_async(
            seed.db, [document_id], seed.org_id, seed.user.id
        )
        seed.note('picking_session')


async def _requests(seed: _Seed, goods: ProductTemplate) -> None:
    asked = await seed.count(
        Document,
        Document.type == DocumentType.INTERNAL_OUT.value,
        Document.notes.startswith('QA request'),
    )
    for number in range(asked + 1, seed.wanted + 1):
        await request_service.create_request_async(
            seed.db,
            seed.org_id,
            RequestCreate(
                lines=[
                    RequestLineCreate(
                        product_template_id=goods.id, quantity=Decimal(number)
                    )
                ],
                purpose=f'QA request {number}',
                needed_by=await _today(seed) + timedelta(days=number),
            ),
            seed.user.id,
        )
        seed.note('goods_request')


# ---------------------------------------------------------------------------
# Posted receipts: held goods, cost variances, put-away
# ---------------------------------------------------------------------------


async def _held_receipt(seed: _Seed, goods: list[ProductTemplate], shelf: UUID) -> None:
    """A posted receipt with goods held back, and invoices that reached no product."""
    if await _written(seed, 'QA-HELD'):
        return
    # A profile that names no quarantine place refuses held goods.
    profile = await get_or_create_profile(seed.db, seed.org_id)
    if profile.quarantine_location_id is None:
        await name_quarantine_shelf(
            seed.db, seed.org_id, await _place(seed, 'QA Quarantine Shelf')
        )
    document = await _draft(
        seed,
        DocumentType.IN,
        'QA-HELD',
        [
            _line(
                template,
                5,
                held_quantity=Decimal('2'),
                discrepancy_code=DocumentDiscrepancyCode.DAMAGE,
                discrepancy_reason='Crushed outer carton',
            )
            for template in goods
        ],
        target=shelf,
    )
    posted = await post_document_now(seed.db, seed.org_id, document.id, seed.user.id)
    seed.note('held_goods', len(goods))
    kinds = (ExtraCostKind.FREIGHT, ExtraCostKind.DUTY, ExtraCostKind.INSURANCE)
    for number, kind in enumerate(kinds[: seed.wanted], start=1):
        await cost_variance_service.add_async(
            seed.db,
            seed.org_id,
            posted,
            kind=kind.value,
            amount=Decimal(number * 10),
            currency=None,
            reason='Invoiced after the goods were booked',
            occurred_on=await _today(seed),
            user_id=seed.user.id,
        )
        seed.note('cost_variance')


async def _put_away(
    seed: _Seed,
    arrivals: ProductTemplate,
    goods: list[ProductTemplate],
    shelf: UUID,
) -> None:
    """Put-away rules, and a delivery waiting in a two-step warehouse's area."""
    for template in goods:
        if await seed.first(
            PutawayRule, PutawayRule.product_template_id == template.id
        ):
            continue
        await set_home_shelf_async(
            seed.db, seed.org_id, seed.user.id, template.id, shelf
        )
        seed.note('putaway_rule')

    if await _written(seed, 'QA-PUTAWAY'):
        return
    warehouse = await _place(seed, 'QA Two-Step Warehouse')
    await _place(seed, 'QA Put-away Shelf', warehouse)
    await set_receiving_mode_async(
        seed.db, seed.org_id, seed.user.id, warehouse, two_step=True
    )
    document = await _draft(
        seed, DocumentType.IN, 'QA-PUTAWAY', [_line(arrivals, 6)], target=warehouse
    )
    await post_document_now(seed.db, seed.org_id, document.id, seed.user.id)
    seed.note('putaway_task')


async def _reserve_stock(seed: _Seed, product: ProductTemplate) -> None:
    """Reserve stock behind the short shelf, for the replenishment list to move."""
    if await seed.first(StorageLocation, StorageLocation.name == 'QA Reserve Shelf'):
        return
    top = await seed.db.get_one(StorageLocation, await seed.shelf_of(product))
    while top.parent_id is not None:
        top = await seed.db.get_one(StorageLocation, top.parent_id)
    reserve = await seed.db.get_one(
        StorageLocation, await _place(seed, 'QA Reserve Shelf', top.id)
    )
    await update_storage(
        seed.db,
        reserve,
        StorageLocationUpdate(
            settings={**(reserve.settings or {}), RESERVE_SETTING: True}
        ),
        seed.context,
    )
    await _stock(seed, product, reserve.id, 3)
    seed.note('reserve_stock')


# ---------------------------------------------------------------------------
# Counts, approvals, templates, months
# ---------------------------------------------------------------------------


async def _counts(seed: _Seed, goods: list[ProductTemplate]) -> None:
    """A count that finds less than a dispatch holds, and a count of nothing."""
    held_name = 'QA count with goods held'
    if await seed.first(StockTake, StockTake.name == held_name) is None:
        shelf = await _place(seed, 'QA Count Shelf')
        records = [await _stock(seed, template, shelf, 10) for template in goods]
        document = await _draft(
            seed,
            DocumentType.OUT,
            'QA-COUNT-HELD',
            [_line(goods[0], 6, item_id=records[0].id)],
            source=shelf,
        )
        await confirm_document(seed.db, seed.org_id, document.id, seed.user.id)
        count = await _open_count(seed, shelf, held_name)
        rows = await seed.db.scalars(
            select(StockTakeItem).where(StockTakeItem.stock_take_id == count.id)
        )
        # Only the held goods come up short: 2 found where 6 are reserved.
        for row in rows.all():
            found = 2 if row.item_id == records[0].id else 10
            await count_item_and_commit(
                seed.db,
                row,
                StockTakeItemCountUpdate(counted_quantity=Decimal(found)),
                tolerance_percent=count.tolerance_percent,
                user_id=seed.user.id,
                organization_id=seed.org_id,
                stock_take_name=count.name,
            )
        seed.note('stock_take')

    empty_name = 'QA count with no lines'
    if await seed.first(StockTake, StockTake.name == empty_name) is None:
        await _open_count(seed, await _place(seed, 'QA Empty Count Shelf'), empty_name)
        seed.note('stock_take')


async def _open_count(seed: _Seed, place: UUID, name: str) -> StockTake:
    return await create_stock_take_from_storage(
        seed.db, seed.org_id, seed.user.id, place, name, None, None
    )


async def _approvals(seed: _Seed, goods: ProductTemplate, shelf: UUID) -> None:
    """Receipts the member sent for the admin to approve.

    The workflow holds the member's documents only, so the admin's post as before.
    """
    member = await seed.one(User, User.email == seed.user.email.replace('@', '-user@'))
    references = [f'QA-APPROVE-{number}' for number in range(1, seed.wanted + 1)]
    if await _written(seed, references[0]):
        return
    await approvals_api.create_workflow(
        seed.db,
        seed.org_id,
        'document',
        'QA approval',
        [{'order': 1, 'label': 'Check', 'approver_user_ids': [str(seed.user.id)]}],
        is_active=True,
        requester_scope={'everyone': False, 'user_ids': [str(member.id)]},
        created_by=seed.user.id,
    )
    for reference in references:
        document = await _draft(
            seed,
            DocumentType.IN,
            reference,
            [_line(goods, 2)],
            target=shelf,
            user_id=member.id,
        )
        await confirm_document(seed.db, seed.org_id, document.id, member.id)
        seed.note('awaiting_approval')


async def _templates(seed: _Seed) -> None:
    built_ins = _read_built_ins()[: seed.wanted]
    for number, (_, document_type, body_html) in enumerate(built_ins, start=1):
        name = f'QA template {number}'
        if await seed.first(DocumentTemplate, DocumentTemplate.name == name):
            continue
        await core_api.templates.create_async(
            db=seed.db,
            organization_id=seed.org_id,
            module='warehouse',
            user_id=seed.user.id,
            name=name,
            body_html=body_html,
            document_type=document_type,
            templates_dir=_TEMPLATES_DIR,
            check_context=_example_context(),
        )
        seed.note('document_template')


async def _closed_months(seed: _Seed) -> None:
    """Closed months, and before them one closed and opened again.

    The newest is January of the panel's own year (in January, the December before
    it): an older month, so recent documents stay open for editing.
    """
    today = datetime.now(UTC).date()
    newest = date(today.year, 1, 1) if today.month > 1 else date(today.year - 1, 12, 1)
    months = [(newest.year, newest.month)]
    while len(months) <= seed.wanted:
        year, month = months[-1]
        months.append((year, month - 1) if month > 1 else (year - 1, 12))

    for position, (year, month) in enumerate(months):
        period = await periods.get_period(seed.db, seed.org_id, year, month)
        if period.closed_at is not None:
            continue
        await periods.close_period(seed.db, seed.org_id, year, month, seed.user.id)
        if position < seed.wanted:
            seed.note('closed_period')
            continue
        await periods.reopen_period(
            seed.db,
            seed.org_id,
            year,
            month,
            seed.user.id,
            notes='A late delivery note belongs here',
        )
        seed.note('reopened_period')
