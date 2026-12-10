"""A batch edit announces, checks and hooks what the single edit does.

``PATCH /items/bulk`` takes the same ``ItemUpdate`` as the single edit, so
both doors run the same before and after interceptors, check the category's
custom fields, and emit ``item.updated`` for every changed record. A bulk
move or quantity change therefore reaches webhooks and modules, and a value
the single edit refuses is refused in bulk too.
"""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any

import pytest
from fastapi import status
from sqlalchemy import select
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.core.context import ModuleContext
from app.core.events import event_bus
from app.core.interceptors import (
    InterceptorError,
    ItemInterceptor,
    interceptor_pipeline,
)
from app.core.public_api import core_api
from app.models.category import Category
from app.models.item import Item
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from tests import _db_hygiene as hygiene
from tests.integration._shelf import anchor_pending_records

pytestmark = pytest.mark.integration

BULK_URL = '/api/v1/items/bulk'
VETO = 'The asset is frozen by an audit'


@pytest.fixture(autouse=True)
def _release_my_subscriptions():
    """Leave the shared bus with only the listeners this test found."""
    before = hygiene.subscriptions(event_bus)
    yield
    hygiene.release_subscriptions(event_bus, hygiene.subscriptions(event_bus) - before)


def _record(
    db: Session,
    org_id: uuid.UUID,
    location: StorageLocation,
    name: str,
    *,
    category_id: uuid.UUID | None = None,
    meta_data: dict[str, Any] | None = None,
    uom_id: uuid.UUID | None = None,
    serial_number: str | None = None,
) -> Item:
    """A record on a card of its own organization, holding nothing."""
    card = ProductTemplate(organization_id=org_id, name=name)
    db.add(card)
    db.flush()
    item = Item(
        name=name,
        organization_id=org_id,
        storage_location_id=location.id,
        template_id=card.id,
        quantity=Decimal('0'),
        category_id=category_id,
        meta_data=meta_data or {},
        uom_id=uom_id,
        serial_number=serial_number,
    )
    db.add(item)
    anchor_pending_records(db)
    db.commit()
    db.refresh(item)
    return item


def _single(client: TestClient, headers: dict[str, str], item: Item, update: dict):
    return client.put(f'/api/v1/items/{item.id}', headers=headers, json=update)


def _bulk(client: TestClient, headers: dict[str, str], items: list[Item], update: dict):
    return client.patch(
        BULK_URL,
        headers=headers,
        json={'item_ids': [str(item.id) for item in items], 'update_data': update},
    )


def _delivered_item_updates() -> list[dict[str, Any]]:
    """What an ``item.updated`` subscriber receives, read while it is open.

    A webhook is one of these subscribers. The item is read in the handler,
    before the request's session closes; the test only keeps what the wire
    would carry.
    """
    delivered: list[dict[str, Any]] = []

    async def on_item_updated(payload: Any) -> None:
        delivered.append(
            {
                'item_id': str(payload.item.id),
                'changes': payload.changes,
                'user_id': payload.user_id,
            }
        )

    core_api.events.subscribe('item.updated', on_item_updated)
    return delivered


@pytest.fixture
def veto() -> Any:
    registered: list[ItemInterceptor] = []

    def _register(item_id: uuid.UUID) -> None:
        class _Veto(ItemInterceptor):
            priority = 1

            async def before_update(
                self,
                changed_id: uuid.UUID,
                changes: dict[str, Any],
                context: ModuleContext,
            ) -> dict[str, Any]:
                if changed_id == item_id:
                    raise InterceptorError(VETO, error_code='ASSET_FROZEN')
                return changes

        interceptor = _Veto()
        interceptor_pipeline.register_item_interceptor(interceptor)
        registered.append(interceptor)

    yield _register
    for interceptor in registered:
        interceptor_pipeline.unregister_item_interceptor(interceptor)


