"""`qa fixture` — the warehouse, label, count and waste screens have their records.

Each kind is read the way its screen finds it. The one-record organization holds
one where a screen has a state for one, the large one several where it lists them.
"""

from __future__ import annotations

import asyncio
from collections import Counter
from datetime import date
from uuid import UUID

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import database
from app.cli import commands_qa
from app.core.public_api import core_api
from app.core.template_models import DocumentTemplate
from app.models.item import Item
from app.models.item_history import ItemHistory
from app.models.label_pool import LabelPool
from app.models.organization import Organization
from app.models.stock_lot import StockLot
from app.models.stock_move import StockMove
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.purchase_orders.replenishment_service import get_replenishment_alerts
from app.modules.stock_takes.models import StockTake, StockTakeItem
from app.modules.warehouse.document_profile_service import get_profile
from app.modules.warehouse.models import (
    Document,
    DocumentCostVariance,
    DocumentLine,
    InventoryPeriod,
    PutawayRule,
    WmsPickLine,
    WmsPickSession,
)
from app.modules.warehouse.putaway_work_service import putaway_items_async
from tests.integration._demo_world import _forget_the_app_pool_connections

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


@pytest.fixture
def provision(db_session: Session):
    def run(variant: str) -> tuple[Session, Organization]:
        commands_qa._provision_variants(
            [variant], commands_qa.DEFAULT_PASSWORD, 'equipment_wms', 20
        )
        db_session.expire_all()
        admin = db_session.scalars(
            select(User).where(User.email == commands_qa._email(variant))
        ).one()
        return db_session, db_session.get(Organization, admin.organization_id)

    yield run
    _forget_the_app_pool_connections()


def _count(db: Session, org: Organization, model, *where) -> int:
    return db.scalar(
        select(func.count())
        .select_from(model)
        .where(model.organization_id == org.id, *where)
    )


def _lines_per_session(
    db: Session, org: Organization, doc_type: str, doc_status: str, session_status: str
) -> list[int]:
    """How many lines each picking or receiving session of that kind holds."""
    return sorted(
        db.scalars(
            select(func.count(WmsPickLine.id))
            .select_from(WmsPickSession)
            .join(WmsPickLine, WmsPickLine.session_id == WmsPickSession.id)
            .join(DocumentLine, DocumentLine.id == WmsPickLine.document_line_id)
            .join(Document, Document.id == DocumentLine.document_id)
            .where(
                WmsPickSession.organization_id == org.id,
                WmsPickSession.status == session_status,
                Document.type == doc_type,
                Document.status == doc_status,
            )
            .group_by(WmsPickSession.id)
        )
    )


def _not_started_with_a_batch(db: Session, org: Organization) -> int:
    """Confirmed receipts nobody has begun, one of whose lines names a batch."""
    walked = (
        select(DocumentLine.document_id)
        .join(WmsPickLine, WmsPickLine.document_line_id == DocumentLine.id)
        .where(DocumentLine.document_id.is_not(None))
    )
    return db.scalar(
        select(func.count(func.distinct(Document.id)))
        .join(DocumentLine, DocumentLine.document_id == Document.id)
        .where(
            Document.organization_id == org.id,
            Document.type == 'IN',
            Document.status == 'CONFIRMED',
            DocumentLine.batch_number.is_not(None),
            Document.id.not_in(walked),
        )
    )


def _lot_story(db: Session, org: Organization) -> tuple[int, int, int]:
    """Places, movements and status decisions of the batch with the most places."""
    lots = db.scalars(select(StockLot.id).where(StockLot.organization_id == org.id))

    async def read(lot_ids: list) -> list[tuple[int, int]]:
        database.init_async_engine()
        async with database.AsyncSessionLocal() as adb:
            details = [
                await core_api.stock.get_lot_detail_async(adb, org.id, lot_id)
                for lot_id in lot_ids
            ]
            return [(len(d.locations), len(d.status_history)) for d in details]

    ids = lots.all()
    stories = [
        (places, _count(db, org, StockMove, StockMove.lot_id == lot_id), decisions)
        for lot_id, (places, decisions) in zip(ids, asyncio.run(read(ids)), strict=True)
    ]
    return max(stories)


def _waiting_work(db: Session, org: Organization) -> tuple[int, int, UUID | None]:
    """Put-away tasks waiting, shelves to refill, and the quarantine place."""

    async def read() -> tuple[int, int, UUID | None]:
        database.init_async_engine()
        async with database.AsyncSessionLocal() as adb:
            _, tasks = await putaway_items_async(
                adb, org.id, date_to=date.today(), limit=100
            )
            alerts = await get_replenishment_alerts(adb, org.id)
            movable = [a for a in alerts if a.proposed_move_quantity > 0]
            profile = await get_profile(adb, org.id)
            return tasks, len(movable), profile.quarantine_location_id

    return asyncio.run(read())


def _counts(db: Session, org: Organization) -> list[tuple[int, int]]:
    """Per open count: its lines, and those counted below what the books hold."""
    takes = db.scalars(
        select(StockTake.id).where(
            StockTake.organization_id == org.id, StockTake.status == 'in_progress'
        )
    ).all()
    result = []
    for take in takes:
        rows = db.scalars(
            select(StockTakeItem).where(StockTakeItem.stock_take_id == take)
        ).all()
        short = [
            row
            for row in rows
            if row.counted_quantity is not None
            and row.counted_quantity < row.system_quantity
        ]
        result.append((len(rows), len(short)))
    return sorted(result)


