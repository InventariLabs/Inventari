"""The confirmation and the packing list come from the page to the order's customer only."""

from __future__ import annotations

import base64
import io
from datetime import date
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from httpx2 import Response
from PIL import Image
from pypdf import PdfReader
from sqlalchemy import select

from app.core.public_api import core_api
from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.user import User
from app.modules.order_link._links import link_address
from app.modules.order_link.tests.conftest import API, PUBLIC, issue
from app.modules.sales.tests.integration._scene import API as SALES
from app.modules.sales.tests.integration._scene import order_of, ship, stock_line
from app.modules.sales.tests.integration._scene import read as sales_order
from app.modules.warehouse.models import DocumentLine

from ._page import bearer, code_of, read, send, sent

pytestmark = [
    pytest.mark.integration,
    pytest.mark.usefixtures('frozen_clock', '_sales_event_subscription'),
]

DOCUMENTS = '/api/v1/warehouse/documents'


def _get(client: TestClient, token: str, path: str, lang: str = 'en') -> Response:
    return client.get(
        f'{PUBLIC}/orders/{path}', headers=bearer(token, **{'Accept-Language': lang})
    )


def _text(pdf: bytes) -> str:
    return ' '.join(
        ' '.join(
            page.extract_text() for page in PdfReader(io.BytesIO(pdf)).pages
        ).split()
    )


def _carries_code_of(pdf: bytes, address: str) -> bool:
    """Whether one of the printed pictures is the QR code of *address*."""

    uri = core_api.pdf.generate_qr_base64(address)
    code = Image.open(io.BytesIO(base64.b64decode(uri.split(',')[1]))).convert('L')
    return any(
        picture.image is not None
        and picture.image.size == code.size
        and picture.image.convert('L').tobytes() == code.tobytes()
        for page in PdfReader(io.BytesIO(pdf)).pages
        for picture in page.images
    )


def _confirmed(
    client: TestClient, headers: dict[str, str], token: str, syrup: ProductTemplate
) -> dict[str, Any]:
    order_id = sent(client, token, (syrup, '4'))['order_id']
    confirmed = client.post(
        f'{SALES}/orders/{order_id}/confirm', headers=headers, json={}
    )
    assert confirmed.status_code == 200, confirmed.text
    return sales_order(client, headers, order_id)


def _pack(
    client: TestClient,
    headers: dict[str, str],
    h: ModuleTestHelper,
    document_id: str,
    quantity: str | None = None,
) -> None:
    line = h.db.scalars(
        select(DocumentLine).where(DocumentLine.document_id == UUID(document_id))
    ).one()
    line.done_quantity = Decimal(quantity) if quantity else line.expected_quantity
    h.db.commit()
    packed = client.post(
        f'{DOCUMENTS}/{document_id}/packages/pack-all', headers=headers
    )
    assert packed.status_code == 201, packed.text


def _number_now(
    client: TestClient, headers: dict[str, str], order_id: str, document_id: str
) -> str:
    """A shipment leaving before its planned year is numbered anew as it leaves."""

    documents = sales_order(client, headers, order_id)['documents']
    [number] = [d['number'] for d in documents if d['document_id'] == document_id]
    return number


@pytest.fixture
def deli_token(
    client: TestClient,
    headers: dict[str, str],
    h: ModuleTestHelper,
    sales_org: Organization,
    sales_user: User,
    token: str,
) -> str:
    deli = h.create_partner(sales_org, sales_user, name='Corner Deli', type='CUSTOMER')
    return issue(client, headers, deli)


class TestTheConfirmation:
    def test_it_is_theirs_once_confirmed_in_the_language_of_the_page(
        self,
        client: TestClient,
        headers: dict[str, str],
        syrup: ProductTemplate,
        token: str,
        deli_token: str,
    ) -> None:
        waiting = sent(client, token, (syrup, '4'))['order_id']
        refused = _get(client, token, f'{waiting}/confirmation')
        assert refused.status_code == 404
        assert code_of(refused) == 'ORDER_LINK_ORDER_NOT_FOUND'

        order = _confirmed(client, headers, token, syrup)
        path = f'{order["id"]}/confirmation'
        mine = _get(client, token, path, lang='pl')

        assert mine.status_code == 200, mine.text
        assert mine.headers['content-type'] == 'application/pdf'
        assert mine.headers['cache-control'] == 'no-store'
        assert order['number'] in _text(mine.content)
        assert 'Potwierdzenie zamówienia' in _text(mine.content)

        strangers = _get(client, deli_token, path)
        assert strangers.status_code == 404
        assert code_of(strangers) == 'ORDER_LINK_ORDER_NOT_FOUND'
        assert client.get(f'{PUBLIC}/orders/{path}').status_code == 404
        in_the_address = client.get(f'{PUBLIC}/orders/{path}?token={token}')
        assert in_the_address.status_code == 404

    def test_the_sellers_own_note_stays_off_it(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        token: str,
    ) -> None:
        typed = order_of(
            client, headers, customer, [stock_line(syrup, '2')], note='Pays late'
        )

        theirs = _get(client, token, f'{typed["id"]}/confirmation')

        assert theirs.status_code == 200, theirs.text
        assert 'Pays late' not in _text(theirs.content)
        printed = client.get(f'{SALES}/orders/{typed["id"]}/pdf', headers=headers)
        assert 'Pays late' in _text(printed.content)

        asked = send(client, token, (syrup, '2'), note='Before nine').json()
        waiting = sales_order(client, headers, asked['order_id'])
        client.patch(
            f'{SALES}/orders/{waiting["id"]}',
            headers=headers,
            json={'version': waiting['version'], 'note': 'Call first'},
        )
        confirmed = client.post(
            f'{SALES}/orders/{waiting["id"]}/confirm', headers=headers, json={}
        )
        assert confirmed.json()['note'] == 'Call first'
        theirs = _get(client, token, f'{waiting["id"]}/confirmation')
        assert 'Before nine' in _text(theirs.content)
        assert 'Call first' not in _text(theirs.content)


