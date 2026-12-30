"""A book's ISBN typed with hyphens is the barcode a scanner reads off it.

Printed inside a book the number is ``978-83-7578-063-5``; under the bars on
its cover, ``9788375780635``. Every door takes the first for the second, so
one book is one product. A code saved with hyphens whose digits already name
another product keeps them, and stays usable.
"""

from __future__ import annotations

import json
import uuid
from urllib.parse import quote

import pytest
from fastapi import status
from sqlalchemy import select

from app.core.public_api import core_api
from app.models.item import Item
from app.models.product_barcode import ProductBarcode
from app.models.product_template import ProductTemplate

pytestmark = pytest.mark.integration


def _isbn() -> tuple[str, str]:
    """A fresh ISBN-13, as a book prints it and as a scanner reads it."""
    body = f'978{uuid.uuid4().int % 10**9:09d}'
    total = sum(int(digit) * (3 if i % 2 else 1) for i, digit in enumerate(body))
    code = f'{body}{(10 - total % 10) % 10}'
    return f'{code[:3]}-{code[3:5]}-{code[5:9]}-{code[9:12]}-{code[12]}', code


def _create(client, headers, location_id, name, **fields):
    response = client.post(
        '/api/v1/items',
        headers=headers,
        json={
            'name': name,
            'quantity': 1,
            'location_id': str(location_id),
            **fields,
        },
    )
    assert response.status_code == status.HTTP_201_CREATED, response.text
    return response.json()


def _product(db_session, record) -> ProductTemplate:
    product = db_session.get(ProductTemplate, uuid.UUID(record['template_id']))
    db_session.refresh(product)
    return product


def _kept_its_hyphens(db_session, record, code: str) -> ProductTemplate:
    """Put *code* on the product as given, past the form that would fold it."""
    product = _product(db_session, record)
    product.barcode = code
    db_session.commit()
    return product


def _names(response) -> set[str]:
    assert response.status_code == status.HTTP_200_OK, response.text
    body = response.json()
    rows = body['items'] if isinstance(body, dict) else body
    return {row.get('name') or row.get('product_name') for row in rows}


class TestTheTypedIsbnIsTheScannedOne:
    def test_the_product_form_saves_the_digits(
        self, client, auth_headers, test_storage_location, db_session
    ):
        typed, scanned = _isbn()

        record = _create(
            client, auth_headers, test_storage_location.id, 'Solaris', barcode=typed
        )

        assert _product(db_session, record).barcode == scanned

    def test_the_edit_form_and_the_further_codes_save_the_digits(
        self, client, auth_headers, test_storage_location, db_session
    ):
        typed, scanned = _isbn()
        other_typed, other_scanned = _isbn()
        record = _create(client, auth_headers, test_storage_location.id, 'Eden')

        response = client.put(
            f'/api/v1/items/{record["id"]}',
            headers=auth_headers,
            json={'barcode': typed, 'extra_barcodes': [other_typed]},
        )

        assert response.status_code == status.HTTP_200_OK, response.text
        product = _product(db_session, record)
        assert (product.barcode, product.extra_barcodes) == (scanned, [other_scanned])

    def test_the_searches_and_the_lookup_find_it(
        self, client, auth_headers, test_storage_location
    ):
        typed, scanned = _isbn()
        _create(
            client, auth_headers, test_storage_location.id, 'Fiasko', barcode=scanned
        )

        for path in ('/api/v1/items?search=', '/api/v1/stock-quants?search='):
            assert _names(client.get(path + typed, headers=auth_headers)) == {'Fiasko'}
        found = client.get(
            f'/api/v1/items/product-templates/lookup?barcode={typed}',
            headers=auth_headers,
        )
        assert found.json()['barcode'] == scanned

    def test_the_scan_screen_knows_it_and_adds_to_the_same_product(
        self, client, auth_headers, test_storage_location, db_session
    ):
        typed, scanned = _isbn()
        record = _create(
            client, auth_headers, test_storage_location.id, 'Niezwyciężony'
        )
        _kept_its_hyphens(db_session, record, scanned)

        read = client.get(f'/api/v1/labels/scan/{quote(typed)}', headers=auth_headers)
        added = client.post(
            f'/api/v1/labels/scan/{quote(typed)}/assign',
            headers=auth_headers,
            json={
                'name': 'Niezwyciężony',
                'quantity': 1,
                'location_id': str(test_storage_location.id),
            },
        )

        assert read.json()['status'] != 'unassigned', read.text
        assert added.status_code < 300, added.text
        assert added.json()['template_id'] == record['template_id']

    def test_an_imported_sheet_counts_the_same_product(
        self, client, auth_headers, test_storage_location, db_session
    ):
        typed, scanned = _isbn()
        _create(
            client, auth_headers, test_storage_location.id, 'Kongres', barcode=scanned
        )
        sheet = f'Name,Code,Quantity\nKongres futurologiczny,{typed},1\n'

        response = client.post(
            '/api/v1/items/import',
            headers=auth_headers,
            files={'file': ('books.csv', sheet.encode(), 'text/csv')},
            data={
                'mapping_json': json.dumps(
                    {'name': 'Name', 'barcode': 'Code', 'quantity': 'Quantity'}
                )
            },
        )

        assert response.status_code == status.HTTP_200_OK, response.text
        carriers = db_session.scalars(
            select(ProductTemplate.barcode).where(
                ProductTemplate.barcode.in_([typed, scanned])
            )
        ).all()
        assert carriers == [scanned]


