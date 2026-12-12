"""A reorder rule counts the stock of the whole place it names.

A rule set on a warehouse or a zone covers the shelves below it: goods
standing on a child shelf are in the building already, so the alert counts
them and the draft does not buy them again. A reserve shelf keeps its own
role — its stock is proposed as a move to the place, not counted as standing
there already.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Any, cast

import pytest
from fastapi import status
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.models.storage_location import StorageLocation
from app.modules.purchase_orders.models import ReorderRule
from tests.integration._shelf import post_on_shelf

ALERTS_URL = '/api/v1/purchase-orders/replenishment/alerts'
PROPOSAL_URL = '/api/v1/purchase-orders/replenishment/proposals'
DRAFT_POS_URL = '/api/v1/purchase-orders/replenishment/draft-pos'

pytestmark = pytest.mark.usefixtures('frozen_clock')


def _shelf(
    db: Session,
    org: Any,
    user: Any,
    parent: StorageLocation | None,
    name: str,
    *,
    reserve: bool = False,
) -> StorageLocation:
    location = StorageLocation(
        organization_id=org.id,
        name=name,
        parent_id=parent.id if parent is not None else None,
        created_by=user.id,
        settings={'is_reserve': True} if reserve else None,
    )
    db.add(location)
    db.commit()
    db.refresh(location)
    return location


def _rule(
    db: Session,
    org: Any,
    template: Any,
    location: StorageLocation,
    partner_id: Any,
) -> ReorderRule:
    """A rule that keeps 6000 g, tops up to 10000 and promises 8000 of safety."""
    rule = ReorderRule(
        organization_id=org.id,
        product_template_id=template.id,
        storage_location_id=location.id,
        min_quantity=Decimal('6000'),
        max_quantity=Decimal('10000'),
        safety_stock=Decimal('8000'),
        preferred_partner_id=partner_id,
    )
    db.add(rule)
    db.commit()
    db.refresh(rule)
    return rule


def _alert(
    client: TestClient, headers: dict[str, str], rule: ReorderRule
) -> dict[str, Any]:
    response = client.get(ALERTS_URL, headers=headers)
    assert response.status_code == status.HTTP_200_OK, response.text
    found = [
        row
        for row in response.json()['items']
        if row['reorder_rule_id'] == str(rule.id)
    ]
    assert len(found) == 1, response.text
    return cast(dict[str, Any], found[0])


def _draft(
    client: TestClient, headers: dict[str, str], rule: ReorderRule
) -> dict[str, Any]:
    response = client.post(
        DRAFT_POS_URL,
        json={'reorder_rule_ids': [str(rule.id)]},
        headers=headers,
    )
    assert response.status_code == status.HTTP_201_CREATED, response.text
    return cast(dict[str, Any], response.json())


class TestARuleCountsItsWholePlace:
    def test_stock_on_a_child_shelf_is_not_bought_again(
        self,
        client: TestClient,
        po_auth_headers: dict[str, str],
        db_session: Session,
        po_org: Any,
        po_user: Any,
        po_partner: Any,
        po_template: Any,
        po_location: StorageLocation,
    ) -> None:
        shelf = _shelf(db_session, po_org, po_user, po_location, 'Shelf A1')
        rule = _rule(db_session, po_org, po_template, po_location, po_partner.id)
        post_on_shelf(client, po_auth_headers, po_template, po_location.id, '4750')
        post_on_shelf(client, po_auth_headers, po_template, shelf.id, '1000')

        alert = _alert(client, po_auth_headers, rule)
        # 4750 on the warehouse floor and 1000 on the shelf below it: the
        # rule's place holds 5750, so topping up to 10000 buys 4250.
        assert alert['available_quantity'] == 5750.0
        assert alert['shortage'] == 2250.0
        assert alert['suggested_reorder_quantity'] == 4250.0
        assert alert['remaining_to_buy'] == 4250.0

        draft = _draft(client, po_auth_headers, rule)
        assert [
            Decimal(line['quantity_ordered']) for line in draft['created'][0]['lines']
        ] == [Decimal('4250')]

    def test_stock_two_shelves_below_the_place_still_counts(
        self,
        client: TestClient,
        po_auth_headers: dict[str, str],
        db_session: Session,
        po_org: Any,
        po_user: Any,
        po_partner: Any,
        po_template: Any,
        po_location: StorageLocation,
    ) -> None:
        """The whole subtree counts, not the children alone."""
        zone = _shelf(db_session, po_org, po_user, po_location, 'Zone Z')
        bin_shelf = _shelf(db_session, po_org, po_user, zone, 'Bin Z-1')
        rule = _rule(db_session, po_org, po_template, po_location, po_partner.id)
        post_on_shelf(client, po_auth_headers, po_template, po_location.id, '4000')
        post_on_shelf(client, po_auth_headers, po_template, zone.id, '700')
        post_on_shelf(client, po_auth_headers, po_template, bin_shelf.id, '300')

        alert = _alert(client, po_auth_headers, rule)
        # 4000 + 700 + 300: every shelf under the place is its stock.
        assert alert['available_quantity'] == 5000.0
        assert alert['suggested_reorder_quantity'] == 5000.0

    def test_a_child_reserve_shelf_still_fills_the_place_before_buying(
        self,
        client: TestClient,
        po_auth_headers: dict[str, str],
        db_session: Session,
        po_org: Any,
        po_user: Any,
        po_partner: Any,
        po_template: Any,
        po_location: StorageLocation,
    ) -> None:
        reserve = _shelf(
            db_session, po_org, po_user, po_location, 'Reserve R-12', reserve=True
        )
        rule = _rule(db_session, po_org, po_template, po_location, po_partner.id)
        post_on_shelf(client, po_auth_headers, po_template, po_location.id, '4750')
        post_on_shelf(client, po_auth_headers, po_template, reserve.id, '1000')

        alert = _alert(client, po_auth_headers, rule)
        # Reserve is the warehouse's, not the place's own stock: it is
        # proposed as a move first, and only the rest is bought.
        assert alert['available_quantity'] == 4750.0
        assert alert['reserve_available_quantity'] == 1000.0
        assert alert['proposed_move_quantity'] == 1000.0
        assert alert['remaining_to_buy'] == 4250.0

        proposal = client.get(f'{PROPOSAL_URL}/{rule.id}', headers=po_auth_headers)
        assert proposal.status_code == status.HTTP_200_OK, proposal.text
        assert proposal.json()['target_location_id'] == str(po_location.id)
        assert proposal.json()['lines'][0]['source_location_id'] == str(reserve.id)
        assert Decimal(proposal.json()['quantity']) == Decimal('1000')

        draft = _draft(client, po_auth_headers, rule)
        assert [
            Decimal(line['quantity_ordered']) for line in draft['created'][0]['lines']
        ] == [Decimal('4250')]