class TestThePackingList:
    def test_a_shipment_that_left_packed_can_be_taken_by_its_customer(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        customer: Partner,
        syrup: ProductTemplate,
        token: str,
        deli_token: str,
    ) -> None:
        order = order_of(
            client,
            headers,
            customer,
            [stock_line(syrup, '4')],
            promised_date=f'{date.today().year + 1}-01-15',
        )
        [shipment] = order['documents']
        document_id = shipment['document_id']
        path = f'{order["id"]}/packing-lists/{document_id}'
        _pack(client, headers, h, document_id)
        # The boxes can still change until the goods leave.
        assert read(client, token)['content']['orders'][0]['packing_lists'] == []
        assert _get(client, token, path).status_code == 404

        ship(client, headers, order)

        number = _number_now(client, headers, order['id'], document_id)
        assert number != shipment['number']
        assert read(client, token)['content']['orders'][0]['packing_lists'] == [
            {'document_id': document_id, 'number': number}
        ]
        mine = _get(client, token, path)
        assert mine.status_code == 200, mine.text
        assert mine.headers['content-type'] == 'application/pdf'
        assert number in _text(mine.content)
        assert 'Raspberry syrup' in _text(mine.content)
        assert _get(client, deli_token, path).status_code == 404

    def test_it_stays_when_the_rest_of_the_order_is_cancelled(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        syrup: ProductTemplate,
        token: str,
    ) -> None:
        order = _confirmed(client, headers, token, syrup)
        [shipment] = order['documents']
        _pack(client, headers, h, shipment['document_id'], '1')
        ship(client, headers, order, '1')
        cancelled = client.post(
            f'{SALES}/orders/{order["id"]}/cancel', headers=headers, json={}
        )
        assert cancelled.status_code == 200, cancelled.text

        number = _number_now(client, headers, order['id'], shipment['document_id'])
        [listed] = read(client, token)['content']['orders']
        assert listed['state'] == 'cancelled'
        assert listed['packing_lists'] == [
            {'document_id': shipment['document_id'], 'number': number}
        ]
        slip = _get(
            client, token, f'{order["id"]}/packing-lists/{shipment["document_id"]}'
        )
        assert slip.status_code == 200, slip.text
        assert _get(client, token, f'{order["id"]}/confirmation').status_code == 404

    def test_an_order_shipped_without_packages_has_none(
        self,
        client: TestClient,
        headers: dict[str, str],
        syrup: ProductTemplate,
        token: str,
    ) -> None:
        order = _confirmed(client, headers, token, syrup)
        ship(client, headers, order)

        [listed] = read(client, token)['content']['orders']
        assert (listed['state'], listed['packing_lists']) == ('shipped', [])
        document_id = order['documents'][0]['document_id']
        refused = _get(client, token, f'{order["id"]}/packing-lists/{document_id}')
        assert refused.status_code == 404


class TestTheCodeOfTheLink:
    def test_the_confirmation_carries_it_and_the_packing_list_does_not(
        self,
        client: TestClient,
        headers: dict[str, str],
        h: ModuleTestHelper,
        syrup: ProductTemplate,
        token: str,
    ) -> None:
        order = _confirmed(client, headers, token, syrup)
        [shipment] = order['documents']
        _pack(client, headers, h, shipment['document_id'])
        ship(client, headers, order)
        address = link_address(token)

        confirmation = client.get(f'{SALES}/orders/{order["id"]}/pdf', headers=headers)
        assert _carries_code_of(confirmation.content, address)
        assert 'Do not pass it on' in _text(confirmation.content)

        slip = client.get(
            f'{DOCUMENTS}/{shipment["document_id"]}/packing-slip', headers=headers
        )
        assert slip.status_code == 200, slip.text
        assert not _carries_code_of(slip.content, address)
        assert 'Do not pass it on' not in _text(slip.content)

    def test_an_offer_and_a_switched_off_link_print_none(
        self,
        client: TestClient,
        headers: dict[str, str],
        customer: Partner,
        syrup: ProductTemplate,
        stocked: Item,
        token: str,
    ) -> None:
        order = _confirmed(client, headers, token, syrup)
        offer = client.post(
            f'{SALES}/orders',
            headers=headers,
            json={
                'partner_id': str(customer.id),
                'as_offer': True,
                'lines': [stock_line(syrup, '2')],
            },
        ).json()
        assert offer['status'] == 'OFFER'
        address = link_address(token)
        printed = client.get(f'{SALES}/orders/{offer["id"]}/pdf', headers=headers)
        assert printed.content.startswith(b'%PDF')
        assert not _carries_code_of(printed.content, address)

        ended = client.delete(f'{API}/partners/{customer.id}/link', headers=headers)
        assert ended.status_code in (200, 204), ended.text
        printed = client.get(f'{SALES}/orders/{order["id"]}/pdf', headers=headers)
        assert printed.content.startswith(b'%PDF')
        assert not _carries_code_of(printed.content, address)