class TestACodeThatKeptItsHyphens:
    """Two products hold the two forms, as a database may from before."""

    @pytest.fixture
    def twins(self, client, auth_headers, test_storage_location, db_session):
        typed, scanned = _isbn()
        _create(
            client, auth_headers, test_storage_location.id, 'Scanned', barcode=scanned
        )
        record = _create(client, auth_headers, test_storage_location.id, 'Typed')
        _kept_its_hyphens(db_session, record, typed)
        return record, typed, scanned

    def test_the_search_finds_both(self, client, auth_headers, twins):
        _, typed, _ = twins

        for path in ('/api/v1/items?search=', '/api/v1/stock-quants?search='):
            found = _names(client.get(path + typed, headers=auth_headers))
            assert found == {'Scanned', 'Typed'}

    def test_the_form_still_saves_the_product(
        self, client, auth_headers, db_session, twins
    ):
        record, typed, _ = twins

        response = client.put(
            f'/api/v1/items/{record["id"]}',
            headers=auth_headers,
            json={'name': 'Renamed', 'barcode': typed},
        )

        assert response.status_code == status.HTTP_200_OK, response.text
        assert response.json()['name'] == 'Renamed'
        assert _product(db_session, record).barcode == typed

    def test_a_further_code_sent_back_does_not_refuse_the_save(
        self, client, auth_headers, test_storage_location, db_session, twins
    ):
        _, typed, _ = twins
        record = _create(client, auth_headers, test_storage_location.id, 'Third')
        product = _product(db_session, record)
        db_session.execute(
            ProductBarcode.__table__.delete().where(ProductBarcode.barcode == typed)
        )
        other = db_session.scalar(
            select(ProductTemplate).where(ProductTemplate.barcode == typed)
        )
        other.barcode = None
        db_session.add(
            ProductBarcode(
                organization_id=product.organization_id,
                template_id=product.id,
                barcode=typed,
            )
        )
        db_session.commit()

        response = client.put(
            f'/api/v1/items/{record["id"]}',
            headers=auth_headers,
            json={'name': 'Still third', 'extra_barcodes': [typed]},
        )

        assert response.status_code == status.HTTP_200_OK, response.text
        assert _product(db_session, record).extra_barcodes == [typed]

    def test_a_save_folds_it_once_the_digits_are_free(
        self, client, auth_headers, db_session, twins
    ):
        record, typed, scanned = twins
        twin = db_session.scalar(
            select(ProductTemplate).where(ProductTemplate.barcode == scanned)
        )
        twin.barcode = None
        db_session.commit()

        response = client.put(
            f'/api/v1/items/{record["id"]}',
            headers=auth_headers,
            json={'barcode': typed},
        )

        assert response.status_code == status.HTTP_200_OK, response.text
        assert _product(db_session, record).barcode == scanned


@pytest.mark.asyncio
async def test_a_typed_isbn_names_the_record_a_pick_looks_for(
    real_async_db_session, async_test_user, async_test_storage_location
):
    typed, scanned = _isbn()
    record = Item(
        organization_id=async_test_user.organization_id,
        storage_location_id=async_test_storage_location.id,
        name='Powrót z gwiazd',
        quantity=1,
        barcode=scanned,
    )
    real_async_db_session.add(record)
    await real_async_db_session.flush()

    found = await core_api.items.find_by_barcode_async(
        real_async_db_session, async_test_user.organization_id, typed
    )

    assert found is not None and found.id == record.id
