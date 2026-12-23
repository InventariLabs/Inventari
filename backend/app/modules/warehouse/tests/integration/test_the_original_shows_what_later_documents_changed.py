"""The original document reflects the corrections and write-offs after it.

A filed receipt stays the row it was; its screen and printout read the
figures and status later documents left behind and name those documents.
"""

from __future__ import annotations

from decimal import Decimal
from io import BytesIO
from typing import Any

import pypdf
import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.item import Item
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.storage_type import StorageType
from app.models.user import User
from app.modules.warehouse.tests.integration._documents import (
    ask_to_complete,
    confirm_document,
    create_document,
)

API = '/api/v1/warehouse'


def _enable_value_tracking(client: TestClient, headers: dict[str, str]) -> None:
    profile = client.get(f'{API}/profile', headers=headers).json()
    resp = client.put(
        f'{API}/profile',
        headers=headers,
        json={
            **{
                key: value
                for key, value in profile.items()
                if key not in ('id', 'organization_id', 'created_at', 'updated_at')
            },
            'value_tracking_enabled': True,
            'default_currency': 'USD',
        },
    )
    assert resp.status_code == status.HTTP_200_OK, resp.text


def _pdf_text(pdf_bytes: bytes) -> str:
    reader = pypdf.PdfReader(BytesIO(pdf_bytes))
    return '\n'.join(page.extract_text() or '' for page in reader.pages)


@pytest.fixture
def doc_quarantine_location(
    h: ModuleTestHelper,
    doc_org: Organization,
    doc_storage_type: StorageType,
    doc_user: User,
) -> StorageLocation:
    return h.create_storage_location(
        doc_org, doc_storage_type, doc_user, name='Quarantine shelf'
    )


@pytest.mark.integration
class TestTheOriginalAfterACorrection:
    def test_the_read_and_the_pdf_show_current_figures_and_status(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
        doc_partner: Partner,
        doc_uom_pcs: Any,
    ) -> None:
        _enable_value_tracking(client, doc_auth_headers)
        created = create_document(
            client,
            doc_auth_headers,
            {
                'type': 'IN',
                'partner_id': str(doc_partner.id),
                'target_location_id': str(doc_target_location.id),
                'lines': [
                    {
                        'product_template_id': str(doc_template.id),
                        'expected_quantity': 48,
                        'unit_price': '4.50',
                        'uom_id': str(doc_uom_pcs.id),
                    }
                ],
            },
        )
        original_id = created['id']
        confirm_document(client, doc_auth_headers, original_id)
        done = ask_to_complete(client, doc_auth_headers, original_id)
        assert done.status_code == status.HTTP_200_OK, done.text
        original_number = done.json()['number']

        before = client.get(
            f'{API}/documents/{original_id}', headers=doc_auth_headers
        ).json()
        assert before['total_gross'] == '216.00'

        correction = client.post(
            f'{API}/corrections',
            headers=doc_auth_headers,
            json={
                'corrects_document_id': original_id,
                'reason_code': 'WRONG_QUANTITY',
                'lines': [
                    {
                        'original_line_number': 1,
                        'quantity_delta': -24,
                    }
                ],
            },
        )
        assert correction.status_code == status.HTTP_201_CREATED, correction.text
        correction_id = correction.json()['id']
        confirmed = confirm_document(client, doc_auth_headers, correction_id)
        correction_number = confirmed['number']
        completed = client.patch(
            f'{API}/documents/{correction_id}/complete',
            headers=doc_auth_headers,
            json={'complete_as_planned': True},
        )
        assert completed.status_code == status.HTTP_200_OK, completed.text

        current = client.get(
            f'{API}/documents/{original_id}', headers=doc_auth_headers
        ).json()
        line = current['lines'][0]
        assert line['done_quantity'] == '24.000', line
        assert line['line_status'] == 'PARTIAL', line
        assert line['line_gross'] == '108.00', line
        assert current['total_net'] == '108.00', current
        assert current['total_gross'] == '108.00', current
        assert [ref['number'] for ref in current['corrections']] == [correction_number]

        listed = client.get(
            f'{API}/documents/{original_id}/corrections',
            headers=doc_auth_headers,
        ).json()['items']
        assert listed[0]['lines'][0]['quantity'] == '-24.000'

        for layout in ('standard', 'pl_pz'):
            changed = client.put(
                f'{API}/profile',
                headers=doc_auth_headers,
                json={'print_template': layout},
            )
            assert changed.status_code == status.HTTP_200_OK, changed.text
            pdf = client.get(
                f'{API}/documents/{original_id}/pdf',
                headers=doc_auth_headers,
                params={'lang': 'pl'},
            )
            assert pdf.status_code == status.HTTP_200_OK, pdf.text
            flat = ' '.join(_pdf_text(pdf.content).split())
            assert correction_number in flat, flat
            assert '108,00 USD' in flat, flat
            assert '216,00 USD' not in flat, flat
            assert original_number in flat


