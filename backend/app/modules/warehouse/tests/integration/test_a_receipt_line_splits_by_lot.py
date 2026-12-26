"""One receipt line can arrive as several lots, and a lot keeps one date.

While a delivery is received the line keeps the whole count and records which
part of it is which lot; posting writes one line per lot, and each lot reaches
stock with its own date. A lot already on record that arrives with another
date is asked about at every door, and the chosen date is written on the lot
and in the audit log.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any, cast

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.audit_log import AuditLog
from app.models.item import Item
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.stock_lot import StockLot
from app.models.storage_location import StorageLocation
from app.modules.warehouse.tests.integration._documents import (
    AS_SCANNED,
    ask_to_complete,
)
from app.modules.warehouse.tests.integration.test_receiving_asks_lot_and_expiry import (
    _confirmed_receipt,
    _scan,
    _short_receive,
    _start_session,
)

pytestmark = pytest.mark.integration

MARCH = '2020-03-31'
MAY = '2020-05-31'


@pytest.fixture
def fefo_template(
    db_session: Session, doc_template: ProductTemplate
) -> ProductTemplate:
    doc_template.removal_strategy = 'FEFO'
    db_session.commit()
    return doc_template


class _Receiving:
    """A confirmed receipt of one line, with a session open on it."""

    def __init__(
        self,
        client: TestClient,
        headers: dict[str, str],
        location: StorageLocation,
        partner: Partner,
        template: ProductTemplate,
        quantity: int,
    ) -> None:
        self.client = client
        self.headers = headers
        self.template = template
        self.doc_id = _confirmed_receipt(
            client, headers, location, partner, template, quantity=quantity
        )
        self.session_id = _start_session(client, headers, self.doc_id)

    def scan(self, quantity: int, **extra: Any) -> dict[str, Any]:
        return _scan(
            self.client,
            self.headers,
            self.doc_id,
            self.session_id,
            self.template,
            quantity=str(quantity),
            **extra,
        )

    def count(self, quantity: int, **extra: Any) -> dict[str, Any]:
        return _short_receive(
            self.client,
            self.headers,
            self.doc_id,
            self.session_id,
            self.line()['id'],
            quantity,
            **extra,
        )

    def line(self) -> dict[str, Any]:
        session = self.client.get(
            f'/api/v1/warehouse/documents/{self.doc_id}/receiving/{self.session_id}',
            headers=self.headers,
        ).json()
        return cast(dict[str, Any], session['lines'][0])

    def parts(self) -> list[tuple[str | None, str | None, float]]:
        return [
            (part['batch_number'], part['expiry_date'], float(part['quantity']))
            for part in self.line()['parts']
        ]

    def complete(self) -> Any:
        return ask_to_complete(self.client, self.headers, self.doc_id, AS_SCANNED)

    def document_lines(self) -> list[dict[str, Any]]:
        resp = self.client.get(
            f'/api/v1/warehouse/documents/{self.doc_id}', headers=self.headers
        )
        assert resp.status_code == status.HTTP_200_OK, resp.text
        return cast(list[dict[str, Any]], resp.json()['lines'])


@pytest.fixture
def receiving(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_target_location: StorageLocation,
    doc_partner: Partner,
    fefo_template: ProductTemplate,
) -> Any:
    def open_(quantity: int = 10) -> _Receiving:
        return _Receiving(
            client,
            doc_auth_headers,
            doc_target_location,
            doc_partner,
            fefo_template,
            quantity,
        )

    return open_


def _stock(db: Session, template: ProductTemplate) -> list[tuple[str, str, str, str]]:
    """What stock holds of the product: lot, record's date, lot's date, amount."""
    db.expire_all()
    rows = db.execute(
        select(StockLot.name, Item.expiry_date, StockLot.expiry_date, Item.quantity)
        .join(StockLot, StockLot.id == Item.lot_id)
        .where(Item.template_id == template.id, Item.quantity > 0)
    ).all()
    return sorted(
        (name, str(own), str(lot), f'{quantity.normalize():f}')
        for name, own, lot, quantity in rows
    )


def _choices_logged(db: Session) -> list[dict[str, Any]]:
    db.expire_all()
    return [
        cast(dict[str, Any], row.snapshot)
        for row in db.scalars(
            select(AuditLog).where(AuditLog.reason == 'lot_expiry_chosen')
        )
    ]


def _post(
    client: TestClient,
    headers: dict[str, str],
    location: StorageLocation,
    partner: Partner,
    template: ProductTemplate,
    *lines: dict[str, Any],
) -> Any:
    """The desk receive form's one press."""
    return client.post(
        '/api/v1/warehouse/documents/post',
        headers=headers,
        json={
            'type': 'IN',
            'partner_id': str(partner.id),
            'target_location_id': str(location.id),
            'lines': [
                {'product_template_id': str(template.id), **line} for line in lines
            ],
        },
    )