@pytest.fixture
def recorder() -> Any:
    class _Recorder(ItemInterceptor):
        priority = 1

        def __init__(self) -> None:
            self.before: list[uuid.UUID] = []
            self.after: list[uuid.UUID] = []

        async def before_update(
            self, item_id: uuid.UUID, changes: dict[str, Any], context: ModuleContext
        ) -> dict[str, Any]:
            self.before.append(item_id)
            return changes

        async def after_update(
            self, item_id: uuid.UUID, changes: dict[str, Any], context: ModuleContext
        ) -> None:
            self.after.append(item_id)

    interceptor = _Recorder()
    interceptor_pipeline.register_item_interceptor(interceptor)
    yield interceptor
    interceptor_pipeline.unregister_item_interceptor(interceptor)


def test_the_same_change_announces_itself_once_each_way(
    client: TestClient,
    auth_headers: dict[str, str],
    db_session: Session,
    test_household,
    test_storage_location: StorageLocation,
    test_user,
) -> None:
    """One edit by hand and one in a batch send the same update event."""
    by_hand = _record(db_session, test_household.id, test_storage_location, 'Rice')
    in_batch = _record(db_session, test_household.id, test_storage_location, 'Lentils')
    delivered = _delivered_item_updates()

    single = _single(client, auth_headers, by_hand, {'brand': 'Acme'})
    batch = _bulk(client, auth_headers, [in_batch], {'brand': 'Acme'})

    assert single.status_code == status.HTTP_200_OK, single.text
    assert batch.status_code == status.HTTP_200_OK, batch.text
    assert [event['item_id'] for event in delivered] == [
        str(by_hand.id),
        str(in_batch.id),
    ]
    assert [event['changes'] for event in delivered] == [
        {'brand': 'Acme'},
        {'brand': 'Acme'},
    ]
    assert [event['user_id'] for event in delivered] == [
        str(test_user.id),
        str(test_user.id),
    ]


def test_a_bulk_edit_refuses_the_custom_field_the_single_edit_refuses(
    client: TestClient,
    auth_headers: dict[str, str],
    db_session: Session,
    test_household,
    test_storage_location: StorageLocation,
) -> None:
    """A value outside the category's choices is refused by both doors."""
    category = Category(
        name='Fasteners',
        organization_id=test_household.id,
        field_definitions=[
            {
                'key': 'thread_size',
                'label': 'Thread size',
                'type': 'select',
                'options': ['M6', 'M8'],
                'required': True,
            }
        ],
    )
    db_session.add(category)
    db_session.commit()
    by_hand = _record(
        db_session,
        test_household.id,
        test_storage_location,
        'Bolt',
        category_id=category.id,
        meta_data={'thread_size': 'M6'},
    )
    in_batch = _record(
        db_session,
        test_household.id,
        test_storage_location,
        'Nut',
        category_id=category.id,
        meta_data={'thread_size': 'M6'},
    )

    single = _single(client, auth_headers, by_hand, {'metadata': {'thread_size': 'M9'}})
    batch = _bulk(client, auth_headers, [in_batch], {'metadata': {'thread_size': 'M9'}})

    assert single.status_code == status.HTTP_400_BAD_REQUEST, single.text
    assert batch.status_code == status.HTTP_400_BAD_REQUEST, batch.text
    assert single.json() == batch.json()
    db_session.expire_all()
    assert db_session.get(Item, by_hand.id).meta_data == {'thread_size': 'M6'}
    assert db_session.get(Item, in_batch.id).meta_data == {'thread_size': 'M6'}


def test_a_bulk_edit_runs_the_update_hooks_a_single_edit_runs(
    client: TestClient,
    auth_headers: dict[str, str],
    db_session: Session,
    test_household,
    test_storage_location: StorageLocation,
    recorder: Any,
) -> None:
    """Both hooks fire once per record, with the record they are about."""
    first = _record(db_session, test_household.id, test_storage_location, 'Rice')
    second = _record(db_session, test_household.id, test_storage_location, 'Lentils')

    response = _bulk(client, auth_headers, [first, second], {'brand': 'Acme'})

    assert response.status_code == status.HTTP_200_OK, response.text
    assert recorder.before == [first.id, second.id]
    assert recorder.after == [first.id, second.id]