def _receive_held(
    client: TestClient,
    headers: dict[str, str],
    location: StorageLocation,
    partner: Partner,
    lines: list[dict[str, Any]],
) -> str:
    """A completed receipt whose lines are each received with a part held."""
    created = create_document(
        client,
        headers,
        {
            'type': 'IN',
            'partner_id': str(partner.id),
            'target_location_id': str(location.id),
            'lines': [
                {key: value for key, value in line.items() if key != 'held_quantity'}
                for line in lines
            ],
        },
    )
    receipt_id = str(created['id'])
    confirm_document(client, headers, receipt_id)
    completed = client.patch(
        f'{API}/documents/{receipt_id}/complete',
        headers=headers,
        json={
            'lines': [
                {
                    'line_id': filed['id'],
                    'done_quantity': line['expected_quantity'],
                    'held_quantity': line['held_quantity'],
                    'discrepancy_code': 'QUALITY_HOLD',
                    'discrepancy_reason': 'Jar cracked',
                }
                for filed, line in zip(created['lines'], lines, strict=True)
            ]
        },
    )
    assert completed.status_code == status.HTTP_200_OK, completed.text
    return receipt_id


def _scrap(
    client: TestClient,
    headers: dict[str, str],
    location: StorageLocation,
    lines: list[dict[str, Any]],
) -> str:
    posted = client.post(
        f'{API}/documents/post',
        headers=headers,
        json={
            'type': 'SCRAP',
            'reason_code': 'DAMAGED',
            'source_location_id': str(location.id),
            'lines': lines,
        },
    )
    assert posted.status_code == status.HTTP_201_CREATED, posted.text
    return str(posted.json()['number'])


def _held_and_write_offs(
    client: TestClient, headers: dict[str, str], receipt_id: str
) -> tuple[list[str], list[str]]:
    """What each line of a receipt still holds, and the write-offs it names."""
    current = client.get(f'{API}/documents/{receipt_id}', headers=headers).json()
    return (
        [line['held_quantity'] for line in current['lines']],
        [ref['number'] for ref in current['write_offs']],
    )


