"""A completed run has a batch record, and keeps the photos and files filed under it.

The record is one page: formula and variant, planned and actual quantity,
every ingredient with the batches and quantities taken, costs, who and when,
notes and attachments. The batches are read from the movements the run
wrote, so the record says what the shelves gave. A run's photos and files
have the limits a product's attachments have, and each one filed or removed
is a journal entry on the run.
"""

from __future__ import annotations

import io
import uuid
from datetime import date, timedelta
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession
from sqlalchemy.orm import Session

from app.models.audit_log import AuditLog
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.stock_lot import StockLot
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.maker.models import BoMLine, MakerRecipe, ProductionOrderLine
from tests.integration._shelf import put_on_shelf, run_in_async_session

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

ORDERS = '/api/v1/maker/production/orders'

#: The smallest PNG there is: an 8-byte signature and the chunks of a pixel.
_PNG = bytes.fromhex(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489'
    '0000000d49444154789c63000100000500010d0a2db40000000049454e44ae426082'
)


def _make_run(
    client: TestClient,
    db_session: Session,
    mk_org: Organization,
    mk_user: User,
    mk_auth_headers: dict[str, str],
    mk_input_loc: StorageLocation,
    mk_output_loc: StorageLocation,
    async_engine_fixture: AsyncEngine,
    *,
    batched: bool,
) -> str:
    """Two loaves of rye bread made from flour, recorded as made.

    The flour is batch F-07, or, unbatched, a stock record that carries only
    an expiry date.
    """
    flour = ProductTemplate(
        organization_id=mk_org.id, name='Rye flour', sku=f'SKU-{uuid.uuid4().hex[:8]}'
    )
    bread = ProductTemplate(
        organization_id=mk_org.id, name='Rye bread', sku=f'SKU-{uuid.uuid4().hex[:8]}'
    )
    db_session.add_all([flour, bread])
    db_session.flush()
    recipe = MakerRecipe(
        organization_id=mk_org.id,
        output_template_id=bread.id,
        name='Sourdough loaf',
        batch_yield_qty=Decimal('1'),
        is_default=True,
    )
    db_session.add(recipe)
    db_session.flush()
    db_session.add(
        BoMLine(
            organization_id=mk_org.id,
            recipe_id=recipe.id,
            parent_template_id=bread.id,
            child_template_id=flour.id,
            qty_per_batch=Decimal('0.5'),
            unit='pcs',
        )
    )
    # Still in date whenever the suite runs: an expired batch is not drawn.
    expiry = date.today() + timedelta(days=100)
    lot_id = None
    if batched:
        lot = StockLot(
            organization_id=mk_org.id,
            product_template_id=flour.id,
            name='F-07',
            expiry_date=expiry,
        )
        db_session.add(lot)
        db_session.commit()
        lot_id = lot.id
    else:
        db_session.commit()

    async def _put(session: AsyncSession) -> None:
        await put_on_shelf(
            session,
            mk_user,
            flour,
            mk_input_loc.id,
            10,
            lot_id=lot_id,
            expiry_date=None if batched else expiry,
            purchase_price='2',
        )

    run_in_async_session(async_engine_fixture, _put)
    made = client.post(
        f'{ORDERS}/made',
        headers=mk_auth_headers,
        json={
            'output_template_id': str(bread.id),
            'planned_qty': '2',
            'output_location_id': str(mk_output_loc.id),
            'production_date': '2026-11-03',
            'notes': 'Proofed overnight',
        },
    )
    assert made.status_code == 201, made.text
    return str(made.json()['id'])


@pytest.fixture
def run_id(
    client: TestClient,
    db_session: Session,
    mk_org: Organization,
    mk_user: User,
    mk_auth_headers: dict[str, str],
    mk_input_loc: StorageLocation,
    mk_output_loc: StorageLocation,
    async_engine_fixture: AsyncEngine,
) -> str:
    """A run made from flour of batch F-07."""
    return _make_run(
        client,
        db_session,
        mk_org,
        mk_user,
        mk_auth_headers,
        mk_input_loc,
        mk_output_loc,
        async_engine_fixture,
        batched=True,
    )


