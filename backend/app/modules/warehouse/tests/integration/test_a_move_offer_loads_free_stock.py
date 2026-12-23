"""What a move offers is what a move can take, and a refusal names every line.

Reservations hold stock before it moves, per product and shelf. The move
screen's list of a shelf and the transfer picker read the same records, so
both offer what those records can still give and say how much is reserved.
A single post that cannot cover every line names all of them, with the
reserved figure beside the shortfall, instead of stopping at the first.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.stock_lot import StockLot
from app.models.storage_location import StorageLocation
from app.modules.warehouse.tests.integration._records import (
    hold as _hold,
)
from app.modules.warehouse.tests.integration._records import (
    sow as _sow,
)


@pytest.mark.integration
class TestWhatAMoveOffers:
    def test_the_shelf_list_says_what_is_free_and_what_is_reserved(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        db_session: Session,
        async_engine_fixture: AsyncEngine,
        doc_org: Organization,
        doc_source_location: StorageLocation,
        h: ModuleTestHelper,
    ) -> None:
        """Two records of one product, a hold across the group: the records
        sum to the shelf's stock, the hold sits on what a draw takes last,
        and each record travels with its batch and date."""
        gouda = h.create_template(doc_org, name='Gouda Cheese')
        lot = StockLot(
            organization_id=doc_org.id,
            product_template_id=gouda.id,
            name='L-2601',
        )
        db_session.add(lot)
        db_session.flush()
        small = _sow(
            db_session,
            async_engine_fixture,
            doc_org,
            gouda,
            doc_source_location.id,
            Decimal('5'),
            lot_id=lot.id,
        )
        large = _sow(
            db_session,
            async_engine_fixture,
            doc_org,
            gouda,
            doc_source_location.id,
            Decimal('50'),
            lot_id=lot.id,
        )
        _hold(
            db_session,
            async_engine_fixture,
            gouda,
            doc_source_location.id,
            Decimal('18'),
        )

        response = client.get(
            f'/api/v1/locations/{doc_source_location.id}/items',
            headers=doc_auth_headers,
            params={'include_availability': 'true'},
        )

        assert response.status_code == status.HTTP_200_OK, response.text
        rows = {row['id']: row for row in response.json()['items']}
        small_row = rows[str(small.id)]
        large_row = rows[str(large.id)]
        assert Decimal(small_row['quantity']) == Decimal('5')
        assert Decimal(large_row['quantity']) == Decimal('50')
        assert Decimal(small_row['reserved_quantity']) + Decimal(
            large_row['reserved_quantity']
        ) == Decimal('18')
        assert Decimal(small_row['available_quantity']) + Decimal(
            large_row['available_quantity']
        ) == Decimal('37')
        # The hold sits on the newer record a FIFO draw reaches last.
        assert Decimal(large_row['reserved_quantity']) == Decimal('18')
        assert Decimal(large_row['available_quantity']) == Decimal('32')
        assert Decimal(small_row['available_quantity']) == Decimal('5')
        assert small_row['lot_name'] == 'L-2601'

    def test_a_transfer_picker_offers_what_each_record_can_still_give(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        db_session: Session,
        async_engine_fixture: AsyncEngine,
        doc_org: Organization,
        doc_source_location: StorageLocation,
        h: ModuleTestHelper,
    ) -> None:
        """A transfer keeps one row per record, and each row still answers
        with the free part the shelf can serve: the hold comes off the rows
        instead of every row repeating its gross count."""
        gouda = h.create_template(doc_org, name='Gouda Cheese')
        _sow(
            db_session,
            async_engine_fixture,
            doc_org,
            gouda,
            doc_source_location.id,
            Decimal('5'),
        )
        _sow(
            db_session,
            async_engine_fixture,
            doc_org,
            gouda,
            doc_source_location.id,
            Decimal('50'),
        )
        _hold(
            db_session,
            async_engine_fixture,
            gouda,
            doc_source_location.id,
            Decimal('18'),
        )

        response = client.get(
            '/api/v1/warehouse/product-search',
            headers=doc_auth_headers,
            params={
                'q': 'gouda',
                'location_id': str(doc_source_location.id),
                'stock': 'true',
            },
        )

        assert response.status_code == status.HTTP_200_OK, response.text
        offered = sorted(
            Decimal(str(row['available_quantity'])) for row in response.json()
        )
        assert offered == [Decimal('5'), Decimal('32')]

    def test_a_free_record_past_a_page_of_reserved_ones_is_still_offered(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        db_session: Session,
        async_engine_fixture: AsyncEngine,
        doc_org: Organization,
        doc_source_location: StorageLocation,
        h: ModuleTestHelper,
    ) -> None:
        """Eleven one-unit records, the hold on the ten a draw reaches last:
        the page of ten read first holds nothing free, and the picker must
        read on to the oldest record instead of answering "nothing found"."""
        gouda = h.create_template(doc_org, name='Gouda Cheese')
        for age in range(11, 0, -1):
            _sow(
                db_session,
                async_engine_fixture,
                doc_org,
                gouda,
                doc_source_location.id,
                Decimal('1'),
                backdate_days=age,
            )
        _hold(
            db_session,
            async_engine_fixture,
            gouda,
            doc_source_location.id,
            Decimal('10'),
        )

        response = client.get(
            '/api/v1/warehouse/product-search',
            headers=doc_auth_headers,
            params={
                'q': 'gouda',
                'location_id': str(doc_source_location.id),
                'stock': 'true',
            },
        )

        assert response.status_code == status.HTTP_200_OK, response.text
        offered = [Decimal(str(row['available_quantity'])) for row in response.json()]
        assert offered == [Decimal('1')]

    @pytest.mark.parametrize('merge', ['false', 'true'])
    def test_a_search_can_say_that_what_it_did_not_offer_is_reserved(
        self,
        merge: str,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        db_session: Session,
        async_engine_fixture: AsyncEngine,
        doc_org: Organization,
        doc_source_location: StorageLocation,
        h: ModuleTestHelper,
    ) -> None:
        """A wholly reserved product is not offered, and asked why, the
        search answers with its record and nothing free on it — for a move's
        picker and for one that sums a shelf alike. A product with stock to
        give is no part of that answer."""
        cheese = h.create_template(doc_org, name='Gouda Cheese')
        young = h.create_template(doc_org, name='Gouda Young')
        records = {
            template.name: _sow(
                db_session,
                async_engine_fixture,
                doc_org,
                template,
                doc_source_location.id,
                Decimal(quantity),
            )
            for template, quantity in ((cheese, 18), (young, 5))
        }
        _hold(
            db_session,
            async_engine_fixture,
            cheese,
            doc_source_location.id,
            Decimal('18'),
        )

        def search(**params: str) -> list[dict[str, Any]]:
            response = client.get(
                '/api/v1/warehouse/product-search',
                headers=doc_auth_headers,
                params={
                    'q': 'gouda',
                    'location_id': str(doc_source_location.id),
                    'stock': 'true',
                    'merge': merge,
                    **params,
                },
            )
            assert response.status_code == status.HTTP_200_OK, response.text
            rows: list[dict[str, Any]] = response.json()
            return rows

        assert [row['name'] for row in search()] == ['Gouda Young']
        held = search(reserved='true')
        assert [row['item_id'] for row in held] == [str(records['Gouda Cheese'].id)]
        assert Decimal(str(held[0]['available_quantity'])) == Decimal('0')


@pytest.mark.integration
class TestAShortageNamesEveryLine:
    def test_both_short_lines_and_the_reserved_figure_arrive_together(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        db_session: Session,
        async_engine_fixture: AsyncEngine,
        doc_org: Organization,
        doc_source_location: StorageLocation,
        doc_target_location: StorageLocation,
        h: ModuleTestHelper,
    ) -> None:
        """Gouda asks for 50 with 18 reserved and Sour Cream 15 with 4
        reserved: one press names both lines, says the rest is reserved and
        holds nothing (the transaction rolls back whole)."""
        gouda = h.create_template(doc_org, name='Gouda Cheese')
        sour = h.create_template(doc_org, name='Sour Cream 18%')
        gouda_record = _sow(
            db_session,
            async_engine_fixture,
            doc_org,
            gouda,
            doc_source_location.id,
            Decimal('50'),
        )
        sour_record = _sow(
            db_session,
            async_engine_fixture,
            doc_org,
            sour,
            doc_source_location.id,
            Decimal('15'),
        )
        _hold(
            db_session,
            async_engine_fixture,
            gouda,
            doc_source_location.id,
            Decimal('18'),
        )
        _hold(
            db_session,
            async_engine_fixture,
            sour,
            doc_source_location.id,
            Decimal('4'),
        )

        payload: dict[str, Any] = {
            'type': 'INT',
            'source_location_id': str(doc_source_location.id),
            'target_location_id': str(doc_target_location.id),
            'lines': [
                {
                    'item_id': str(gouda_record.id),
                    'product_template_id': str(gouda.id),
                    'name': gouda.name,
                    'expected_quantity': 50,
                },
                {
                    'item_id': str(sour_record.id),
                    'product_template_id': str(sour.id),
                    'name': sour.name,
                    'expected_quantity': 15,
                },
            ],
        }
        response = client.post(
            '/api/v1/warehouse/documents/post',
            headers=doc_auth_headers,
            json=payload,
        )

        assert response.status_code == status.HTTP_400_BAD_REQUEST, response.text
        detail = response.json()['detail']
        assert detail['code'] == 'DOCUMENT_INSUFFICIENT_STOCK'
        message = detail['message']
        assert gouda.name in message
        assert sour.name in message
        assert '32 of 50' in message
        assert '11 of 15' in message
        assert 'reserved' in message
        assert {
            (row['item_id'], row['product_template_id']) for row in detail['lines']
        } == {
            (str(gouda_record.id), str(gouda.id)),
            (str(sour_record.id), str(sour.id)),
        }

        # Nothing was held or moved by the refused press: the two existing
        # holds are still the only ones on those shelves.
        for template, reserved in ((gouda, Decimal('18')), (sour, Decimal('4'))):
            from app.modules.warehouse.tests.integration._records import shelf_quant

            quant = shelf_quant(
                db_session,
                doc_org.id,
                template.id,
                doc_source_location.id,
            )
            assert quant.reserved_quantity == reserved
            assert quant.quantity in (Decimal('50'), Decimal('15'))

    def test_a_line_that_fitted_does_not_hold_stock_after_another_is_refused(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        db_session: Session,
        async_engine_fixture: AsyncEngine,
        doc_org: Organization,
        doc_source_location: StorageLocation,
        doc_target_location: StorageLocation,
        h: ModuleTestHelper,
    ) -> None:
        """The first line covers its shelf while the second cannot: the
        refusal takes both the answer and every hold the press made."""
        from app.modules.warehouse.tests.integration._records import shelf_quant

        gouda = h.create_template(doc_org, name='Gouda Cheese')
        sour = h.create_template(doc_org, name='Sour Cream 18%')
        gouda_record = _sow(
            db_session,
            async_engine_fixture,
            doc_org,
            gouda,
            doc_source_location.id,
            Decimal('10'),
        )
        sour_record = _sow(
            db_session,
            async_engine_fixture,
            doc_org,
            sour,
            doc_source_location.id,
            Decimal('1'),
        )

        response = client.post(
            '/api/v1/warehouse/documents/post',
            headers=doc_auth_headers,
            json={
                'type': 'INT',
                'source_location_id': str(doc_source_location.id),
                'target_location_id': str(doc_target_location.id),
                'lines': [
                    {
                        'item_id': str(gouda_record.id),
                        'product_template_id': str(gouda.id),
                        'name': gouda.name,
                        'expected_quantity': 5,
                    },
                    {
                        'item_id': str(sour_record.id),
                        'product_template_id': str(sour.id),
                        'name': sour.name,
                        'expected_quantity': 5,
                    },
                ],
            },
        )

        assert response.status_code == status.HTTP_400_BAD_REQUEST, response.text
        assert response.json()['detail']['code'] == 'DOCUMENT_INSUFFICIENT_STOCK'
        db_session.expire_all()
        gouda_quant = shelf_quant(
            db_session, doc_org.id, gouda.id, doc_source_location.id
        )
        assert gouda_quant.reserved_quantity == Decimal('0')
        assert gouda_quant.quantity == Decimal('10')
