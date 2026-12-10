"""A posted line and a scan read the batch they name, not the product's list.

A producer's product carries one batch per run, so its history grows without
bound.  Finding one batch by name or by id is a read of that batch, through
the (organization, product, name) key or the id; reading every batch of the
product to find it costs the history per line while the line's rows are
locked, and a picking scan pays it per scan that carries a batch code.

These tests seed a product with a long history and hold every statement that
touches ``stock_lots`` to the rows it answers.  A read that names the batch
answers with it; a read that lists the product answers with the history, and
fails here by its row count, whatever the statement's shape.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
import time_machine
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session

from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.stock_lot import StockLot
from app.models.storage_location import StorageLocation
from app.modules.warehouse.tests.integration._documents import (
    complete_document,
    confirm_document,
    create_document,
)
from app.modules.warehouse.tests.integration._records import sow

#: A history large enough that listing it is plain in the rows it answers,
#: and small enough to seed in one statement per row.
_MANY_BATCHES = 200

#: The rows one statement may answer while it reads batches: the batch it
#: names, and the record that batch stands on when the read joins one. The
#: product's history is two orders of magnitude above it.
_ROWS_A_BATCH_READ_MAY_ANSWER = 2


class _History:
    """The product's long batch history, named by the batch a line picks."""

    def __init__(
        self, named_id: UUID, named_name: str, other_id: UUID, other_name: str
    ):
        self.named_id = named_id
        self.named_name = named_name
        self.other_id = other_id
        self.other_name = other_name


@pytest.fixture
def a_long_batch_history(
    db_session: Session,
    doc_org: Organization,
    doc_template: ProductTemplate,
    frozen_clock: time_machine.Traveller,
) -> _History:
    """One product with two hundred batches behind it, none holding stock."""
    expiry_date = datetime.now(UTC).date() + timedelta(days=200)
    lots = [
        StockLot(
            organization_id=doc_org.id,
            product_template_id=doc_template.id,
            name=f'BATCH-{number:03d}',
            expiry_date=expiry_date,
        )
        for number in range(_MANY_BATCHES)
    ]
    db_session.add_all(lots)
    db_session.commit()
    return _History(lots[0].id, lots[0].name, lots[1].id, lots[1].name)


def _stock_in(
    db: Session,
    engine: AsyncEngine,
    org: Organization,
    template: ProductTemplate,
    location_id: UUID,
    lot_id: UUID,
    quantity: str,
    *,
    backdate_days: int | None = None,
) -> Item:
    """A record of *template* holding *quantity* in that batch on that shelf."""
    return sow(
        db,
        engine,
        org,
        template,
        location_id,
        Decimal(quantity),
        lot_id=lot_id,
        backdate_days=backdate_days,
    )


def _lot_reads_of(
    engine: AsyncEngine, run: Callable[[], None]
) -> list[tuple[int, str]]:
    """Every statement reading ``stock_lots`` while *run* runs, with its rows."""
    answered: list[tuple[int, str]] = []

    def _count_rows(
        conn: Any,
        cursor: Any,
        statement: str,
        parameters: Any,
        context: Any,
        executemany: bool,
    ) -> None:
        if 'stock_lots' in statement:
            answered.append((cursor.rowcount, statement))

    event.listen(engine.sync_engine, 'after_cursor_execute', _count_rows)
    try:
        run()
    finally:
        event.remove(engine.sync_engine, 'after_cursor_execute', _count_rows)
    return answered


def _assert_each_read_named_its_batch(answered: list[tuple[int, str]]) -> None:
    assert answered, 'no statement read stock_lots — the flow changed shape'
    whole_list = [
        (rows, statement)
        for rows, statement in answered
        if rows > _ROWS_A_BATCH_READ_MAY_ANSWER
    ]
    assert not whole_list, (
        "a statement read the product's whole batch history "
        f'({_MANY_BATCHES} batches seeded):\n'
        + '\n'.join(f'{rows} rows: {statement}' for rows, statement in whole_list)
    )