@pytest.fixture
def unbatched_run_id(
    client: TestClient,
    db_session: Session,
    mk_org: Organization,
    mk_user: User,
    mk_auth_headers: dict[str, str],
    mk_input_loc: StorageLocation,
    mk_output_loc: StorageLocation,
    async_engine_fixture: AsyncEngine,
) -> str:
    """A run made from flour kept without a batch, on a record with an expiry."""
    return _make_run(
        client,
        db_session,
        mk_org,
        mk_user,
        mk_auth_headers,
        mk_input_loc,
        mk_output_loc,
        async_engine_fixture,
        batched=False,
    )


def test_the_record_names_each_ingredient_batch_and_who_made_it(
    client: TestClient, mk_auth_headers: dict[str, str], run_id: str
) -> None:
    # Fails without the change: there is no record endpoint.
    response = client.get(f'{ORDERS}/{run_id}/record', headers=mk_auth_headers)

    assert response.status_code == 200, response.text
    record = response.json()
    assert record['recipe_name'] == 'Sourdough loaf'
    assert record['output_template_name'] == 'Rye bread'
    assert record['output_lot_name'] == '20261103-1'
    assert record['production_date'] == '2026-11-03'
    assert Decimal(record['planned_qty']) == Decimal('2')
    assert Decimal(record['actual_qty']) == Decimal('2')
    assert record['notes'] == 'Proofed overnight'
    assert record['completed_by_name']
    [flour] = record['ingredients']
    assert flour['template_name'] == 'Rye flour'
    assert [(b['lot_name'], Decimal(b['quantity'])) for b in flour['batches']] == [
        ('F-07', Decimal('1'))
    ]
    assert Decimal(flour['cost']) == Decimal('2.00')
    assert Decimal(record['material_cost']) == Decimal('2.00')


def test_a_batchless_ingredient_keeps_the_expiry_of_its_record(
    client: TestClient, mk_auth_headers: dict[str, str], unbatched_run_id: str
) -> None:
    # Fails without the change: the date of stock kept without a batch is lost.
    record = client.get(
        f'{ORDERS}/{unbatched_run_id}/record', headers=mk_auth_headers
    ).json()

    [flour] = record['ingredients']
    [taken] = flour['batches']
    assert taken['lot_name'] is None
    assert taken['expiry_date'] == str(date.today() + timedelta(days=100))


def test_the_record_gives_the_quantity_made_under_each_output_batch(
    client: TestClient, mk_auth_headers: dict[str, str], run_id: str
) -> None:
    # Fails without the change: an output batch names no quantity.
    record = client.get(f'{ORDERS}/{run_id}/record', headers=mk_auth_headers).json()

    assert [
        (b['lot_name'], Decimal(b['quantity'])) for b in record['output_batches']
    ] == [('20261103-1', Decimal('2'))]


def test_the_record_says_why_a_batch_is_on_hold(
    client: TestClient, mk_auth_headers: dict[str, str], run_id: str
) -> None:
    # Fails without the change: the reason typed at the hold is on no read.
    held = client.post(
        f'{ORDERS}/{run_id}/hold',
        headers=mk_auth_headers,
        json={'reason': 'Mould found on the crust'},
    )
    assert held.status_code == 200, held.text

    record = client.get(f'{ORDERS}/{run_id}/record', headers=mk_auth_headers).json()
    order = client.get(f'{ORDERS}/{run_id}', headers=mk_auth_headers).json()

    for batches in (record['output_batches'], order['output_batches']):
        [batch] = batches
        assert batch['status'] in ('held', 'quarantined')
        assert batch['status_reason'] == 'Mould found on the crust'


def test_the_record_counts_the_ingredients_drawn_with_no_cost(
    client: TestClient,
    db_session: Session,
    mk_auth_headers: dict[str, str],
    run_id: str,
) -> None:
    # Fails without the change: neither read carries such a count.
    path = f'{ORDERS}/{run_id}/record'
    assert client.get(path, headers=mk_auth_headers).json()['uncosted_ingredients'] == 0

    for line in db_session.scalars(
        select(ProductionOrderLine).where(
            ProductionOrderLine.production_order_id == uuid.UUID(run_id)
        )
    ):
        line.unit_cost_snapshot = None
    db_session.commit()

    record = client.get(path, headers=mk_auth_headers).json()
    listed = client.get(ORDERS, headers=mk_auth_headers).json()['items']
    assert record['uncosted_ingredients'] == 1
    assert {o['id']: o['uncosted_ingredients'] for o in listed}[run_id] == 1
    # The card has no ingredient rows to read, so the list carries the name
    # behind the count.
    assert {o['id']: o['uncosted_ingredient_names'] for o in listed}[run_id] == [
        'Rye flour'
    ]