def test_a_bulk_edit_is_refused_by_the_hook_that_refuses_the_single_edit(
    client: TestClient,
    auth_headers: dict[str, str],
    db_session: Session,
    test_household,
    test_storage_location: StorageLocation,
    veto: Any,
) -> None:
    """A module's veto answers the batch, and nothing is written."""
    frozen = _record(db_session, test_household.id, test_storage_location, 'Drill')
    other = _record(db_session, test_household.id, test_storage_location, 'Saw')
    veto(frozen.id)

    single = _single(client, auth_headers, frozen, {'brand': 'Acme'})
    batch = _bulk(client, auth_headers, [frozen, other], {'brand': 'Acme'})

    assert single.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT, single.text
    assert batch.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT, batch.text
    assert single.json() == batch.json()
    assert VETO in batch.text
    db_session.expire_all()
    assert db_session.get(Item, frozen.id).brand is None
    assert db_session.get(Item, other.id).brand is None


def test_a_bulk_quantity_change_announces_each_record(
    client: TestClient,
    auth_headers: dict[str, str],
    db_session: Session,
    test_household,
    test_storage_location: StorageLocation,
) -> None:
    """A quantity typed into the batch is announced for every record it moved."""
    first = _record(db_session, test_household.id, test_storage_location, 'Rice')
    second = _record(db_session, test_household.id, test_storage_location, 'Lentils')
    delivered = _delivered_item_updates()

    response = _bulk(client, auth_headers, [first, second], {'quantity': 4})

    assert response.status_code == status.HTTP_200_OK, response.text
    assert response.json()['updated'] == 2
    assert {event['item_id'] for event in delivered} == {
        str(first.id),
        str(second.id),
    }
    assert all(float(event['changes']['quantity']) == 4 for event in delivered)


def test_a_webhook_subscribed_to_item_updated_receives_a_bulk_move(
    client: TestClient,
    auth_headers: dict[str, str],
    db_session: Session,
    test_household,
    test_storage_location: StorageLocation,
) -> None:
    """A shelf change on many records announces each one, with the new shelf."""
    target = StorageLocation(
        name='Target shelf',
        organization_id=test_household.id,
        created_by=test_storage_location.created_by,
    )
    db_session.add(target)
    db_session.commit()
    first = _record(db_session, test_household.id, test_storage_location, 'Rice')
    second = _record(db_session, test_household.id, test_storage_location, 'Lentils')
    delivered = _delivered_item_updates()

    response = client.patch(
        BULK_URL,
        headers=auth_headers,
        json={
            'item_ids': [str(first.id), str(second.id)],
            'update_data': {'location_id': str(target.id)},
        },
    )

    assert response.status_code == status.HTTP_200_OK, response.text
    assert response.json()['updated'] == 2
    assert {event['item_id'] for event in delivered} == {
        str(first.id),
        str(second.id),
    }
    assert all(
        str(event['changes']['storage_location_id']) == str(target.id)
        for event in delivered
    )


def _uom(db: Session, symbol: str) -> Uom:
    uom = db.scalars(select(Uom).where(Uom.symbol == symbol)).first()
    assert uom is not None, f"'{symbol}' is not in the seeded catalogue"
    return uom


@pytest.mark.parametrize(
    ('symbol', 'quantity'),
    [
        # A counted unit takes whole pieces; a measured unit takes three
        # places. The second pair reaches the gate only as the number the
        # caller typed, before the schema rounds 1.1234 to 1.123.
        ('pcs', 2.5),
        ('kg', 1.1234),
    ],
)
def test_a_bulk_quantity_the_single_edit_refuses_is_refused(
    client: TestClient,
    auth_headers: dict[str, str],
    db_session: Session,
    test_household,
    test_storage_location: StorageLocation,
    symbol: str,
    quantity: float,
) -> None:
    """Both doors measure the number the caller typed against the unit."""
    unit = _uom(db_session, symbol)
    by_hand = _record(
        db_session,
        test_household.id,
        test_storage_location,
        f'By hand {symbol}',
        uom_id=unit.id,
    )
    in_batch = _record(
        db_session,
        test_household.id,
        test_storage_location,
        f'In batch {symbol}',
        uom_id=unit.id,
    )

    single = _single(client, auth_headers, by_hand, {'quantity': quantity})
    batch = _bulk(client, auth_headers, [in_batch], {'quantity': quantity})

    assert single.status_code == status.HTTP_400_BAD_REQUEST, single.text
    assert batch.status_code == status.HTTP_400_BAD_REQUEST, batch.text
    assert single.json() == batch.json()
    db_session.expire_all()
    assert db_session.get(Item, by_hand.id).quantity == Decimal('0')
    assert db_session.get(Item, in_batch.id).quantity == Decimal('0')