class TestALineArrivesInSeveralLots:
    def test_a_count_stated_lot_by_lot_reaches_stock_as_those_lots(
        self,
        receiving: Any,
        db_session: Session,
        fefo_template: ProductTemplate,
    ) -> None:
        delivery = receiving(40)

        answer = delivery.count(
            40,
            parts=[
                {'batch_number': 'A', 'expiry_date': MARCH, 'quantity': 25},
                {'batch_number': 'B', 'expiry_date': MAY, 'quantity': 15},
            ],
        )
        assert answer['status'] == 'short_receive_confirmed', answer
        assert delivery.parts() == [('A', MARCH, 25.0), ('B', MAY, 15.0)]
        complete = delivery.complete()
        assert complete.status_code == status.HTTP_200_OK, complete.text

        assert _stock(db_session, fefo_template) == [
            ('A', MARCH, MARCH, '25'),
            ('B', MAY, MAY, '15'),
        ]
        assert [
            (ln['batch_number'], Decimal(ln['expected_quantity']))
            for ln in delivery.document_lines()
        ] == [('A', Decimal('25')), ('B', Decimal('15'))]

    def test_lots_that_do_not_add_up_to_the_count_are_refused(
        self, receiving: Any
    ) -> None:
        delivery = receiving()

        resp = delivery.client.post(
            f'/api/v1/warehouse/documents/{delivery.doc_id}/receiving/'
            f'{delivery.session_id}/short-receive',
            headers=delivery.headers,
            json={
                'line_id': delivery.line()['id'],
                'received_quantity': 10,
                'parts': [{'batch_number': 'A', 'expiry_date': MARCH, 'quantity': 4}],
            },
        )

        assert resp.status_code == status.HTTP_400_BAD_REQUEST, resp.text
        assert delivery.line()['received_quantity'] == 0

    def test_a_short_delivery_of_two_lots_owes_the_rest_of_their_sum(
        self,
        receiving: Any,
        db_session: Session,
        fefo_template: ProductTemplate,
    ) -> None:
        delivery = receiving(10)
        delivery.count(
            7,
            parts=[
                {'batch_number': 'A', 'expiry_date': MARCH, 'quantity': 4},
                {'batch_number': 'B', 'expiry_date': MAY, 'quantity': 3},
            ],
        )

        complete = delivery.complete()
        assert complete.status_code == status.HTTP_200_OK, complete.text

        lines = delivery.document_lines()
        assert [
            (Decimal(ln['expected_quantity']), Decimal(ln['done_quantity']))
            for ln in lines
        ] == [(Decimal('7'), Decimal('4')), (Decimal('3'), Decimal('3'))]
        assert lines[0]['discrepancy_code'] == 'SHORTAGE'
        backorder = delivery.client.get(
            f'/api/v1/warehouse/documents/{complete.json()["generated_backorder_id"]}',
            headers=delivery.headers,
        ).json()
        assert [Decimal(ln['expected_quantity']) for ln in backorder['lines']] == [
            Decimal('3')
        ]

    def test_a_surplus_is_weighed_on_the_sum_of_the_lots(self, receiving: Any) -> None:
        """Neither lot alone passes the five expected; together they do."""
        delivery = receiving(5)
        delivery.scan(3, batch_number='A', expiry_date=MARCH)

        resp = delivery.client.post(
            f'/api/v1/warehouse/documents/{delivery.doc_id}/receiving/'
            f'{delivery.session_id}/scan',
            headers=delivery.headers,
            json={
                'barcode': delivery.template.barcode,
                'quantity': '3',
                'batch_number': 'B',
                'expiry_date': MAY,
            },
        )

        assert resp.status_code == status.HTTP_409_CONFLICT, resp.text
        assert resp.json()['detail']['code'] == 'SURPLUS_NEEDS_CONFIRMATION'
        assert delivery.parts() == [('A', MARCH, 3.0)]

    def test_the_desk_form_posts_two_lots_of_one_product(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_target_location: StorageLocation,
        doc_partner: Partner,
        fefo_template: ProductTemplate,
        db_session: Session,
    ) -> None:
        """The form sends one line per lot; this holds with or without the
        phone's split, and pins that the desk's lots stay apart."""
        resp = _post(
            client,
            doc_auth_headers,
            doc_target_location,
            doc_partner,
            fefo_template,
            {'expected_quantity': 25, 'batch_number': 'A', 'expiry_date': MARCH},
            {'expected_quantity': 15, 'batch_number': 'B', 'expiry_date': MAY},
        )

        assert resp.status_code == status.HTTP_201_CREATED, resp.text
        assert _stock(db_session, fefo_template) == [
            ('A', MARCH, MARCH, '25'),
            ('B', MAY, MAY, '15'),
        ]