def _kinds(db: Session, org: Organization) -> dict[str, object]:
    empty_coded_places = _count(
        db,
        org,
        StorageLocation,
        StorageLocation.name == 'QA Empty Coded Shelf',
        StorageLocation.short_code.is_not(None),
        StorageLocation.id.not_in(
            select(Item.storage_location_id).where(
                Item.organization_id == org.id,
                Item.storage_location_id.is_not(None),
            )
        ),
    )
    waste = Counter(
        (changes or {}).get('reason')
        for changes in db.scalars(
            select(ItemHistory.changes).where(ItemHistory.organization_id == org.id)
        )
    )
    tasks, replenishments, quarantine = _waiting_work(db, org)
    return {
        'free_labels': _count(db, org, LabelPool, LabelPool.item_id.is_(None)),
        'assigned_labels': _count(db, org, LabelPool, LabelPool.item_id.is_not(None)),
        'empty_coded_places': empty_coded_places,
        'receipts_not_started': _not_started_with_a_batch(db, org),
        'receipts_in_progress': len(
            _lines_per_session(db, org, 'IN', 'CONFIRMED', 'active')
        ),
        'picked_dispatches': len(
            _lines_per_session(db, org, 'OUT', 'CONFIRMED', 'completed')
        ),
        'open_single_line_walks': _lines_per_session(
            db, org, 'OUT', 'CONFIRMED', 'active'
        ).count(1),
        'goods_requests': _count(db, org, Document, Document.type == 'INTERNAL_OUT'),
        'awaiting_approval': _count(
            db, org, Document, Document.status == 'PENDING_APPROVAL'
        ),
        'cost_variances': _count(db, org, DocumentCostVariance),
        'putaway_rules': _count(db, org, PutawayRule),
        'putaway_tasks': tasks,
        'replenishments': replenishments,
        'held_without_batch': _count(
            db,
            org,
            Item,
            Item.is_deleted.is_(False),
            Item.lot_id.is_(None),
            Item.quantity > 0,
            Item.storage_location_id == quarantine,
        ),
        'counts': _counts(db, org),
        'warehouse_templates': _count(
            db, org, DocumentTemplate, DocumentTemplate.module == 'warehouse'
        ),
        'closed_months': _count(
            db,
            org,
            InventoryPeriod,
            InventoryPeriod.closed_at.is_not(None),
            InventoryPeriod.reopened_at.is_(None),
        ),
        'reopened_months': _count(
            db, org, InventoryPeriod, InventoryPeriod.reopened_at.is_not(None)
        ),
        'wasted': waste['wasted'],
        'expired': waste['expired'],
        'damaged': waste['damaged'],
        'lot_story': _lot_story(db, org),
    }


def test_the_one_row_organization_has_one_of_each_kind(provision):
    kinds = _kinds(*provision('one'))

    places, moves, decisions = kinds.pop('lot_story')
    assert places >= 2 and moves >= 2 and decisions == 2
    assert kinds == {
        **dict.fromkeys(kinds, 1),
        # A second label would make the one-row label screen a list.
        'assigned_labels': 0,
        # One count with goods short, one with no lines.
        'counts': [(0, 0), (1, 1)],
    }


def test_the_large_organization_has_several_of_each_listed_kind(provision):
    kinds = _kinds(*provision('many'))

    places, moves, decisions = kinds.pop('lot_story')
    assert places >= 2 and moves >= 2 and decisions == 2
    assert kinds.pop('counts') == [(0, 0), (3, 1)]
    for kind in (
        'free_labels',
        'assigned_labels',
        'goods_requests',
        'awaiting_approval',
        'cost_variances',
        'putaway_rules',
        'warehouse_templates',
        'closed_months',
        'held_without_batch',
    ):
        assert kinds[kind] >= 3, (kind, kinds)
    assert all(count >= 1 for count in kinds.values()), kinds


@pytest.mark.parametrize('variant', ['one', 'many'])
def test_a_second_run_adds_no_record(provision, variant):
    def tally() -> dict[str, object]:
        db, org = provision(variant)
        models = (
            Item,
            StorageLocation,
            StockLot,
            StockMove,
            Document,
            WmsPickSession,
            LabelPool,
            StockTake,
            PutawayRule,
            DocumentTemplate,
            InventoryPeriod,
            DocumentCostVariance,
        )
        return {model.__name__: _count(db, org, model) for model in models}

    first = tally()
    assert tally() == first


def test_a_reset_removes_a_count_of_a_batch(provision):
    """A count's line holds its batch by a key that does not cascade."""
    db, org = provision('one')
    org_id = org.id
    line = db.scalars(
        select(StockTakeItem).join(StockTake).where(StockTake.organization_id == org_id)
    ).first()
    line.lot_id = db.scalars(
        select(StockLot.id).where(StockLot.organization_id == org_id)
    ).first()
    # Committed, so the reset's own session sees it and no lock holds it back.
    db.commit()

    asyncio.run(commands_qa._reset('one'))

    db.expire_all()
    assert db.get(Organization, org_id) is None


@pytest.mark.parametrize('variant', ['blank', 'empty'])
def test_the_organizations_without_records_get_none(provision, variant):
    db, org = provision(variant)

    for model in (Item, StockLot, LabelPool, Document, StockTake, PutawayRule):
        assert _count(db, org, model) == 0, model.__name__
