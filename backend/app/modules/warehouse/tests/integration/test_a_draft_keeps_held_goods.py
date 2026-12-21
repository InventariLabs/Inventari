"""A receipt saved as a draft keeps what of the delivery is held back.

The held quantity and its reason stay on the line until the goods are booked:
posting puts that part in quarantine, and a plain count on a receiving session
does not release it.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.modules.warehouse.tests.integration import (
    test_received_damage_is_quarantined as quarantined,
)
from app.modules.warehouse.tests.integration._documents import (
    confirm_document,
    create_document,
)
from app.modules.warehouse.tests.integration.test_received_damage_is_quarantined import (
    _line_of,
    _name_quarantine_shelf,
    _stock_at,
)

pytestmark = pytest.mark.integration

doc_quarantine_location = quarantined.doc_quarantine_location


def _draft(
    client: TestClient,
    headers: dict[str, str],
    partner: Partner,
    target: StorageLocation,
    template: ProductTemplate,
    **line: Any,
) -> dict[str, Any]:
    return create_document(
        client,
        headers,
        {
            'type': 'IN',
            'partner_id': str(partner.id),
            'target_location_id': str(target.id),
            'lines': [
                {
                    'product_template_id': str(template.id),
                    'expected_quantity': 10,
                    **line,
                }
            ],
        },
    )


def _complete_as_planned(
    client: TestClient, headers: dict[str, str], doc_id: str
) -> None:
    resp = client.patch(
        f'/api/v1/warehouse/documents/{doc_id}/complete',
        headers=headers,
        json={'complete_as_planned': True},
    )
    assert resp.status_code == 200, resp.text


class TestTheDraftStatesWhatIsHeld:
    def test_posting_the_saved_draft_quarantines_that_part(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_quarantine_location: StorageLocation,
        doc_template: ProductTemplate,
    ) -> None:
        _name_quarantine_shelf(client, doc_auth_headers, doc_quarantine_location)
        draft = _draft(
            client,
            doc_auth_headers,
            doc_partner,
            doc_target_location,
            doc_template,
            held_quantity=2,
            discrepancy_code='QUALITY_HOLD',
        )
        stored = _line_of(client, doc_auth_headers, draft['id'])
        assert Decimal(stored['held_quantity']) == 2
        assert stored['discrepancy_code'] == 'QUALITY_HOLD'

        confirm_document(client, doc_auth_headers, draft['id'])
        _complete_as_planned(client, doc_auth_headers, draft['id'])

        booked = _line_of(client, doc_auth_headers, draft['id'])
        assert Decimal(booked['done_quantity']) == 10
        assert Decimal(booked['held_quantity']) == 2
        assert (
            _stock_at(client, doc_auth_headers, doc_template, doc_target_location) == 8
        )
        assert (
            _stock_at(client, doc_auth_headers, doc_template, doc_quarantine_location)
            == 2
        )

    def test_editing_the_draft_keeps_what_the_edit_states(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
    ) -> None:
        draft = _draft(
            client, doc_auth_headers, doc_partner, doc_target_location, doc_template
        )
        resp = client.put(
            f'/api/v1/warehouse/documents/{draft["id"]}',
            headers=doc_auth_headers,
            json={
                'lines': [
                    {
                        'product_template_id': str(doc_template.id),
                        'expected_quantity': 10,
                        'held_quantity': 3,
                        'discrepancy_code': 'DAMAGE',
                    }
                ]
            },
        )
        assert resp.status_code == 200, resp.text
        stored = _line_of(client, doc_auth_headers, draft['id'])
        assert Decimal(stored['held_quantity']) == 3
        assert stored['discrepancy_code'] == 'DAMAGE'

    @pytest.mark.parametrize(
        'line',
        [
            {'held_quantity': 11, 'discrepancy_code': 'DAMAGE'},
            {'held_quantity': 2},
            {'held_quantity': 2, 'discrepancy_code': 'SHORTAGE'},
        ],
    )
    def test_a_held_quantity_that_cannot_be_is_refused_on_save(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
        line: dict[str, Any],
    ) -> None:
        resp = client.post(
            '/api/v1/warehouse/documents',
            headers=doc_auth_headers,
            json={
                'type': 'IN',
                'partner_id': str(doc_partner.id),
                'target_location_id': str(doc_target_location.id),
                'lines': [
                    {
                        'product_template_id': str(doc_template.id),
                        'expected_quantity': 10,
                        **line,
                    }
                ],
            },
        )
        assert resp.status_code == 400, resp.text

    def test_the_held_reason_does_not_answer_how_much_arrived(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
    ) -> None:
        draft = _draft(
            client,
            doc_auth_headers,
            doc_partner,
            doc_target_location,
            doc_template,
            held_quantity=2,
            discrepancy_code='DAMAGE',
        )
        confirm_document(client, doc_auth_headers, draft['id'])

        resp = client.patch(
            f'/api/v1/warehouse/documents/{draft["id"]}/complete',
            headers=doc_auth_headers,
        )
        assert resp.status_code == 400, resp.text


class TestCountingADraftThatHoldsGoods:
    @pytest.mark.parametrize(
        ('count', 'held'),
        [
            ({'received_quantity': '10'}, 2),
            # Short: what arrived of the held part stays held, under its
            # reason, whatever the client names for the gap.
            ({'received_quantity': '7', 'discrepancy_code': 'SHORTAGE'}, 2),
            ({'received_quantity': '1'}, 1),
            ({'received_quantity': '10', 'held_quantity': '0'}, 0),
        ],
    )
    def test_the_count_keeps_the_held_part_unless_it_says_otherwise(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
        count: dict[str, str],
        held: int,
    ) -> None:
        draft = _draft(
            client,
            doc_auth_headers,
            doc_partner,
            doc_target_location,
            doc_template,
            held_quantity=2,
            discrepancy_code='QUALITY_HOLD',
        )
        confirm_document(client, doc_auth_headers, draft['id'])
        base = f'/api/v1/warehouse/documents/{draft["id"]}/receiving'
        session = client.post(f'{base}/start', headers=doc_auth_headers).json()
        assert session['lines'][0]['held_quantity'] == 2

        resp = client.post(
            f'{base}/{session["id"]}/short-receive',
            headers=doc_auth_headers,
            json={'line_id': session['lines'][0]['id'], **count},
        )

        assert resp.status_code == 200, resp.text
        line = _line_of(client, doc_auth_headers, draft['id'])
        assert Decimal(line['held_quantity']) == held
        if held:
            assert line['discrepancy_code'] == 'QUALITY_HOLD'