@pytest.mark.integration
class TestTheOriginalAfterAWriteOff:
    def test_the_read_and_the_pdf_drop_the_quarantine_and_name_the_write_off(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_target_location: StorageLocation,
        doc_quarantine_location: StorageLocation,
        doc_template: ProductTemplate,
        doc_partner: Partner,
        doc_org: Organization,
        db_session: Session,
    ) -> None:
        _enable_value_tracking(client, doc_auth_headers)
        named = client.put(
            f'{API}/profile',
            headers=doc_auth_headers,
            json={'quarantine_location_id': str(doc_quarantine_location.id)},
        )
        assert named.status_code == status.HTTP_200_OK, named.text

        created = create_document(
            client,
            doc_auth_headers,
            {
                'type': 'IN',
                'partner_id': str(doc_partner.id),
                'target_location_id': str(doc_target_location.id),
                'lines': [
                    {
                        'product_template_id': str(doc_template.id),
                        'expected_quantity': 5,
                        'unit_price': '6.50',
                    }
                ],
            },
        )
        receipt_id = created['id']
        line_id = created['lines'][0]['id']
        confirmed = confirm_document(client, doc_auth_headers, receipt_id)
        assert confirmed['status'] == 'CONFIRMED'
        completed = client.patch(
            f'{API}/documents/{receipt_id}/complete',
            headers=doc_auth_headers,
            json={
                'lines': [
                    {
                        'line_id': line_id,
                        'done_quantity': 5,
                        'held_quantity': 1,
                        'discrepancy_code': 'QUALITY_HOLD',
                        'discrepancy_reason': 'Jar cracked',
                    }
                ]
            },
        )
        assert completed.status_code == status.HTTP_200_OK, completed.text

        waiting = client.get(
            f'{API}/documents/{receipt_id}', headers=doc_auth_headers
        ).json()
        assert waiting['lines'][0]['held_quantity'] == '1.000'
        assert waiting['lines'][0]['line_status'] == 'EXCEPTION'
        assert waiting['write_offs'] == []

        db_session.expire_all()
        held = db_session.scalars(
            select(Item).where(
                Item.organization_id == doc_org.id,
                Item.template_id == doc_template.id,
                Item.storage_location_id == doc_quarantine_location.id,
            )
        ).one()

        scrap_posted = client.post(
            f'{API}/documents/post',
            headers=doc_auth_headers,
            json={
                'type': 'SCRAP',
                'reason_code': 'DAMAGED',
                'source_location_id': str(doc_quarantine_location.id),
                'lines': [{'item_id': str(held.id), 'expected_quantity': 1}],
            },
        )
        assert scrap_posted.status_code == status.HTTP_201_CREATED, scrap_posted.text
        scrap_number = scrap_posted.json()['number']

        current = client.get(
            f'{API}/documents/{receipt_id}', headers=doc_auth_headers
        ).json()
        line = current['lines'][0]
        assert line['held_quantity'] == '0.000', line
        assert line['discrepancy_code'] is None, line
        assert line['discrepancy_reason'] is None, line
        assert line['line_status'] == 'DONE', line
        assert [ref['number'] for ref in current['write_offs']] == [scrap_number]

        pdf = client.get(
            f'{API}/documents/{receipt_id}/pdf',
            headers=doc_auth_headers,
            params={'lang': 'pl'},
        )
        assert pdf.status_code == status.HTTP_200_OK, pdf.text
        flat = ' '.join(_pdf_text(pdf.content).split())
        assert scrap_number in flat, flat
        assert 'W kwarantannie' not in flat, flat
        assert 'Wyjątek' not in flat, flat

    @pytest.mark.parametrize(
        ('lot_field', 'lot_name'),
        [('batch_number', 'JAR-8424'), ('serial_number', 'SN-8424')],
    )
    def test_a_batch_tracked_receipt_drops_the_hold_and_links_the_write_off(
        self,
        lot_field: str,
        lot_name: str,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
        doc_partner: Partner,
        doc_org: Organization,
        db_session: Session,
    ) -> None:
        _enable_value_tracking(client, doc_auth_headers)
        created = create_document(
            client,
            doc_auth_headers,
            {
                'type': 'IN',
                'partner_id': str(doc_partner.id),
                'target_location_id': str(doc_target_location.id),
                'lines': [
                    {
                        'product_template_id': str(doc_template.id),
                        'expected_quantity': 1,
                        'unit_price': '6.50',
                        lot_field: lot_name,
                    }
                ],
            },
        )
        receipt_id = created['id']
        line_id = created['lines'][0]['id']
        confirm_document(client, doc_auth_headers, receipt_id)
        completed = client.patch(
            f'{API}/documents/{receipt_id}/complete',
            headers=doc_auth_headers,
            json={
                'lines': [
                    {
                        'line_id': line_id,
                        'done_quantity': 1,
                        'held_quantity': 1,
                        'discrepancy_code': 'QUALITY_HOLD',
                        'discrepancy_reason': 'Jar cracked',
                    }
                ]
            },
        )
        assert completed.status_code == status.HTTP_200_OK, completed.text

        waiting = client.get(
            f'{API}/documents/{receipt_id}', headers=doc_auth_headers
        ).json()
        assert waiting['lines'][0]['held_quantity'] == '1.000'
        assert waiting['lines'][0]['line_status'] == 'EXCEPTION'
        assert waiting['write_offs'] == []

        db_session.expire_all()
        held = db_session.scalars(
            select(Item).where(
                Item.organization_id == doc_org.id,
                Item.template_id == doc_template.id,
                Item.storage_location_id == doc_target_location.id,
                Item.lot_id.is_not(None),
            )
        ).one()

        scrap_posted = client.post(
            f'{API}/documents/post',
            headers=doc_auth_headers,
            json={
                'type': 'SCRAP',
                'reason_code': 'DAMAGED',
                'source_location_id': str(doc_target_location.id),
                'lines': [{'item_id': str(held.id), 'expected_quantity': 1}],
            },
        )
        assert scrap_posted.status_code == status.HTTP_201_CREATED, scrap_posted.text
        scrap_number = scrap_posted.json()['number']

        current = client.get(
            f'{API}/documents/{receipt_id}', headers=doc_auth_headers
        ).json()
        line = current['lines'][0]
        assert line['held_quantity'] == '0.000', line
        assert line['discrepancy_code'] is None, line
        assert line['discrepancy_reason'] is None, line
        assert line['line_status'] == 'DONE', line
        assert [ref['number'] for ref in current['write_offs']] == [scrap_number]

        pdf = client.get(
            f'{API}/documents/{receipt_id}/pdf',
            headers=doc_auth_headers,
            params={'lang': 'pl'},
        )
        assert pdf.status_code == status.HTTP_200_OK, pdf.text
        flat = ' '.join(_pdf_text(pdf.content).split())
        assert scrap_number in flat, flat
        assert 'W kwarantannie' not in flat, flat
        assert 'Wyjątek' not in flat, flat

    @pytest.mark.parametrize(
        ('held_quantity', 'expected_held', 'expected_status', 'cleared'),
        [
            (1, '0.000', 'DONE', True),
            (3, '2.000', 'EXCEPTION', False),
        ],
    )
    def test_a_partial_write_off_of_a_batch_lot_leaves_only_what_is_still_held(
        self,
        held_quantity: int,
        expected_held: str,
        expected_status: str,
        cleared: bool,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
        doc_partner: Partner,
        doc_org: Organization,
        db_session: Session,
    ) -> None:
        _enable_value_tracking(client, doc_auth_headers)
        created = create_document(
            client,
            doc_auth_headers,
            {
                'type': 'IN',
                'partner_id': str(doc_partner.id),
                'target_location_id': str(doc_target_location.id),
                'lines': [
                    {
                        'product_template_id': str(doc_template.id),
                        'expected_quantity': 3,
                        'unit_price': '2.00',
                        'batch_number': 'P-0042',
                    }
                ],
            },
        )
        receipt_id = created['id']
        line_id = created['lines'][0]['id']
        confirm_document(client, doc_auth_headers, receipt_id)
        completed = client.patch(
            f'{API}/documents/{receipt_id}/complete',
            headers=doc_auth_headers,
            json={
                'lines': [
                    {
                        'line_id': line_id,
                        'done_quantity': 3,
                        'held_quantity': held_quantity,
                        'discrepancy_code': 'QUALITY_HOLD',
                        'discrepancy_reason': 'Jar cracked',
                    }
                ]
            },
        )
        assert completed.status_code == status.HTTP_200_OK, completed.text

        db_session.expire_all()
        held = db_session.scalars(
            select(Item).where(
                Item.organization_id == doc_org.id,
                Item.template_id == doc_template.id,
                Item.storage_location_id == doc_target_location.id,
                Item.lot_id.is_not(None),
            )
        ).one()
        scrap_posted = client.post(
            f'{API}/documents/post',
            headers=doc_auth_headers,
            json={
                'type': 'SCRAP',
                'reason_code': 'DAMAGED',
                'source_location_id': str(doc_target_location.id),
                'lines': [{'item_id': str(held.id), 'expected_quantity': 1}],
            },
        )
        assert scrap_posted.status_code == status.HTTP_201_CREATED, scrap_posted.text
        scrap_number = scrap_posted.json()['number']

        current = client.get(
            f'{API}/documents/{receipt_id}', headers=doc_auth_headers
        ).json()
        line = current['lines'][0]
        assert line['held_quantity'] == expected_held, line
        assert line['line_status'] == expected_status, line
        if cleared:
            assert line['discrepancy_code'] is None, line
            assert line['discrepancy_reason'] is None, line
        else:
            assert line['discrepancy_code'] == 'QUALITY_HOLD', line
        assert [ref['number'] for ref in current['write_offs']] == [scrap_number]

        pdf = client.get(
            f'{API}/documents/{receipt_id}/pdf',
            headers=doc_auth_headers,
            params={'lang': 'pl'},
        )
        assert pdf.status_code == status.HTTP_200_OK, pdf.text
        flat = ' '.join(_pdf_text(pdf.content).split())
        assert scrap_number in flat, flat
        if cleared:
            assert 'W kwarantannie' not in flat, flat
            assert 'Wyjątek' not in flat, flat
        else:
            assert 'W kwarantannie: 2' in flat, flat
            assert 'Wyjątek' in flat, flat

    @pytest.mark.parametrize(
        ('scrapped', 'older', 'newer'),
        [
            ([1], ('1.000', [0]), ('2.000', [])),
            ([1, 1], ('0.000', [0, 1]), ('2.000', [])),
            ([3], ('0.000', [0]), ('1.000', [0])),
            ([2, 1], ('0.000', [0]), ('1.000', [1])),
        ],
    )
    def test_receipts_sharing_a_batch_give_up_each_written_off_unit_once(
        self,
        scrapped: list[int],
        older: tuple[str, list[int]],
        newer: tuple[str, list[int]],
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
        doc_partner: Partner,
        doc_org: Organization,
        db_session: Session,
    ) -> None:
        """A written-off unit leaves one receipt's hold, the oldest first.

        A receipt names only the write-offs that took something it held.
        """
        line = {
            'product_template_id': str(doc_template.id),
            'expected_quantity': 3,
            'held_quantity': 2,
            'batch_number': 'P-0044',
        }
        receipts = [
            _receive_held(
                client, doc_auth_headers, doc_target_location, doc_partner, [line]
            )
            for _ in range(2)
        ]
        db_session.expire_all()
        record = db_session.scalars(
            select(Item).where(
                Item.organization_id == doc_org.id,
                Item.template_id == doc_template.id,
                Item.lot_id.is_not(None),
            )
        ).one()
        numbers = [
            _scrap(
                client,
                doc_auth_headers,
                doc_target_location,
                [{'item_id': str(record.id), 'expected_quantity': quantity}],
            )
            for quantity in scrapped
        ]

        for receipt_id, (held, named) in zip(receipts, (older, newer), strict=True):
            assert _held_and_write_offs(client, doc_auth_headers, receipt_id) == (
                [held],
                [numbers[index] for index in named],
            )

    def test_a_write_off_releasing_a_batchless_hold_too_stays_named(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_quarantine_location: StorageLocation,
        doc_template: ProductTemplate,
        doc_partner: Partner,
        doc_org: Organization,
        doc_user: User,
        h: ModuleTestHelper,
        db_session: Session,
    ) -> None:
        """A receipt keeps naming a write-off that released its batchless goods
        even when the batch unit on the same write-off left an older receipt."""
        # Received onto the quarantine shelf, both kinds stand on one shelf
        # and one write-off can take both.
        named = client.put(
            f'{API}/profile',
            headers=doc_auth_headers,
            json={'quarantine_location_id': str(doc_quarantine_location.id)},
        )
        assert named.status_code == status.HTTP_200_OK, named.text
        plain = h.create_template(doc_org, name='Loose lids')
        batch_line = {
            'product_template_id': str(doc_template.id),
            'expected_quantity': 2,
            'held_quantity': 1,
            'batch_number': 'P-0044',
        }
        plain_line = {
            'product_template_id': str(plain.id),
            'expected_quantity': 2,
            'held_quantity': 1,
        }
        older = _receive_held(
            client, doc_auth_headers, doc_quarantine_location, doc_partner, [batch_line]
        )
        newer = _receive_held(
            client,
            doc_auth_headers,
            doc_quarantine_location,
            doc_partner,
            [batch_line, plain_line],
        )
        db_session.expire_all()
        records = db_session.scalars(
            select(Item).where(
                Item.organization_id == doc_org.id,
                Item.storage_location_id == doc_quarantine_location.id,
            )
        ).all()
        by_template = {record.template_id: record for record in records}
        number = _scrap(
            client,
            doc_auth_headers,
            doc_quarantine_location,
            [
                {
                    'item_id': str(by_template[doc_template.id].id),
                    'expected_quantity': 1,
                },
                # All of the loose goods: a batchless hold gives way only to
                # what the free stock cannot cover.
                {'item_id': str(by_template[plain.id].id), 'expected_quantity': 2},
            ],
        )

        assert _held_and_write_offs(client, doc_auth_headers, older) == (
            ['0.000'],
            [number],
        )
        assert _held_and_write_offs(client, doc_auth_headers, newer) == (
            ['1.000', '0.000'],
            [number],
        )


