"""A document completed ahead of its date is filed under the day the goods moved.

The date of an open document is the day it is planned for. Once completed it
says when the goods moved, which is never a day still to come.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi import status
from fastapi.testclient import TestClient

from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation

from ._documents import (
    ask_to_complete,
    complete_document,
    confirm_document,
    create_document,
)

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]


def _a_confirmed_receipt(
    client: TestClient,
    headers: dict[str, str],
    partner: Partner,
    shelf: StorageLocation,
    template: ProductTemplate,
    days_ahead: int,
) -> dict[str, Any]:
    day = datetime.now(UTC).date() + timedelta(days=days_ahead)
    draft = create_document(
        client,
        headers,
        {
            'type': 'IN',
            'partner_id': str(partner.id),
            'target_location_id': str(shelf.id),
            'scheduled_date': day.isoformat(),
            'lines': [
                {'product_template_id': str(template.id), 'expected_quantity': '2'}
            ],
        },
    )
    return confirm_document(client, headers, draft['id'])


class TestGoodsCannotMoveOnADayToCome:
    def test_a_receipt_arriving_early_is_filed_today(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
    ) -> None:
        planned = _a_confirmed_receipt(
            client,
            doc_auth_headers,
            doc_partner,
            doc_target_location,
            doc_template,
            days_ahead=400,
        )

        done = complete_document(client, doc_auth_headers, planned['id'])

        today = datetime.now(UTC).date()
        assert done['scheduled_date'] == today.isoformat()
        assert done['number'].startswith(f'IN/{today.year}/')

    def test_a_receipt_completed_after_its_day_keeps_it(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
    ) -> None:
        """A date in the past may be the day a delivery is entered for."""
        planned = _a_confirmed_receipt(
            client,
            doc_auth_headers,
            doc_partner,
            doc_target_location,
            doc_template,
            days_ahead=-1,
        )

        done = complete_document(client, doc_auth_headers, planned['id'])

        assert done['scheduled_date'] == planned['scheduled_date']
        assert done['number'] == planned['number']

    def test_an_early_arrival_is_refused_when_this_month_is_closed(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_partner: Partner,
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
    ) -> None:
        planned = _a_confirmed_receipt(
            client,
            doc_auth_headers,
            doc_partner,
            doc_target_location,
            doc_template,
            days_ahead=400,
        )
        today = datetime.now(UTC).date()
        closed = client.post(
            f'/api/v1/warehouse/periods/{today.year}/{today.month}/close',
            headers=doc_auth_headers,
        )
        assert closed.status_code == status.HTTP_200_OK, closed.text

        refused = ask_to_complete(client, doc_auth_headers, planned['id'])

        assert refused.status_code == status.HTTP_409_CONFLICT, refused.text
        assert refused.json()['detail']['code'] == 'PERIOD_CLOSED'