class TestAScanWithAnotherLotOpensAPart:
    def test_another_lot_is_not_added_to_the_first(
        self,
        receiving: Any,
        db_session: Session,
        fefo_template: ProductTemplate,
    ) -> None:
        delivery = receiving(10)

        delivery.scan(4, batch_number='A', expiry_date=MARCH)
        delivery.scan(6, batch_number='B', expiry_date=MAY)

        assert delivery.parts() == [('A', MARCH, 4.0), ('B', MAY, 6.0)]
        assert delivery.complete().status_code == status.HTTP_200_OK
        assert _stock(db_session, fefo_template) == [
            ('A', MARCH, MARCH, '4'),
            ('B', MAY, MAY, '6'),
        ]

    def test_another_date_without_a_lot_is_a_part_too(self, receiving: Any) -> None:
        delivery = receiving()

        delivery.scan(2, expiry_date=MARCH)
        delivery.scan(3, expiry_date=MAY)

        assert delivery.parts() == [(None, MARCH, 2.0), (None, MAY, 3.0)]

    def test_a_scan_that_says_nothing_is_more_of_the_lot_scanned_last(
        self, receiving: Any
    ) -> None:
        delivery = receiving()
        delivery.scan(2, batch_number='A', expiry_date=MARCH)
        delivery.scan(2, batch_number='B', expiry_date=MAY)
        delivery.scan(1, batch_number='A', expiry_date=MARCH)

        delivery.scan(1)

        assert delivery.parts() == [('B', MAY, 2.0), ('A', MARCH, 4.0)]

    def test_a_new_lot_of_a_dated_product_is_asked_for_its_own_date(
        self, receiving: Any
    ) -> None:
        delivery = receiving()
        delivery.scan(2, batch_number='A', expiry_date=MARCH)

        answer = delivery.scan(2, batch_number='B')

        assert answer['status'] == 'needs_lot_expiry'
        assert delivery.parts() == [('A', MARCH, 2.0)]

    def test_undo_forgets_the_lots_with_the_count(self, receiving: Any) -> None:
        delivery = receiving()
        delivery.scan(2, batch_number='A', expiry_date=MARCH)
        delivery.scan(2, batch_number='B', expiry_date=MAY)

        undone = delivery.client.post(
            f'/api/v1/warehouse/documents/{delivery.doc_id}/receiving/'
            f'{delivery.session_id}/undo?line_id={delivery.line()["id"]}',
            headers=delivery.headers,
        )
        assert undone.status_code == status.HTTP_200_OK, undone.text
        delivery.scan(3, batch_number='C', expiry_date=MAY)

        assert delivery.parts() == [('C', MAY, 3.0)]

    def test_held_goods_on_a_line_of_two_lots_are_refused(self, receiving: Any) -> None:
        delivery = receiving()
        delivery.scan(2, batch_number='A', expiry_date=MARCH)
        delivery.scan(2, batch_number='B', expiry_date=MAY)

        resp = delivery.client.post(
            f'/api/v1/warehouse/documents/{delivery.doc_id}/receiving/'
            f'{delivery.session_id}/short-receive',
            headers=delivery.headers,
            json={
                'line_id': delivery.line()['id'],
                'received_quantity': 4,
                'held_quantity': 1,
                'discrepancy_code': 'DAMAGE',
            },
        )

        assert resp.status_code == status.HTTP_400_BAD_REQUEST, resp.text


