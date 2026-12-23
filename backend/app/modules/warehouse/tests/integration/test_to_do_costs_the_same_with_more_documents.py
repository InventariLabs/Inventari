"""To do reads its documents and tasks together, not one document at a time.

Each round adds, for products, a partner, places and a colleague of its own, a
receipt waiting to be worked, a dispatch the colleague is picking, the reader's
own draft, two backorder drafts (one naming its batch) and two deliveries
waiting to be put away, one that its category's rule sends to a rack with a
limit and one without a rule, counted in grams of a product kept in kilograms.
Three rounds and nine are answered with the same number of statements.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from uuid import UUID

import pytest
import time_machine
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.category import Category
from app.models.item import Item
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.stock_lot import StockLot
from app.models.storage_location import StorageLocation
from app.models.storage_type import StorageType
from app.models.user import User
from app.modules.warehouse.models import (
    Document,
    DocumentLine,
    DocumentStatus,
    WmsPickSession,
)
from tests.integration._query_count import read_todo
from tests.integration._shelf import post_on_shelf

from ._documents import confirm_document, create_document

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


@pytest.fixture
def org(h: ModuleTestHelper) -> Organization:
    return h.create_org(
        'Busy Floor Org',
        ['core', 'items', 'locations', 'categories', 'warehouse', 'approvals'],
    )


@pytest.fixture
def user(h: ModuleTestHelper, org: Organization) -> User:
    return h.create_user(org, email='floor@example.com')


@pytest.fixture
def headers(h: ModuleTestHelper, user: User) -> dict[str, str]:
    return h.get_auth_headers(user)


@pytest.fixture
def places(
    h: ModuleTestHelper, org: Organization, user: User
) -> dict[str, StorageLocation]:
    """A warehouse that receives in one step, and one that puts away afterwards."""
    storage_type: StorageType = h.create_storage_type(
        'Warehouse', 'WAREHOUSE', organization_id=org.id
    )
    return {
        key: h.create_storage_location(org, storage_type, user, name=key.title())
        for key in ('store', 'dock')
    }


def _place_in(
    h: ModuleTestHelper,
    org: Organization,
    user: User,
    parent: StorageLocation,
    name: str,
) -> StorageLocation:
    return h.create_storage_location(
        org, parent.storage_type, user, name=name, parent_id=parent.id
    )


def _draft_of_a_short_dispatch(
    db: Session,
    org: Organization,
    user: User,
    product: ProductTemplate,
    source: StorageLocation,
    number: str,
    batch: str | None,
) -> None:
    origin = Document(
        organization_id=org.id,
        type='OUT',
        number=f'OUT/{number}',
        status=DocumentStatus.COMPLETED.value,
        source_location_id=source.id,
        created_by=user.id,
    )
    db.add(origin)
    db.flush()
    draft = Document(
        organization_id=org.id,
        type='OUT',
        number=f'DRAFT-{number}',
        status=DocumentStatus.DRAFT.value,
        source_location_id=source.id,
        created_by=user.id,
        backorder_id=origin.id,
    )
    draft.lines.append(
        DocumentLine(
            line_number=1,
            product_template_id=product.id,
            name=product.name,
            quantity=Decimal('8'),
            expected_quantity=Decimal('8'),
            done_quantity=Decimal('0'),
            batch_number=batch,
        )
    )
    db.add(draft)
    db.commit()


def test_more_documents_cost_to_do_no_more_statements(
    client: TestClient,
    headers: dict[str, str],
    h: ModuleTestHelper,
    db_session: Session,
    async_engine_fixture: AsyncEngine,
    org: Organization,
    user: User,
    places: dict[str, StorageLocation],
) -> None:
    two_step = client.put(
        f'/api/v1/warehouse/putaway/receiving-modes/{places["dock"].id}',
        headers=headers,
        json={'two_step': True},
    )
    assert two_step.status_code == status.HTTP_200_OK, two_step.text

    kilogram, gram = h.get_uom('kg').id, h.get_uom('g').id

    def _round(number: int) -> None:
        product = h.create_template(
            org, name=f'Product {number}', sku=f'P-{number}', uom_id=kilogram
        )
        ruled = h.create_template(
            org, name=f'Ruled {number}', sku=f'R-{number}', uom_id=kilogram
        )
        category = Category(name=f'Kind {number}', organization_id=org.id)
        db_session.add(category)
        db_session.commit()
        zone = _place_in(h, org, user, places['store'], f'Zone {number}')
        shelf = _place_in(h, org, user, zone, f'Shelf {number}')
        rack = _place_in(h, org, user, places['dock'], f'Rack {number}')
        rule = client.post(
            '/api/v1/warehouse/putaway-rules',
            headers=headers,
            json={
                'category_id': str(category.id),
                'target_location_id': str(rack.id),
            },
        )
        assert rule.status_code == status.HTTP_201_CREATED, rule.text
        limit = client.post(
            '/api/v1/warehouse/putaway/capacity',
            headers=headers,
            json={
                'location_id': str(rack.id),
                'product_template_id': str(ruled.id),
                'max_quantity': '40',
            },
        )
        assert limit.status_code == status.HTTP_201_CREATED, limit.text
        partner = h.create_partner(org, user, name=f'Partner {number}', type='BOTH')
        record = post_on_shelf(client, headers, product, shelf.id, '50')
        line = {'product_template_id': str(product.id), 'expected_quantity': 5}
        for body in (
            {
                'type': 'IN',
                'target_location_id': str(shelf.id),
                'lines': [line],
            },
            {
                'type': 'OUT',
                'source_location_id': str(shelf.id),
                'lines': [{**line, 'item_id': record['id']}],
            },
        ):
            document = create_document(
                client, headers, {**body, 'partner_id': str(partner.id)}
            )
            confirm_document(client, headers, document['id'])
        # The dispatch, confirmed last, is being picked.
        picker = h.create_user(org, email=f'picker{number}@example.com')
        db_session.add(
            WmsPickSession(
                organization_id=org.id,
                document_id=UUID(document['id']),
                assigned_to=picker.id,
                status='active',
                started_at=datetime.now(UTC),
            )
        )
        db_session.commit()
        create_document(
            client,
            headers,
            {
                'type': 'IN',
                'partner_id': str(partner.id),
                'target_location_id': str(shelf.id),
                'lines': [line],
            },
        )
        db_session.add(
            StockLot(
                organization_id=org.id,
                product_template_id=product.id,
                name=f'LOT-{number}',
            )
        )
        for suffix, batch in (('a', None), ('b', f'LOT-{number}')):
            _draft_of_a_short_dispatch(
                db_session,
                org,
                user,
                product,
                zone,
                f'{number}{suffix}',
                batch,
            )
        received = client.post(
            '/api/v1/warehouse/documents/post',
            headers=headers,
            json={
                'type': 'IN',
                'partner_id': str(partner.id),
                'target_location_id': str(places['dock'].id),
                'lines': [
                    {
                        'product_template_id': str(one.id),
                        'expected_quantity': 500,
                        'uom_id': str(gram),
                    }
                    for one in (product, ruled)
                ],
            },
        )
        assert received.status_code == status.HTTP_201_CREATED, received.text
        db_session.execute(
            update(Item)
            .where(Item.template_id == ruled.id)
            .values(category_id=category.id)
        )
        db_session.commit()

    for number in range(3):
        _round(number)
    read_todo(client, headers, async_engine_fixture, date.today())
    three, first = read_todo(client, headers, async_engine_fixture, date.today())

    for number in range(3, 9):
        _round(number)
    nine, second = read_todo(client, headers, async_engine_fixture, date.today())

    for body, rounds in ((first, 3), (second, 9)):
        assert body['inbound']['total'] == rounds
        assert body['outbound']['total'] == rounds
        kinds = [item['kind'] for item in body['work_items']['items']]
        assert {kind: kinds.count(kind) for kind in set(kinds)} == {
            'putaway': 2 * rounds,
            'backorder': 2 * rounds,
            'draft': rounds,
            'receive': rounds,
            'ship': rounds,
        }
    tasks = second['work_items']['items']
    assert {item['place'] for item in tasks if item['place_source'] == 'rule'} == {
        f'Rack {number}' for number in range(9)
    }
    assert {item['stage_holder_name'] for item in tasks if item['kind'] == 'ship'} == {
        f'Picker{number}' for number in range(9)
    }
    covers = {
        item['stock_cover']
        for item in second['work_items']['items']
        if item['kind'] == 'backorder'
    }
    assert covers == {'full', 'none'}
    assert nine == three


@pytest.mark.parametrize(
    ('batches', 'covers'),
    [
        ((None, 'NOT-RECORDED'), ['full', 'full']),
        (('NOT-RECORDED', None), ['none', 'none']),
    ],
)
def test_a_batch_nobody_recorded_is_covered_as_the_older_draft_is(
    client: TestClient,
    headers: dict[str, str],
    h: ModuleTestHelper,
    db_session: Session,
    async_engine_fixture: AsyncEngine,
    org: Organization,
    user: User,
    places: dict[str, StorageLocation],
    frozen_clock: time_machine.Traveller,
    batches: tuple[str | None, str | None],
    covers: list[str],
) -> None:
    """Two drafts of one product, one naming no batch and one naming an unknown
    one, are answered together, by whichever was raised first."""
    product = h.create_template(org, name='Rice', sku='RICE')
    post_on_shelf(client, headers, product, places['store'].id, '50')
    for number, batch in enumerate(batches):
        # The held clock would tie the two, and either could be read as older.
        frozen_clock.shift(timedelta(seconds=1))
        _draft_of_a_short_dispatch(
            db_session, org, user, product, places['store'], str(number), batch
        )

    _, body = read_todo(client, headers, async_engine_fixture, date.today())

    by_number = {
        item['number']: item['stock_cover']
        for item in body['work_items']['items']
        if item['kind'] == 'backorder'
    }
    assert [by_number[f'DRAFT-{number}'] for number in (0, 1)] == covers