def test_the_record_carries_the_estimate_rate_beside_the_actual_one(
    client: TestClient,
    db_session: Session,
    mk_auth_headers: dict[str, str],
    run_id: str,
) -> None:
    # Fails without the change: an ingredient row carries only the rate the
    # draw actually cost, so a record cannot tell an estimate missing a rate
    # from one whose stock carried none.
    path = f'{ORDERS}/{run_id}/record'
    [flour] = client.get(path, headers=mk_auth_headers).json()['ingredients']
    assert Decimal(flour['estimated_unit_cost_snapshot']) == Decimal('2')

    for line in db_session.scalars(
        select(ProductionOrderLine).where(
            ProductionOrderLine.production_order_id == uuid.UUID(run_id)
        )
    ):
        line.unit_cost_snapshot = None
    db_session.commit()

    record = client.get(path, headers=mk_auth_headers).json()
    [flour] = record['ingredients']
    assert flour['unit_cost'] is None
    # The estimate stands on its own rate while the draw's is unknown.
    assert Decimal(flour['estimated_unit_cost_snapshot']) == Decimal('2')
    assert record['estimated_total_cost'] is not None


def test_a_draft_has_no_record(
    client: TestClient,
    mk_auth_headers: dict[str, str],
    run_id: str,
) -> None:
    copy = client.post(f'{ORDERS}/{run_id}/duplicate', headers=mk_auth_headers)

    response = client.get(
        f'{ORDERS}/{copy.json()["id"]}/record', headers=mk_auth_headers
    )

    assert response.status_code == 400, response.text


def test_a_photo_is_filed_under_the_run_and_journalled(
    client: TestClient,
    db_session: Session,
    mk_auth_headers: dict[str, str],
    run_id: str,
) -> None:
    # Fails without the change: a run takes no attachments.
    uploaded = client.post(
        f'{ORDERS}/{run_id}/attachments',
        headers=mk_auth_headers,
        files={'file': ('jars.png', io.BytesIO(_PNG), 'image/png')},
    )

    assert uploaded.status_code == 201, uploaded.text
    attachment = uploaded.json()
    listed = client.get(f'{ORDERS}/{run_id}/attachments', headers=mk_auth_headers)
    assert [a['original_name'] for a in listed.json()['items']] == ['jars.png']
    served = client.get(attachment['url'], headers=mk_auth_headers)
    assert served.status_code == 200, served.text
    record = client.get(f'{ORDERS}/{run_id}/record', headers=mk_auth_headers).json()
    assert [a['original_name'] for a in record['attachments']] == ['jars.png']

    removed = client.delete(
        f'{ORDERS}/{run_id}/attachments/{attachment["id"]}', headers=mk_auth_headers
    )

    assert removed.status_code == 204, removed.text
    entries = db_session.scalars(
        select(AuditLog).where(AuditLog.target_id == uuid.UUID(run_id))
    ).all()
    changes = [
        (e.snapshot['before']['attachment'], e.snapshot['after']['attachment'])
        for e in entries
        if e.snapshot
        and 'before' in e.snapshot
        and 'attachment' in e.snapshot['before']
    ]
    assert sorted(changes, key=str) == sorted(
        [(None, 'jars.png'), ('jars.png', None)], key=str
    )


def test_a_file_past_a_product_attachments_limits_is_refused(
    client: TestClient, mk_auth_headers: dict[str, str], run_id: str
) -> None:
    wrong_type = client.post(
        f'{ORDERS}/{run_id}/attachments',
        headers=mk_auth_headers,
        files={
            'file': ('run.exe', io.BytesIO(b'MZ\x90\x00'), 'application/x-msdownload')
        },
    )
    too_large = client.post(
        f'{ORDERS}/{run_id}/attachments',
        headers=mk_auth_headers,
        files={
            'file': (
                'huge.png',
                io.BytesIO(_PNG + b'\x00' * (10 * 1024 * 1024)),
                'image/png',
            )
        },
    )

    assert wrong_type.status_code == 415, wrong_type.text
    assert too_large.status_code == 413, too_large.text
