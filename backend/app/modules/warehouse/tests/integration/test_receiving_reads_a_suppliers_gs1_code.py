"""A supplier's GS1 code names the product, the lot and the date.

Receiving finds the product by the code's GTIN and fills in the lot and the
date; nothing is booked until the person confirms them.
"""

from __future__ import annotations

from datetime import date
from typing import Any, cast
from urllib.parse import quote

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.modules.warehouse.tests.integration.test_receiving_asks_lot_and_expiry import (
    _confirmed_receipt,
    _line_of,
    _start_session,
)

pytestmark = pytest.mark.integration

GTIN13 = '9506000134352'
GS = '\x1d'
EXPIRY = '2027-12-31'
ELEMENT_STRING = f']C1010{GTIN13}10LOT-7{GS}17271231'
DIGITAL_LINK = f'https://id.example.com/01/0{GTIN13}/10/LOT-7?17=271231'
SUPPLIER_CODES = [
    ELEMENT_STRING,
    f']d2010{GTIN13}1727123110LOT-7',
    f'(01)0{GTIN13}(10)LOT-7(17)271231',
    DIGITAL_LINK,
]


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
    asked = _scan(client, doc_auth_headers, receipt, code)

    assert asked['status'] == 'confirm_lot'
    assert (asked['lot_name'], asked['expiry_date']) == ('LOT-7', EXPIRY)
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
    assert (line['batch_number'], line['expiry_date']) == ('LOT-7', EXPIRY)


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
            expiry_date=EXPIRY,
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
    answer = _scan(client, doc_auth_headers, receipt, ELEMENT_STRING, identify=True)

    assert answer['status'] == 'identified'
    assert (answer['lot_name'], answer['expiry_date']) == ('LOT-7', EXPIRY)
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
    unknown = f'(01)05901234123457(10)LOT-7(17){date(2027, 1, 1):%y%m%d}'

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
        f'/api/v1/labels/scan/{quote(code, safe="")}', headers=doc_auth_headers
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

    assert read(DIGITAL_LINK) == {
        'product_code': GTIN13,
        'batch_number': 'LOT-7',
        'expiry_date': EXPIRY,
    }
    assert read(GTIN13) is None