def test_a_bulk_edit_refuses_a_taken_serial_like_the_single_edit(
    client: TestClient,
    auth_headers: dict[str, str],
    db_session: Session,
    test_household,
    test_storage_location: StorageLocation,
) -> None:
    """A batch of one answers a taken serial with the single edit's refusal."""
    taken = _record(
        db_session,
        test_household.id,
        test_storage_location,
        'Taken serial',
        serial_number='SN-TAKEN-1',
    )
    by_hand = _record(db_session, test_household.id, test_storage_location, 'By hand')
    in_batch = _record(db_session, test_household.id, test_storage_location, 'In batch')

    single = _single(
        client, auth_headers, by_hand, {'serial_number': taken.serial_number}
    )
    batch = _bulk(
        client, auth_headers, [in_batch], {'serial_number': taken.serial_number}
    )

    assert single.status_code == status.HTTP_400_BAD_REQUEST, single.text
    assert batch.status_code == status.HTTP_400_BAD_REQUEST, batch.text
    assert single.json() == batch.json()
    db_session.expire_all()
    assert db_session.get(Item, by_hand.id).serial_number is None
    assert db_session.get(Item, in_batch.id).serial_number is None


def test_a_bulk_edit_refuses_to_share_one_serial_between_records(
    client: TestClient,
    auth_headers: dict[str, str],
    db_session: Session,
    test_household,
    test_storage_location: StorageLocation,
) -> None:
    """One serial names one live record, so a batch of many refuses it."""
    first = _record(db_session, test_household.id, test_storage_location, 'First')
    second = _record(db_session, test_household.id, test_storage_location, 'Second')
    serial = 'SN-SHARED-1'

    response = _bulk(client, auth_headers, [first, second], {'serial_number': serial})

    assert response.status_code == status.HTTP_400_BAD_REQUEST, response.text
    assert f'One serial number cannot name 2 records: {serial}' in response.text
    db_session.expire_all()
    assert db_session.get(Item, first.id).serial_number is None
    assert db_session.get(Item, second.id).serial_number is None


def test_a_bulk_edit_sets_a_free_serial_on_one_record(
    client: TestClient,
    auth_headers: dict[str, str],
    db_session: Session,
    test_household,
    test_storage_location: StorageLocation,
) -> None:
    """The guard refuses contradictions, not the operation itself."""
    target = _record(db_session, test_household.id, test_storage_location, 'Target')

    response = _bulk(client, auth_headers, [target], {'serial_number': 'SN-FREE-1'})

    assert response.status_code == status.HTTP_200_OK, response.text
    assert response.json()['updated'] == 1
    db_session.expire_all()
    assert db_session.get(Item, target.id).serial_number == 'SN-FREE-1'


def test_a_bulk_edit_records_the_module_namespace_it_adds(
    client: TestClient,
    auth_headers: dict[str, str],
    db_session: Session,
    test_household,
    test_storage_location: StorageLocation,
) -> None:
    """A namespace added through the batch stamps the owner as a single edit does."""
    by_hand = _record(db_session, test_household.id, test_storage_location, 'Single')
    in_batch = _record(db_session, test_household.id, test_storage_location, 'Bulk')

    single = _single(
        client,
        auth_headers,
        by_hand,
        {'metadata': {'equipment': {'asset_tag': 'IT-BY-HAND'}}},
    )
    batch = _bulk(
        client,
        auth_headers,
        [in_batch],
        {'metadata': {'equipment': {'asset_tag': 'IT-IN-BATCH'}}},
    )

    assert single.status_code == status.HTTP_200_OK, single.text
    assert batch.status_code == status.HTTP_200_OK, batch.text
    db_session.expire_all()
    assert db_session.get(Item, by_hand.id).module_name == 'equipment'
    assert db_session.get(Item, in_batch.id).module_name == 'equipment'