@pytest.mark.integration
class TestTheOriginalAfterAnUndo:
    def test_an_undone_receipt_keeps_its_filed_figures_and_done_status(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
        doc_partner: Partner,
    ) -> None:
        _enable_value_tracking(client, doc_auth_headers)
        created = create_document(
            client,
            doc_auth_headers,
            {
                'type': 'IN',
                'partner_id': str(doc_partner.id),
                'target_location_id': str(doc_target_location.id),
                'lines': [
                    {
                        'product_template_id': str(doc_template.id),
                        'expected_quantity': 5,
                        'unit_price': '4.00',
                    }
                ],
            },
        )
        original_id = created['id']
        confirm_document(client, doc_auth_headers, original_id)
        done = ask_to_complete(client, doc_auth_headers, original_id)
        assert done.status_code == status.HTTP_200_OK, done.text
        original_number = done.json()['number']

        undone = client.post(
            f'{API}/documents/{original_id}/undo', headers=doc_auth_headers
        )
        assert undone.status_code == status.HTTP_200_OK, undone.text
        reversal_number = undone.json()['number']

        current = client.get(
            f'{API}/documents/{original_id}', headers=doc_auth_headers
        ).json()
        line = current['lines'][0]
        assert line['done_quantity'] == '5.000', line
        assert line['line_status'] == 'DONE', line
        assert Decimal(str(line['correction_delta'])) == Decimal('0'), line
        assert Decimal(str(line['corrected_quantity'])) == Decimal('5'), line
        assert line['line_gross'] == '20.00', line
        assert current['total_gross'] == '20.00', current
        assert current['reversed_by_number'] == reversal_number, current
        assert current['corrections'] == [], current

        pdf = client.get(
            f'{API}/documents/{original_id}/pdf',
            headers=doc_auth_headers,
            params={'lang': 'pl'},
        )
        assert pdf.status_code == status.HTTP_200_OK, pdf.text
        flat = ' '.join(_pdf_text(pdf.content).split())
        assert original_number in flat, flat
        assert 'Wykonano' in flat, flat
        assert 'Oczekuje' not in flat, flat
        assert 'Do zapłaty 0,00 USD' not in flat, flat
        assert 'Do zapłaty 20,00 USD' in flat, flat


