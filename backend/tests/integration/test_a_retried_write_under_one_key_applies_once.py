"""A write sent again under its ``Idempotency-Key`` applies once.

A phone on a weak connection loses the answer to a scan or a save and sends
the request again. Under the key the client sent with the first, the second
gets the first answer and writes nothing. The key is the client's: two
identical requests under two keys are two writes, the same key with another
request is refused, and a key is forgotten after a day.
"""

import uuid
from datetime import timedelta
from decimal import Decimal
from typing import Any

import pytest
import time_machine
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.core.idempotency import KEPT_FOR
from app.core.testing import auth_headers_for
from app.models.idempotency_key import IdempotencyKey
from app.models.item import Item
from app.models.stock_move import StockMove
from app.models.storage_location import StorageLocation
from app.models.user import User

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


def _keyed(headers: dict[str, str], key: str) -> dict[str, str]:
    return {**headers, 'Idempotency-Key': key}


def _create(
    client: TestClient,
    headers: dict[str, str],
    shelf: StorageLocation,
    *,
    quantity: int = 5,
    name: str | None = None,
) -> Any:
    return client.post(
        '/api/v1/items',
        headers=headers,
        json={
            'name': name or f'Cable {uuid.uuid4().hex[:6]}',
            'quantity': quantity,
            'location_id': str(shelf.id),
        },
    )


def _quantity(db: Session, item_id: str) -> Decimal:
    db.expire_all()
    item = db.get(Item, uuid.UUID(item_id))
    assert item is not None
    return item.quantity


def _consume(
    client: TestClient, headers: dict[str, str], item_id: str, quantity: int = 1
) -> Any:
    return client.patch(
        f'/api/v1/items/{item_id}/consume',
        headers=headers,
        json={'quantity': quantity},
    )


def _moves_off(db: Session, shelf: StorageLocation) -> int:
    db.expire_all()
    return db.scalar(
        select(func.count())
        .select_from(StockMove)
        .where(StockMove.from_location_id == shelf.id)
    )


class TestTheSameRequestUnderOneKeyAppliesOnce:
    def test_a_create_sent_twice_makes_one_record_and_one_answer(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_storage_location: StorageLocation,
    ) -> None:
        headers = _keyed(auth_headers, uuid.uuid4().hex)
        name = f'Cable {uuid.uuid4().hex[:6]}'

        first = _create(client, headers, test_storage_location, name=name)
        second = _create(client, headers, test_storage_location, name=name)

        assert first.status_code == 201, first.text
        assert second.status_code == 201, second.text
        assert second.json() == first.json()
        records = db_session.scalars(select(Item).where(Item.name == name)).all()
        assert [str(r.id) for r in records] == [first.json()['id']]

    def test_a_consume_sent_twice_takes_the_stock_once(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_storage_location: StorageLocation,
    ) -> None:
        item_id = _create(client, auth_headers, test_storage_location).json()['id']
        headers = _keyed(auth_headers, uuid.uuid4().hex)

        first = _consume(client, headers, item_id)
        second = _consume(client, headers, item_id)

        assert first.status_code == 200, first.text
        assert second.json() == first.json()
        assert _quantity(db_session, item_id) == Decimal('4')
        assert _moves_off(db_session, test_storage_location) == 1

    def test_a_quantity_change_sent_twice_is_answered_alike(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_storage_location: StorageLocation,
    ) -> None:
        """Holds both ways: the figure is absolute, so a second send lands on it too."""
        item_id = _create(client, auth_headers, test_storage_location).json()['id']
        headers = _keyed(auth_headers, uuid.uuid4().hex)
        url = f'/api/v1/items/{item_id}/quantity'

        first = client.patch(url, headers=headers, json={'quantity': 6})
        second = client.patch(url, headers=headers, json={'quantity': 6})

        assert first.status_code == 200, first.text
        assert second.json() == first.json()
        assert _quantity(db_session, item_id) == Decimal('6')

    def test_an_add_sent_twice_raises_the_record_once(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_storage_location: StorageLocation,
    ) -> None:
        item_id = _create(client, auth_headers, test_storage_location).json()['id']
        headers = _keyed(auth_headers, uuid.uuid4().hex)
        url = f'/api/v1/items/{item_id}/add'

        first = client.patch(url, headers=headers, json={'quantity': 1})
        second = client.patch(url, headers=headers, json={'quantity': 1})

        assert first.status_code == 200, first.text
        assert second.json() == first.json()
        assert _quantity(db_session, item_id) == Decimal('6')


class TestTwoKeysAreTwoWrites:
    def test_identical_consumes_under_two_keys_both_apply(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_storage_location: StorageLocation,
    ) -> None:
        item_id = _create(client, auth_headers, test_storage_location).json()['id']

        for _ in range(2):
            answer = _consume(client, _keyed(auth_headers, uuid.uuid4().hex), item_id)
            assert answer.status_code == 200, answer.text

        assert _quantity(db_session, item_id) == Decimal('3')

    def test_without_a_key_every_request_applies(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_storage_location: StorageLocation,
    ) -> None:
        item_id = _create(client, auth_headers, test_storage_location).json()['id']

        _consume(client, auth_headers, item_id)
        _consume(client, auth_headers, item_id)

        assert _quantity(db_session, item_id) == Decimal('3')
        assert db_session.scalar(select(func.count()).select_from(IdempotencyKey)) == 0


