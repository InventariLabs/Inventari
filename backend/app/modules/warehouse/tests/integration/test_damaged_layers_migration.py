"""Damage written off before layers named it is left out of the advice too.

The savings advice reads the reason on the cost layer to tell accidental
damage from waste planning could have avoided. A write-off or a discard made
before layers carried that reason left the generic one, so the revision that
relabels them has to give the advice the same answer it gives for new ones,
while the totals keep counting every disposal.
"""

from __future__ import annotations

import importlib.util
from pathlib import Path
from types import ModuleType
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.models.item import Item
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.stock_valuation_layer import StockValuationLayer
from app.models.storage_location import StorageLocation
from app.modules.warehouse.tests.integration._documents import (
    complete_document,
    confirm_document,
    create_document,
)

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

API = '/api/v1/warehouse'
_MIGRATION = (
    Path(__file__).resolve().parents[2]
    / 'migrations'
    / 'versions'
    / 'doc_damaged_layers01_data.py'
)


def _load_migration() -> ModuleType:
    spec = importlib.util.spec_from_file_location('doc_damaged_layers01', _MIGRATION)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _post(client: TestClient, headers: dict[str, str], body: dict[str, Any]) -> str:
    created = create_document(client, headers, body)
    doc_id: str = created['id']
    confirm_document(client, headers, doc_id)
    complete_document(client, headers, doc_id)
    return doc_id


def _scrap(
    client: TestClient,
    headers: dict[str, str],
    item: Item,
    shelf: StorageLocation,
    reason_code: str,
) -> str:
    return _post(
        client,
        headers,
        {
            'type': 'SCRAP',
            'source_location_id': str(shelf.id),
            'reason_code': reason_code,
            'lines': [{'item_id': str(item.id), 'expected_quantity': 2}],
        },
    )


def _advice(client: TestClient, headers: dict[str, str]) -> dict[str, Any]:
    response = client.get('/api/v1/stats/cost-analysis', headers=headers)
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def _received(
    client: TestClient,
    headers: dict[str, str],
    shelf: StorageLocation,
    template: ProductTemplate,
    partner: Partner,
    db: Session,
) -> Item:
    """Ten units on the shelf at 12.50 each, with stock value tracked."""
    profile = client.get(f'{API}/profile', headers=headers).json()
    client.put(
        f'{API}/profile',
        headers=headers,
        json={
            **{
                k: v
                for k, v in profile.items()
                if k not in ('id', 'organization_id', 'created_at', 'updated_at')
            },
            'value_tracking_enabled': True,
        },
    ).raise_for_status()
    _post(
        client,
        headers,
        {
            'type': 'IN',
            'partner_id': str(partner.id),
            'target_location_id': str(shelf.id),
            'lines': [
                {
                    'product_template_id': str(template.id),
                    'expected_quantity': 10,
                    'done_quantity': 10,
                    'unit_price': '12.50',
                }
            ],
        },
    )
    return db.scalars(select(Item).where(Item.template_id == template.id)).one()


def _as_before_damage_had_a_reason(db: Session) -> None:
    """Give every layer the shape it had before damage had a reason of its own.

    The outflow and the receipt that undid it both carried the generic one.
    """
    db.execute(
        update(StockValuationLayer)
        .where(StockValuationLayer.reason == 'DAMAGED')
        .values(reason='DISPOSED')
    )
    db.commit()


class TestDamagedLayersMigration:
    def test_old_damage_stays_out_of_the_advice_and_in_the_totals(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
        doc_partner: Partner,
        db_session: Session,
    ) -> None:
        item = _received(
            client,
            doc_auth_headers,
            doc_target_location,
            doc_template,
            doc_partner,
            db_session,
        )

        # Two write-offs (damaged, expired) and one damaged discard, 25.00 each.
        _scrap(client, doc_auth_headers, item, doc_target_location, 'DAMAGED')
        _scrap(client, doc_auth_headers, item, doc_target_location, 'EXPIRED')
        discarded = client.patch(
            f'/api/v1/items/{item.id}/discard',
            headers=doc_auth_headers,
            json={'quantity': '2', 'reason': 'DAMAGED'},
        )
        assert discarded.status_code == 200, discarded.text

        _as_before_damage_had_a_reason(db_session)
        before = _advice(client, doc_auth_headers)
        assert before['savings_opportunities'][0]['wasted_amount'] == pytest.approx(
            75.0, abs=0.01
        )

        _load_migration().relabel(db_session.connection())
        db_session.commit()

        after = _advice(client, doc_auth_headers)
        assert after['total_wasted'] == pytest.approx(75.0, abs=0.01)
        assert [o['wasted_amount'] for o in after['savings_opportunities']] == [
            pytest.approx(25.0, abs=0.01)
        ]
        reasons = sorted(
            str(reason)
            for reason in db_session.scalars(
                select(StockValuationLayer.reason).where(
                    StockValuationLayer.direction == 'OUT'
                )
            )
        )
        assert reasons == ['DAMAGED', 'DAMAGED', 'DISPOSED']

    def test_an_undone_old_damage_does_not_cancel_other_waste(
        self,
        client: TestClient,
        doc_auth_headers: dict[str, str],
        doc_target_location: StorageLocation,
        doc_template: ProductTemplate,
        doc_partner: Partner,
        db_session: Session,
    ) -> None:
        item = _received(
            client,
            doc_auth_headers,
            doc_target_location,
            doc_template,
            doc_partner,
            db_session,
        )
        # A damaged write-off taken back, then an expired one, 25.00 each.
        damaged = _scrap(client, doc_auth_headers, item, doc_target_location, 'DAMAGED')
        undone = client.post(
            f'{API}/documents/{damaged}/undo', headers=doc_auth_headers
        )
        assert undone.status_code == 200, undone.text
        _scrap(client, doc_auth_headers, item, doc_target_location, 'EXPIRED')
        _as_before_damage_had_a_reason(db_session)

        _load_migration().relabel(db_session.connection())
        db_session.commit()

        after = _advice(client, doc_auth_headers)
        assert after['total_wasted'] == pytest.approx(25.0, abs=0.01)
        assert [o['wasted_amount'] for o in after['savings_opportunities']] == [
            pytest.approx(25.0, abs=0.01)
        ]
        reasons = sorted(
            f'{direction} {reason}'
            for direction, reason in db_session.execute(
                select(StockValuationLayer.direction, StockValuationLayer.reason).where(
                    StockValuationLayer.reason.is_not(None)
                )
            )
        )
        assert reasons == ['IN DAMAGED', 'OUT DAMAGED', 'OUT DISPOSED']