@pytest.mark.integration
class TestTheOriginalAfterAReturn:
    def test_a_completed_return_leaves_the_original_figures_as_filed(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
        doc_partner: Partner,
    ) -> None:
        _enable_value_tracking(client, doc_auth_headers)
        created = create_document(
            client,
            doc_auth_headers,
            {
                'type': 'IN',
                'partner_id': str(doc_partner.id),
                'target_location_id': str(doc_target_location.id),
                'lines': [
                    {
                        'product_template_id': str(doc_template.id),
                        'expected_quantity': 10,
                        'unit_price': '2.00',
                    }
                ],
            },
        )
        original_id = created['id']
        confirm_document(client, doc_auth_headers, original_id)
        done = ask_to_complete(client, doc_auth_headers, original_id)
        assert done.status_code == status.HTTP_200_OK, done.text

        returned = client.post(
            f'{API}/documents/{original_id}/return',
            headers=doc_auth_headers,
            json={
                'reason_code': 'DAMAGED',
                'lines': [{'original_line_number': 1, 'return_quantity': 3}],
            },
        )
        assert returned.status_code == status.HTTP_201_CREATED, returned.text
        return_id = returned.json()['id']
        confirm_document(client, doc_auth_headers, return_id)
        return_done = ask_to_complete(client, doc_auth_headers, return_id)
        assert return_done.status_code == status.HTTP_200_OK, return_done.text
        return_number = return_done.json()['number']

        current = client.get(
            f'{API}/documents/{original_id}', headers=doc_auth_headers
        ).json()
        line = current['lines'][0]
        assert line['done_quantity'] == '10.000', line
        assert line['line_status'] == 'DONE', line
        assert current['total_gross'] == '20.00', current
        assert current['corrections'] == [], current
        assert [ref['number'] for ref in current['returns']] == [return_number]
        assert current['reversed_by_number'] is None, current

    def test_a_completed_return_of_an_issue_leaves_the_dispatch_as_filed(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_target_location: StorageLocation,
        doc_source_location: StorageLocation,
        doc_template: ProductTemplate,
        doc_partner: Partner,
        doc_stock_item: Item,
    ) -> None:
        _enable_value_tracking(client, doc_auth_headers)
        created = create_document(
            client,
            doc_auth_headers,
            {
                'type': 'OUT',
                'partner_id': str(doc_partner.id),
                'source_location_id': str(doc_source_location.id),
                'target_location_id': str(doc_target_location.id),
                'lines': [
                    {
                        'item_id': str(doc_stock_item.id),
                        'product_template_id': str(doc_template.id),
                        'expected_quantity': 5,
                        'unit_price': '4.00',
                    }
                ],
            },
        )
        original_id = created['id']
        confirm_document(client, doc_auth_headers, original_id)
        done = ask_to_complete(client, doc_auth_headers, original_id)
        assert done.status_code == status.HTTP_200_OK, done.text
        original_number = done.json()['number']

        returned = client.post(
            f'{API}/documents/{original_id}/return',
            headers=doc_auth_headers,
            json={
                'reason_code': 'DAMAGED',
                'lines': [{'original_line_number': 1, 'return_quantity': 5}],
            },
        )
        assert returned.status_code == status.HTTP_201_CREATED, returned.text
        return_id = returned.json()['id']
        confirm_document(client, doc_auth_headers, return_id)
        return_done = ask_to_complete(client, doc_auth_headers, return_id)
        assert return_done.status_code == status.HTTP_200_OK, return_done.text
        return_number = return_done.json()['number']

        current = client.get(
            f'{API}/documents/{original_id}', headers=doc_auth_headers
        ).json()
        line = current['lines'][0]
        assert line['done_quantity'] == '5.000', line
        assert line['line_status'] == 'DONE', line
        assert current['total_gross'] == '20.00', current
        assert current['corrections'] == [], current
        assert [ref['number'] for ref in current['returns']] == [return_number]

        pdf = client.get(
            f'{API}/documents/{original_id}/pdf',
            headers=doc_auth_headers,
            params={'lang': 'pl'},
        )
        assert pdf.status_code == status.HTTP_200_OK, pdf.text
        flat = ' '.join(_pdf_text(pdf.content).split())
        assert original_number in flat, flat
        assert '20,00 USD' in flat, flat
        assert 'Do zapłaty 0,00 USD' not in flat, flat
        assert 'Oczekuje' not in flat, flat