class TestALotNamedForTheWholeCount:
    """``whole_count``: one lot and date are stated over the line's total."""

    @pytest.fixture
    def undated(
        self, receiving: Any, db_session: Session, fefo_template: ProductTemplate
    ) -> _Receiving:
        """A delivery of 4 with one piece scanned under no lot and no date."""
        fefo_template.removal_strategy = 'FIFO'
        db_session.commit()
        delivery = cast(_Receiving, receiving(4))
        assert delivery.scan(1)['status'] == 'received'
        return delivery

    def test_the_piece_scanned_before_reaches_stock_under_the_lot(
        self,
        undated: _Receiving,
        db_session: Session,
        fefo_template: ProductTemplate,
    ) -> None:
        undated.count(4, batch_number='A', expiry_date=MARCH, whole_count=True)

        assert undated.parts() == [('A', MARCH, 4.0)]
        assert undated.complete().status_code == status.HTTP_200_OK
        assert [
            (line['batch_number'], float(line['quantity']))
            for line in undated.document_lines()
        ] == [('A', 4.0)]
        assert _stock(db_session, fefo_template) == [('A', MARCH, MARCH, '4')]

    @pytest.mark.parametrize(
        ('stated', 'booked'),
        [
            ({'batch_number': 'A', 'expiry_date': None}, ('A', None, 4.0)),
            ({'expiry_date': MARCH}, (None, MARCH, 4.0)),
        ],
    )
    def test_a_lot_or_a_date_alone_covers_the_count_too(
        self,
        undated: _Receiving,
        stated: dict[str, Any],
        booked: tuple[str | None, str | None, float],
    ) -> None:
        undated.count(4, whole_count=True, **stated)

        assert undated.parts() == [booked]

    def test_a_lot_joins_the_date_the_goods_already_carry(self, receiving: Any) -> None:
        delivery = receiving(4)
        delivery.scan(1, expiry_date=MARCH)

        delivery.count(4, batch_number='A', expiry_date=MARCH, whole_count=True)

        assert delivery.parts() == [('A', MARCH, 4.0)]

    def test_a_piece_without_a_lot_beside_one_with_it_takes_it(
        self, undated: _Receiving
    ) -> None:
        undated.scan(1, batch_number='A', expiry_date=MARCH)

        undated.count(4, batch_number='A', expiry_date=MARCH, whole_count=True)

        assert undated.parts() == [('A', MARCH, 4.0)]

    def test_goods_of_another_lot_keep_it(self, receiving: Any) -> None:
        delivery = receiving(4)
        delivery.scan(1, batch_number='A', expiry_date=MARCH)

        delivery.count(4, batch_number='B', expiry_date=MAY, whole_count=True)

        assert delivery.parts() == [('A', MARCH, 1.0), ('B', MAY, 3.0)]

    def test_without_it_the_lot_covers_only_what_the_count_adds(
        self, undated: _Receiving
    ) -> None:
        """A carton's lot says nothing of the pieces counted before it."""
        undated.count(4, batch_number='A', expiry_date=MARCH)

        assert undated.complete().status_code == status.HTTP_200_OK
        assert [
            (line['batch_number'], float(line['quantity']))
            for line in undated.document_lines()
        ] == [(None, 1.0), ('A', 3.0)]


@pytest.fixture
def lot_a_in_stock(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_target_location: StorageLocation,
    doc_partner: Partner,
    fefo_template: ProductTemplate,
) -> None:
    """Five of lot A on the shelf, expiring in March."""
    resp = _post(
        client,
        doc_auth_headers,
        doc_target_location,
        doc_partner,
        fefo_template,
        {'expected_quantity': 5, 'batch_number': 'A', 'expiry_date': MARCH},
    )
    assert resp.status_code == status.HTTP_201_CREATED, resp.text


