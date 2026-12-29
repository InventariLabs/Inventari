"""The upgrade dates what documents had already posted as new postings are dated.

A report about a day reads the day on each movement and cost layer. An
installation's ledger was written before they carried one, so the upgrade has
to give the same answer the application now writes, or the past would be
counted one way before the upgrade and another way after it.
"""

from __future__ import annotations

import importlib.util
from datetime import datetime, timedelta
from types import ModuleType
from typing import Any
from zoneinfo import ZoneInfo

import pytest
import time_machine
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy import Engine, select, update
from sqlalchemy.orm import Session

from app.core.module_migrations import module_migrations_dir
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.stock_move import StockMove
from app.models.stock_valuation_layer import StockValuationLayer
from app.models.storage_location import StorageLocation
from app.modules.warehouse.tests.integration._documents import (
    DOCUMENTS,
    complete_document,
    confirm_document,
    create_document,
)

pytestmark = pytest.mark.integration


def _load_migration() -> ModuleType:
    path = module_migrations_dir('warehouse') / 'versions' / 'doc_move_dates01_data.py'
    spec = importlib.util.spec_from_file_location('doc_move_dates01', path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _post(client: TestClient, headers: dict[str, str], body: dict[str, Any]) -> str:
    document_id = str(create_document(client, headers, body)['id'])
    confirm_document(client, headers, document_id)
    complete_document(client, headers, document_id)
    return document_id


def _dates(db: Session) -> tuple[dict[Any, Any], dict[Any, Any]]:
    """What the ledger says about the day of every movement and layer."""
    db.expire_all()
    moves = {move.id: move.document_date for move in db.scalars(select(StockMove))}
    layers = {
        layer.id: (layer.document_date, layer.drawn_from_line_id)
        for layer in db.scalars(select(StockValuationLayer))
    }
    return moves, layers


@pytest.mark.parametrize('zone', ['Pacific/Auckland', 'Not/AZone'])
def test_the_upgrade_writes_the_days_the_application_writes(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_org: Organization,
    doc_target_location: StorageLocation,
    doc_template: ProductTemplate,
    doc_partner: Partner,
    db_session: Session,
    engine: Engine,
    frozen_clock: time_machine.Traveller,
    monkeypatch: pytest.MonkeyPatch,
    zone: str,
) -> None:
    doc_org.timezone = zone
    db_session.commit()
    today = datetime.now(ZoneInfo(zone if zone == 'Pacific/Auckland' else 'UTC')).date()
    receipt = {
        'type': 'IN',
        'partner_id': str(doc_partner.id),
        'target_location_id': str(doc_target_location.id),
        'lines': [
            {
                'product_template_id': str(doc_template.id),
                'expected_quantity': 10,
                'unit_price': '3.20',
            }
        ],
    }
    dated_back = {
        **receipt,
        'scheduled_date': (today - timedelta(days=9)).isoformat(),
    }
    _post(client, doc_auth_headers, dated_back)
    # No date of its own: filed under the day it was written.
    _post(client, doc_auth_headers, receipt)
    item = db_session.scalars(
        select(Item).where(Item.template_id == doc_template.id)
    ).one()
    # A surplus without a price books a layer that names no line.
    _post(
        client,
        doc_auth_headers,
        {
            'type': 'ADJUSTMENT',
            'target_location_id': str(doc_target_location.id),
            'scheduled_date': (today - timedelta(days=4)).isoformat(),
            'lines': [{'item_id': str(item.id), 'expected_quantity': 3}],
        },
    )
    mistaken = _post(client, doc_auth_headers, dated_back)
    undone = client.post(f'{DOCUMENTS}/{mistaken}/undo', headers=doc_auth_headers)
    assert undone.status_code == status.HTTP_200_OK, undone.text

    written = _dates(db_session)
    assert None not in written[0].values()
    assert any(line for _, line in written[1].values())
    db_session.execute(update(StockMove).values(document_date=None))
    db_session.execute(
        update(StockValuationLayer).values(document_date=None, drawn_from_line_id=None)
    )
    db_session.commit()

    revision = _load_migration()
    monkeypatch.setattr(revision, '_BATCH', 2)
    with engine.connect() as conn:
        with Operations.context(MigrationContext.configure(conn)):
            revision.upgrade()
            revision.upgrade()  # a replay finds nothing more to write

    assert _dates(db_session) == written
