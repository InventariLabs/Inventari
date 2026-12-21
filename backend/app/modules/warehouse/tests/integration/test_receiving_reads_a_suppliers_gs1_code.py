"""A supplier's GS1 code names the product, the lot and the date.

Receiving finds the product by the code's GTIN and fills in the lot and the
date; nothing is booked until the person confirms them.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any, cast
from urllib.parse import quote

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.stock_lot import StockLot
from app.models.storage_location import StorageLocation
from app.modules.warehouse.tests.integration.test_receiving_asks_lot_and_expiry import (
    _confirmed_receipt,
    _line_of,
    _start_session,
)

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

GTIN13 = '9506000134352'
# The same goods by the carton: indicator digit 1.
CARTON = '19506000134359'
GS = '\x1d'
# `YYMMDD` stands for the expiry date, which the clock decides.
ELEMENT_STRING = f']C1010{GTIN13}10LOT-7{GS}17YYMMDD'
DIGITAL_LINK = f'https://id.example.com/01/0{GTIN13}/10/LOT-7?17=YYMMDD'
SUPPLIER_CODES = [
    ELEMENT_STRING,
    f']d2010{GTIN13}17YYMMDD10LOT-7',
    f'(01)0{GTIN13}(10)LOT-7(17)YYMMDD',
    DIGITAL_LINK,
]


def _expiry() -> date:
    return date(date.today().year + 1, 12, 31)


def _dated(code: str) -> str:
    return code.replace('YYMMDD', f'{_expiry():%y%m%d}')


@pytest.fixture
def product(db_session: Session, doc_template: ProductTemplate) -> ProductTemplate:
    doc_template.barcode = GTIN13
    db_session.commit()
    return doc_template


@pytest.fixture
def receipt(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    doc_target_location: StorageLocation,
    doc_partner: Partner,
    product: ProductTemplate,
) -> tuple[str, str]:
    doc_id = _confirmed_receipt(
        client, doc_auth_headers, doc_target_location, doc_partner, product
    )
    return doc_id, _start_session(client, doc_auth_headers, doc_id)


def _scan(
    client: TestClient,
    headers: dict[str, str],
    receipt: tuple[str, str],
    barcode: str,
    **extra: Any,
) -> dict[str, Any]:
    doc_id, session_id = receipt
    resp = client.post(
        f'/api/v1/warehouse/documents/{doc_id}/receiving/{session_id}/scan',
        headers=headers,
        json={'barcode': barcode, 'quantity': '2', **extra},
    )
    assert resp.status_code == status.HTTP_200_OK, resp.text
    return cast(dict[str, Any], resp.json())


@pytest.mark.parametrize('code', SUPPLIER_CODES)
def test_a_suppliers_code_is_confirmed_and_then_booked(
    code: str,
    client: TestClient,
    doc_auth_headers: dict[str, str],
    receipt: tuple[str, str],
) -> None:
    expiry = _expiry().isoformat()

    asked = _scan(client, doc_auth_headers, receipt, _dated(code))

    assert asked['status'] == 'confirm_lot'
    assert (asked['lot_name'], asked['expiry_date']) == ('LOT-7', expiry)
    assert asked['code'] == GTIN13
    assert asked['received_quantity'] == 0

    booked = _scan(
        client,
        doc_auth_headers,
        receipt,
        asked['code'],
        batch_number=asked['lot_name'],
        expiry_date=asked['expiry_date'],
    )

    assert booked['status'] == 'received'
    assert booked['received_quantity'] == 2.0
    line = _line_of(client, doc_auth_headers, receipt[0])
    assert (line['batch_number'], line['expiry_date']) == ('LOT-7', expiry)


def test_another_lot_is_a_further_lot_of_the_line(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    receipt: tuple[str, str],
) -> None:
    for lot in ('LOT-7', 'LOT-8'):
        booked = _scan(
            client,
            doc_auth_headers,
            receipt,
            GTIN13,
            batch_number=lot,
            expiry_date=_expiry().isoformat(),
        )
        assert booked['status'] == 'received'

    doc_id, session_id = receipt
    line = client.get(
        f'/api/v1/warehouse/documents/{doc_id}/receiving/{session_id}',
        headers=doc_auth_headers,
    ).json()['lines'][0]
    assert [part['batch_number'] for part in line['parts']] == ['LOT-7', 'LOT-8']


def test_the_phones_scan_answers_with_the_lot_and_counts_nothing(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    receipt: tuple[str, str],
) -> None:
    code = _dated(ELEMENT_STRING)

    answer = _scan(client, doc_auth_headers, receipt, code, identify=True)

    assert answer['status'] == 'identified'
    expiry = _expiry().isoformat()
    assert (answer['lot_name'], answer['expiry_date']) == ('LOT-7', expiry)
    assert answer['lot_known'] is False
    assert answer['received_quantity'] == 0


def test_the_identifying_scan_flags_a_lot_already_on_record(
    client: TestClient,
    db_session: Session,
    doc_auth_headers: dict[str, str],
    product: ProductTemplate,
    receipt: tuple[str, str],
) -> None:
    db_session.add(
        StockLot(
            organization_id=product.organization_id,
            product_template_id=product.id,
            name='LOT-7',
            expiry_date=_expiry(),
        )
    )
    db_session.commit()

    answer = _scan(
        client, doc_auth_headers, receipt, f'010{GTIN13}10LOT-7', identify=True
    )

    assert answer['status'] == 'identified'
    assert answer['lot_known'] is True
    assert answer['received_quantity'] == 0


def test_a_dated_product_whose_code_has_no_date_is_asked_for_one(
    client: TestClient,
    db_session: Session,
    doc_auth_headers: dict[str, str],
    product: ProductTemplate,
    receipt: tuple[str, str],
) -> None:
    product.removal_strategy = 'FEFO'
    db_session.commit()

    asked = _scan(client, doc_auth_headers, receipt, f'010{GTIN13}10LOT-7')

    assert asked['status'] == 'needs_lot_expiry'
    assert (asked['lot_name'], asked['expiry_date']) == ('LOT-7', None)
    assert asked['code'] == GTIN13


def test_a_code_with_the_gtin_alone_is_booked_like_a_barcode(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    receipt: tuple[str, str],
) -> None:
    answer = _scan(client, doc_auth_headers, receipt, f'(01)0{GTIN13}')

    assert answer['status'] == 'received'


def test_a_gtin_no_product_has_is_what_the_answer_offers(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    receipt: tuple[str, str],
) -> None:
    unknown = _dated('(01)05901234123457(10)LOT-7(17)YYMMDD')

    scan = _scan(client, doc_auth_headers, receipt, unknown)

    assert scan['status'] == 'not_found'
    assert scan['code'] == '5901234123457'


@pytest.mark.parametrize('code', SUPPLIER_CODES)
def test_the_scan_screen_finds_the_product_of_a_suppliers_code(
    code: str,
    client: TestClient,
    doc_auth_headers: dict[str, str],
    product: ProductTemplate,
) -> None:
    resp = client.get(
        f'/api/v1/labels/scan/{quote(_dated(code), safe="")}',
        headers=doc_auth_headers,
    )

    assert resp.status_code == status.HTTP_200_OK, resp.text
    assert product.name in resp.text


def test_the_scan_screen_offers_the_gtin_of_an_unknown_code(
    client: TestClient,
    doc_auth_headers: dict[str, str],
) -> None:
    code = quote(f']C10105901234123457{GS}10LOT-7', safe='')

    resp = client.get(f'/api/v1/labels/scan/{code}', headers=doc_auth_headers)

    assert resp.status_code == status.HTTP_200_OK, resp.text
    assert resp.json()['action'] == 'show_quick_add'
    assert resp.json()['label_code'] == '5901234123457'


def test_the_receive_screen_reads_what_a_code_says(
    client: TestClient,
    doc_auth_headers: dict[str, str],
) -> None:
    def read(code: str) -> Any:
        resp = client.get(
            '/api/v1/warehouse/product-search/gs1',
            params={'code': code},
            headers=doc_auth_headers,
        )
        assert resp.status_code == status.HTTP_200_OK, resp.text
        return resp.json()

    assert read(_dated(DIGITAL_LINK)) == {
        'product_code': GTIN13,
        'batch_number': 'LOT-7',
        'expiry_date': _expiry().isoformat(),
        'carton': False,
        'lot_unclear': False,
        'lot_known': False,
    }
    assert read(GTIN13) is None
    carton = read(f'010{GTIN13}10ABC12317261231')
    assert (carton['batch_number'], carton['lot_unclear']) == (None, True)
    assert read(f'01{CARTON}')['carton'] is True


def test_the_receive_screen_reads_whether_a_gs1_lot_is_on_record(
    client: TestClient,
    db_session: Session,
    doc_auth_headers: dict[str, str],
    product: ProductTemplate,
) -> None:
    db_session.add(
        StockLot(
            organization_id=product.organization_id,
            product_template_id=product.id,
            name='LOT-7',
            expiry_date=_expiry(),
        )
    )
    db_session.commit()

    resp = client.get(
        '/api/v1/warehouse/product-search/gs1',
        params={'code': _dated(DIGITAL_LINK)},
        headers=doc_auth_headers,
    )
    assert resp.status_code == status.HTTP_200_OK, resp.text
    assert resp.json()['lot_known'] is True


@pytest.mark.parametrize(
    'code',
    [
        f']C101{CARTON}10LOT-7{GS}17YYMMDD',
        f'(01){CARTON}(10)LOT-7(17)YYMMDD',
        f'https://id.example.com/01/{CARTON}/10/LOT-7?17=YYMMDD',
    ],
)
def test_a_carton_code_books_nothing_and_keeps_its_lot_and_date(
    code: str,
    client: TestClient,
    doc_auth_headers: dict[str, str],
    receipt: tuple[str, str],
) -> None:
    answer = _scan(client, doc_auth_headers, receipt, _dated(code))

    assert answer['status'] == 'carton_code'
    assert answer['code'] == CARTON
    assert (answer['lot_name'], answer['expiry_date']) == (
        'LOT-7',
        _expiry().isoformat(),
    )
    line = _line_of(client, doc_auth_headers, receipt[0])
    assert float(line['done_quantity'] or 0) == 0


def test_a_bare_carton_gtin_is_a_carton_code_too(
    client: TestClient,
    doc_auth_headers: dict[str, str],
    receipt: tuple[str, str],
) -> None:
    answer = _scan(client, doc_auth_headers, receipt, CARTON)

    assert answer['status'] == 'carton_code'


def test_a_carton_gtin_a_product_carries_finds_that_product(
    client: TestClient,
    db_session: Session,
    doc_auth_headers: dict[str, str],
    product: ProductTemplate,
    receipt: tuple[str, str],
) -> None:
    product.barcode = CARTON
    db_session.commit()

    answer = _scan(client, doc_auth_headers, receipt, f'01{CARTON}')

    assert answer['status'] == 'received'


@pytest.mark.parametrize('dated', [False, True])
def test_a_lot_the_code_does_not_show_the_end_of_is_asked_for(
    dated: bool,
    client: TestClient,
    db_session: Session,
    doc_auth_headers: dict[str, str],
    product: ProductTemplate,
    receipt: tuple[str, str],
) -> None:
    if dated:
        product.removal_strategy = 'FEFO'
        db_session.commit()

    asked = _scan(client, doc_auth_headers, receipt, f'010{GTIN13}10ABC12317261231')

    assert asked['status'] == ('needs_lot_expiry' if dated else 'confirm_lot')
    assert (asked['lot_name'], asked['expiry_date']) == (None, None)
    assert asked['lot_unclear'] is True
    assert asked['received_quantity'] == 0


@pytest.mark.parametrize(
    'code', [CARTON, f'01{CARTON}', f'(01){CARTON}(10)LOT-7', f']C101{CARTON}']
)
def test_the_scan_screen_offers_no_product_for_a_carton_code(
    code: str,
    client: TestClient,
    doc_auth_headers: dict[str, str],
) -> None:
    resp = client.get(
        f'/api/v1/labels/scan/{quote(code, safe="")}', headers=doc_auth_headers
    )

    assert resp.status_code == status.HTTP_404_NOT_FOUND, resp.text
    detail = resp.json()['detail']
    assert detail['code'] == 'SCAN_UNRECOGNIZED'
    assert (detail['product_code'], detail['carton']) == (None, True)
    assert 'carton' in detail['message']


def test_a_suggested_date_on_a_known_lot_scan_is_ignored(
    client: TestClient,
    db_session: Session,
    doc_auth_headers: dict[str, str],
    product: ProductTemplate,
    receipt: tuple[str, str],
) -> None:
    known = _expiry()
    proposed = known + timedelta(days=30)
    db_session.add(
        StockLot(
            organization_id=product.organization_id,
            product_template_id=product.id,
            name='LOT-7',
            expiry_date=known,
        )
    )
    db_session.commit()

    booked = _scan(
        client,
        doc_auth_headers,
        receipt,
        GTIN13,
        batch_number='LOT-7',
        expiry_date=proposed.isoformat(),
        expiry_suggested=True,
    )

    assert booked['status'] == 'received'
    line = _line_of(client, doc_auth_headers, receipt[0])
    assert (line['batch_number'], line['expiry_date']) == ('LOT-7', None)