@pytest.mark.integration
class TestTheOriginalAfterATransferReleasesAQuarantineHold:
    def test_a_transfer_off_the_quarantine_clears_the_held_figure(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_target_location: StorageLocation,
        doc_source_location: StorageLocation,
        doc_quarantine_location: StorageLocation,
        doc_template: ProductTemplate,
        doc_partner: Partner,
        doc_org: Organization,
        db_session: Session,
    ) -> None:
        _enable_value_tracking(client, doc_auth_headers)
        named = client.put(
            f'{API}/profile',
            headers=doc_auth_headers,
            json={'quarantine_location_id': str(doc_quarantine_location.id)},
        )
        assert named.status_code == status.HTTP_200_OK, named.text
        created = create_document(
            client,
            doc_auth_headers,
            {
                'type': 'IN',
                'partner_id': str(doc_partner.id),
                'target_location_id': str(doc_target_location.id),
                'lines': [
                    {
                        'product_template_id': str(doc_template.id),
                        'expected_quantity': 5,
                    }
                ],
            },
        )
        receipt_id = created['id']
        line_id = created['lines'][0]['id']
        confirm_document(client, doc_auth_headers, receipt_id)
        completed = client.patch(
            f'{API}/documents/{receipt_id}/complete',
            headers=doc_auth_headers,
            json={
                'lines': [
                    {
                        'line_id': line_id,
                        'done_quantity': 5,
                        'held_quantity': 1,
                        'discrepancy_code': 'QUALITY_HOLD',
                        'discrepancy_reason': 'Jar cracked',
                    }
                ]
            },
        )
        assert completed.status_code == status.HTTP_200_OK, completed.text

        db_session.expire_all()
        held = db_session.scalars(
            select(Item).where(
                Item.organization_id == doc_org.id,
                Item.template_id == doc_template.id,
                Item.storage_location_id == doc_quarantine_location.id,
            )
        ).one()
        transfer = create_document(
            client,
            doc_auth_headers,
            {
                'type': 'INT',
                'source_location_id': str(doc_quarantine_location.id),
                'target_location_id': str(doc_source_location.id),
                'lines': [{'item_id': str(held.id), 'expected_quantity': 1}],
            },
        )
        transfer_id = transfer['id']
        confirm_document(client, doc_auth_headers, transfer_id)
        transfer_done = ask_to_complete(client, doc_auth_headers, transfer_id)
        assert transfer_done.status_code == status.HTTP_200_OK, transfer_done.text

        current = client.get(
            f'{API}/documents/{receipt_id}', headers=doc_auth_headers
        ).json()
        line = current['lines'][0]
        assert line['held_quantity'] == '0.000', line
        assert line['discrepancy_code'] is None, line
        assert line['line_status'] == 'DONE', line
        assert current['write_offs'] == []