@pytest.mark.usefixtures('lot_a_in_stock')
class TestAKnownLotWithAnotherDateIsAsked:
    def test_the_scan_names_both_dates_and_records_nothing(
        self, receiving: Any
    ) -> None:
        delivery = receiving()

        answer = delivery.scan(2, batch_number='A', expiry_date=MAY)

        assert answer['status'] == 'lot_expiry_conflict'
        assert (answer['lot_name'], answer['expiry_date']) == ('A', MAY)
        assert answer['known_expiry_date'] == MARCH
        assert MARCH in answer['message'] and MAY in answer['message']
        assert delivery.line()['received_quantity'] == 0

    def test_choosing_the_new_date_moves_the_lot_and_its_stock_to_it(
        self,
        receiving: Any,
        db_session: Session,
        fefo_template: ProductTemplate,
    ) -> None:
        delivery = receiving()

        delivery.scan(10, batch_number='A', expiry_date=MAY, rejected_expiry_date=MARCH)
        complete = delivery.complete()
        assert complete.status_code == status.HTTP_200_OK, complete.text

        assert _stock(db_session, fefo_template) == [('A', MAY, MAY, '15')]
        [choice] = _choices_logged(db_session)
        assert choice['previous_expiry_date'] == MARCH
        assert choice['expiry_date'] == MAY
        assert choice['rejected_expiry_date'] == MARCH

    def test_choosing_the_date_on_record_keeps_it_and_is_logged(
        self,
        receiving: Any,
        db_session: Session,
        fefo_template: ProductTemplate,
    ) -> None:
        delivery = receiving()

        delivery.scan(10, batch_number='A', expiry_date=MARCH, rejected_expiry_date=MAY)
        assert delivery.complete().status_code == status.HTTP_200_OK

        assert _stock(db_session, fefo_template) == [('A', MARCH, MARCH, '15')]
        [choice] = _choices_logged(db_session)
        assert (choice['expiry_date'], choice['rejected_expiry_date']) == (MARCH, MAY)

    def test_the_count_stated_by_lot_is_asked_too(self, receiving: Any) -> None:
        delivery = receiving()

        answer = delivery.count(
            10,
            parts=[
                {'batch_number': 'B', 'expiry_date': MAY, 'quantity': 4},
                {'batch_number': 'A', 'expiry_date': MAY, 'quantity': 6},
            ],
        )

        assert answer['status'] == 'lot_expiry_conflict'
        assert (answer['lot_name'], answer['known_expiry_date']) == ('A', MARCH)
        assert delivery.line()['received_quantity'] == 0

    def test_the_desk_form_is_refused_until_a_date_is_chosen(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_target_location: StorageLocation,
        doc_partner: Partner,
        fefo_template: ProductTemplate,
        db_session: Session,
    ) -> None:
        line = {'expected_quantity': 2, 'batch_number': 'A', 'expiry_date': MAY}

        def send(**answer: str) -> Any:
            return _post(
                client,
                doc_auth_headers,
                doc_target_location,
                doc_partner,
                fefo_template,
                {**line, **answer},
            )

        refused = send()
        assert refused.status_code == status.HTTP_409_CONFLICT, refused.text
        detail = refused.json()['detail']
        assert detail['code'] == 'LOT_EXPIRY_CONFLICT'
        [row] = detail['lines']
        assert (row['lot_name'], row['expiry_date'], row['known_expiry_date']) == (
            'A',
            MAY,
            MARCH,
        )
        assert _stock(db_session, fefo_template) == [('A', MARCH, MARCH, '5')]

        accepted = send(rejected_expiry_date=MARCH)

        assert accepted.status_code == status.HTTP_201_CREATED, accepted.text
        assert _stock(db_session, fefo_template) == [('A', MAY, MAY, '7')]
        assert len(_choices_logged(db_session)) == 1

    def test_a_completion_is_refused_and_takes_the_answer(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_target_location: StorageLocation,
        doc_partner: Partner,
        fefo_template: ProductTemplate,
        db_session: Session,
    ) -> None:
        created = client.post(
            '/api/v1/warehouse/documents',
            headers=doc_auth_headers,
            json={
                'type': 'IN',
                'partner_id': str(doc_partner.id),
                'target_location_id': str(doc_target_location.id),
                'lines': [
                    {
                        'product_template_id': str(fefo_template.id),
                        'expected_quantity': 2,
                        'batch_number': 'A',
                        'expiry_date': MAY,
                    }
                ],
            },
        ).json()
        url = f'/api/v1/warehouse/documents/{created["id"]}'
        assert client.patch(f'{url}/confirm', headers=doc_auth_headers).is_success

        refused = client.patch(
            f'{url}/complete',
            headers=doc_auth_headers,
            json={'complete_as_planned': True},
        )
        assert refused.status_code == status.HTTP_409_CONFLICT, refused.text
        [row] = refused.json()['detail']['lines']

        accepted = client.patch(
            f'{url}/complete',
            headers=doc_auth_headers,
            json={
                'lines': [
                    {
                        'line_id': row['line_id'],
                        'done_quantity': 2,
                        'batch_number': 'A',
                        'expiry_date': MARCH,
                        'rejected_expiry_date': MAY,
                    }
                ]
            },
        )

        assert accepted.status_code == status.HTTP_200_OK, accepted.text
        assert _stock(db_session, fefo_template) == [('A', MARCH, MARCH, '7')]
        assert len(_choices_logged(db_session)) == 1

    def test_one_new_lot_given_two_dates_in_one_delivery_is_asked(
        self, receiving: Any
    ) -> None:
        delivery = receiving()
        delivery.scan(2, batch_number='NEW', expiry_date=MARCH)

        answer = delivery.scan(2, batch_number='NEW', expiry_date=MAY)

        assert answer['status'] == 'lot_expiry_conflict'
        assert answer['known_expiry_date'] == MARCH