@pytest.mark.integration
class TestAPostedLineReadsItsBatch:
    def test_a_dispatch_line_reads_the_batch_it_names(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_source_location: StorageLocation,
        doc_target_location: StorageLocation,
        doc_partner: Partner,
        doc_org: Organization,
        doc_template: ProductTemplate,
        db_session: Session,
        async_engine_fixture: AsyncEngine,
        a_long_batch_history: _History,
    ) -> None:
        """Posting a line that names a batch reads that batch, not the history."""
        history = a_long_batch_history
        record = _stock_in(
            db_session,
            async_engine_fixture,
            doc_org,
            doc_template,
            doc_source_location.id,
            history.named_id,
            '4',
        )
        db_session.commit()

        def _post() -> None:
            created = create_document(
                client,
                doc_auth_headers,
                {
                    'type': 'OUT',
                    'partner_id': str(doc_partner.id),
                    'source_location_id': str(doc_source_location.id),
                    'target_location_id': str(doc_target_location.id),
                    'lines': [
                        {
                            'item_id': str(record.id),
                            'product_template_id': str(doc_template.id),
                            'expected_quantity': 2,
                            'batch_number': history.named_name,
                        }
                    ],
                },
            )
            confirm_document(client, doc_auth_headers, created['id'])
            complete_document(client, doc_auth_headers, created['id'])

        answered = _lot_reads_of(async_engine_fixture, _post)
        _assert_each_read_named_its_batch(answered)


@pytest.mark.integration
class TestAScanReadsItsBatch:
    def test_a_scan_of_another_batch_reads_that_batch(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_source_location: StorageLocation,
        doc_target_location: StorageLocation,
        doc_partner: Partner,
        doc_org: Organization,
        doc_template: ProductTemplate,
        db_session: Session,
        async_engine_fixture: AsyncEngine,
        a_long_batch_history: _History,
    ) -> None:
        """A scan that reads a batch code reads that batch, not the history."""
        history = a_long_batch_history
        planned = _stock_in(
            db_session,
            async_engine_fixture,
            doc_org,
            doc_template,
            doc_source_location.id,
            history.named_id,
            '5',
            backdate_days=30,
        )
        _stock_in(
            db_session,
            async_engine_fixture,
            doc_org,
            doc_template,
            doc_source_location.id,
            history.other_id,
            '5',
        )
        db_session.commit()
        barcode = doc_template.barcode
        assert barcode is not None

        created = create_document(
            client,
            doc_auth_headers,
            {
                'type': 'OUT',
                'partner_id': str(doc_partner.id),
                'source_location_id': str(doc_source_location.id),
                'target_location_id': str(doc_target_location.id),
                'lines': [
                    {
                        'item_id': str(planned.id),
                        'product_template_id': str(doc_template.id),
                        'expected_quantity': 2,
                    }
                ],
            },
        )
        doc_id = created['id']
        confirm_document(client, doc_auth_headers, doc_id)
        started = client.post(
            f'/api/v1/warehouse/documents/{doc_id}/picking/start',
            headers=doc_auth_headers,
        )
        assert started.status_code == status.HTTP_201_CREATED, started.text
        session_id = started.json()['id']

        answer: dict[str, Any] = {}

        def _scan() -> None:
            scanned = client.post(
                f'/api/v1/warehouse/documents/{doc_id}/picking/{session_id}/scan',
                headers=doc_auth_headers,
                json={
                    'barcode': barcode,
                    'quantity': 2,
                    'lot_name': history.other_name,
                },
            )
            answer['status_code'] = scanned.status_code
            answer['body'] = scanned.json()

        answered = _lot_reads_of(async_engine_fixture, _scan)
        assert answer['status_code'] == status.HTTP_200_OK, answer['body']
        # The plan named one batch and the scan named another, so the scan
        # resolved a batch of its own and books the line from it.
        assert answer['body']['planned_lot_name'] == history.named_name
        assert answer['body']['lot_name'] == history.other_name
        _assert_each_read_named_its_batch(answered)