class TestAKeyNamesOneRequest:
    def test_the_same_key_with_another_body_is_refused(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_storage_location: StorageLocation,
    ) -> None:
        item_id = _create(client, auth_headers, test_storage_location).json()['id']
        headers = _keyed(auth_headers, uuid.uuid4().hex)
        _consume(client, headers, item_id, quantity=1)

        refused = _consume(client, headers, item_id, quantity=2)

        assert refused.status_code == 422, refused.text
        assert refused.json()['detail']['code'] == 'IDEMPOTENCY_KEY_REUSED'
        assert _quantity(db_session, item_id) == Decimal('4')

    def test_the_same_key_from_another_user_is_refused(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        auth_headers_user2: dict[str, str],
        db_session: Session,
        test_storage_location: StorageLocation,
    ) -> None:
        """A colleague in the same organization cannot read another's answer."""
        item_id = _create(client, auth_headers, test_storage_location).json()['id']
        key = uuid.uuid4().hex
        _consume(client, _keyed(auth_headers, key), item_id)

        refused = _consume(client, _keyed(auth_headers_user2, key), item_id)

        assert refused.status_code == 422, refused.text
        assert _quantity(db_session, item_id) == Decimal('4')

    def test_a_refused_write_keeps_nothing_and_its_retry_runs(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_storage_location: StorageLocation,
    ) -> None:
        item_id = _create(
            client, auth_headers, test_storage_location, quantity=1
        ).json()['id']
        headers = _keyed(auth_headers, uuid.uuid4().hex)
        url = f'/api/v1/items/{item_id}/discard'
        body = {'quantity': 2, 'reason': 'DISPOSED'}

        refused = client.patch(url, headers=headers, json=body)
        again = client.patch(url, headers=headers, json=body)

        assert refused.status_code == 400, refused.text
        assert again.status_code == 400, again.text
        assert db_session.scalar(select(func.count()).select_from(IdempotencyKey)) == 0

    def test_a_key_past_its_day_is_forgotten(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_storage_location: StorageLocation,
        test_user: User,
        frozen_clock: time_machine.Traveller,
    ) -> None:
        item_id = _create(client, auth_headers, test_storage_location).json()['id']
        key = uuid.uuid4().hex
        _consume(client, _keyed(auth_headers, key), item_id)
        frozen_clock.shift(KEPT_FOR + timedelta(minutes=1))
        # The sign-in of a day ago has expired with the key.
        signed_in = auth_headers_for(test_user)

        answer = _consume(client, _keyed(signed_in, key), item_id)

        assert answer.status_code == 200, answer.text
        assert _quantity(db_session, item_id) == Decimal('3')


class TestOpeningOneOfSeveralUnitsUnderOneKey:
    def test_a_retry_returns_the_opened_record_and_a_new_key_opens_another(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_storage_location: StorageLocation,
    ) -> None:
        original = _create(client, auth_headers, test_storage_location, quantity=3)
        item_id = original.json()['id']
        url = f'/api/v1/items/{item_id}/use-partially'
        headers = _keyed(auth_headers, uuid.uuid4().hex)

        first = client.post(url, headers=headers, json={'left': '0.75'})
        second = client.post(url, headers=headers, json={'left': '0.75'})

        assert first.status_code == 200, first.text
        assert second.json()['id'] == first.json()['id'] != item_id
        assert second.json() == first.json()
        assert _quantity(db_session, item_id) == Decimal('2')
        assert _moves_off(db_session, test_storage_location) == 1

        another = client.post(
            url, headers=_keyed(auth_headers, uuid.uuid4().hex), json={'left': '0.75'}
        )

        assert another.status_code == 200, another.text
        assert another.json()['id'] not in (item_id, first.json()['id'])
        assert _quantity(db_session, item_id) == Decimal('1')
        assert _moves_off(db_session, test_storage_location) == 2


def _assign(
    client: TestClient,
    headers: dict[str, str],
    code: str,
    shelf: StorageLocation,
    name: str,
) -> Any:
    return client.post(
        f'/api/v1/labels/scan/{code}/assign',
        headers=headers,
        json={'name': name, 'quantity': 2, 'location_id': str(shelf.id)},
    )


class TestAProductAddedFromAScanUnderOneKey:
    def test_a_barcode_sent_twice_counts_its_units_once(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_storage_location: StorageLocation,
    ) -> None:
        code = f'76{uuid.uuid4().int % 10**11:011d}'
        name = f'Cable {uuid.uuid4().hex[:6]}'
        headers = _keyed(auth_headers, uuid.uuid4().hex)

        first = _assign(client, headers, code, test_storage_location, name)
        second = _assign(client, headers, code, test_storage_location, name)

        assert first.status_code == 200, first.text
        assert second.status_code == 200, second.text
        assert second.json() == first.json()
        assert _quantity(db_session, first.json()['id']) == Decimal('2')

        another = _assign(
            client,
            _keyed(auth_headers, uuid.uuid4().hex),
            code,
            test_storage_location,
            name,
        )

        assert another.status_code == 200, another.text
        assert another.json()['id'] == first.json()['id']
        assert _quantity(db_session, first.json()['id']) == Decimal('4')

    def test_a_blank_label_sent_twice_is_answered_with_its_record(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        test_storage_location: StorageLocation,
    ) -> None:
        pool = client.post(
            '/api/v1/labels/pool/generate', headers=auth_headers, json={'count': 1}
        )
        code = pool.json()[0]['short_code']
        name = f'Cable {uuid.uuid4().hex[:6]}'
        headers = _keyed(auth_headers, uuid.uuid4().hex)

        first = _assign(client, headers, code, test_storage_location, name)
        second = _assign(client, headers, code, test_storage_location, name)

        assert first.status_code == 200, first.text
        assert second.status_code == 200, second.text
        assert second.json() == first.json()
        records = db_session.scalars(select(Item).where(Item.name == name)).all()
        assert [str(r.id) for r in records] == [first.json()['id']]
