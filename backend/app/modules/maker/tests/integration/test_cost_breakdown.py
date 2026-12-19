"""Integration tests for cost rollup and breakdown."""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.testing import ShelfRow
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.stock_valuation_layer import StockValuationLayer
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from app.modules.maker.models import BoMLine, MakerRecipe
from tests.integration._shelf import post_on_shelf

pytestmark = pytest.mark.integration


def _uom(db_session: Session, symbol: str) -> Uom:
    uom = db_session.scalars(select(Uom).where(Uom.symbol == symbol)).first()
    assert uom is not None, f'the seed has no {symbol!r} unit'
    return uom


def _make_template(
    db_session: Session,
    org: Organization,
    *,
    name: str,
    removal_strategy: str = 'FIFO',
    uom_id: UUID | None = None,
) -> ProductTemplate:
    template = ProductTemplate(
        organization_id=org.id,
        name=name,
        sku=f'SKU-{uuid.uuid4().hex[:8]}',
        removal_strategy=removal_strategy,
        uom_id=uom_id,
    )
    db_session.add(template)
    db_session.commit()
    db_session.refresh(template)
    return template


def _ensure_recipe(
    db_session: Session,
    org: Organization,
    template_id: UUID,
    *,
    batch_yield_qty: str = '1',
) -> MakerRecipe:
    """Get or create a default recipe for template_id."""
    existing = (
        db_session.query(MakerRecipe)
        .filter(
            MakerRecipe.organization_id == org.id,
            MakerRecipe.output_template_id == template_id,
            MakerRecipe.is_default.is_(True),
        )
        .first()
    )
    if existing:
        return existing
    recipe = MakerRecipe(
        organization_id=org.id,
        output_template_id=template_id,
        name='Test',
        batch_yield_qty=Decimal(batch_yield_qty),
        is_default=True,
    )
    db_session.add(recipe)
    db_session.commit()
    db_session.refresh(recipe)
    return recipe


def _make_bom_line(
    db_session: Session,
    org: Organization,
    *,
    parent_id: UUID,
    child_id: UUID,
    qty: str = '1.0',
    unit: str = 'kg',
) -> BoMLine:
    recipe = _ensure_recipe(db_session, org, parent_id)
    line = BoMLine(
        organization_id=org.id,
        recipe_id=recipe.id,
        parent_template_id=parent_id,
        child_template_id=child_id,
        qty_per_batch=Decimal(qty),
        unit=unit,
    )
    db_session.add(line)
    db_session.commit()
    db_session.refresh(line)
    return line


def _seed_valuation(
    db_session: Session,
    *,
    org_id: UUID,
    template_id: UUID,
    qty: str,
    unit_cost: str,
) -> StockValuationLayer:
    cost_dec = Decimal(unit_cost)
    layer = StockValuationLayer(
        organization_id=org_id,
        product_template_id=template_id,
        quantity=Decimal(qty),
        remaining_qty=Decimal(qty),
        unit_cost=cost_dec,
        total_value=Decimal(qty) * cost_dec,
        direction='IN',
    )
    db_session.add(layer)
    db_session.commit()
    db_session.refresh(layer)
    return layer


class TestCostRollupAndBreakdown:
    """Verify AVCO × effective_qty across the BOM and percentage breakdown."""

    def test_breakdown_percentages_sum_to_100(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        db_session: Session,
    ) -> None:
        soup = _make_template(db_session, mk_org, name='Soup')
        carrot = _make_template(db_session, mk_org, name='Carrots')
        potato = _make_template(db_session, mk_org, name='Potatoes')

        # Carrots 10 @ 2 = 20; Potatoes 10 @ 3 = 30. Total = 50.
        _seed_valuation(
            db_session,
            org_id=mk_org.id,
            template_id=carrot.id,
            qty='10.00',
            unit_cost='2.00',
        )
        _seed_valuation(
            db_session,
            org_id=mk_org.id,
            template_id=potato.id,
            qty='10.00',
            unit_cost='3.00',
        )
        _make_bom_line(
            db_session,
            mk_org,
            parent_id=soup.id,
            child_id=carrot.id,
            qty='1.0',
        )
        _make_bom_line(
            db_session,
            mk_org,
            parent_id=soup.id,
            child_id=potato.id,
            qty='1.0',
        )

        response = client.get(
            f'/api/v1/maker/breakdown/{soup.id}?qty=10',
            headers=mk_auth_headers,
        )
        assert response.status_code == 200, response.text
        body = response.json()
        assert Decimal(body['total_cost']) == Decimal('50.00')

        # Each ingredient entry carries its display name (FE renders names).
        names = {
            entry['child_template_id']: entry['child_template_name']
            for entry in body['entries']
        }
        assert names[str(carrot.id)] == 'Carrots'
        assert names[str(potato.id)] == 'Potatoes'

        percentages = [Decimal(p['percentage_of_total']) for p in body['entries']]
        # Allow tiny float quantize drift; sum must be ≈100.
        total_pct = sum(percentages)
        assert abs(total_pct - Decimal('100.00')) < Decimal('0.05')

    def test_breakdown_missing_cost_marks_template(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        db_session: Session,
    ) -> None:
        soup = _make_template(db_session, mk_org, name='Soup')
        carrot = _make_template(db_session, mk_org, name='Carrots')
        # No valuation layer for carrot — missing_cost_lines must list it.
        _make_bom_line(
            db_session,
            mk_org,
            parent_id=soup.id,
            child_id=carrot.id,
            qty='1.0',
        )

        response = client.get(
            f'/api/v1/maker/breakdown/{soup.id}?qty=10',
            headers=mk_auth_headers,
        )
        assert response.status_code == 200
        body = response.json()
        assert body['missing_cost_lines'] == [str(carrot.id)]
        entry = body['entries'][0]
        assert entry['cost'] is None
        assert entry['percentage_of_total'] is None
        assert entry['cost_source'] == 'none'
        assert entry['child_template_name'] == 'Carrots'

    def test_a_gram_rate_keeps_its_places_on_the_draft_table(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        db_session: Session,
    ) -> None:
        """Salt at 0.007 a gram stays 0.007 beside its 0.47 line.

        The draft's table costs a 67.5 g line at 0.4725 and shows 0.47. A rate
        rounded to the currency's two places read 0.01 there, which prices the
        same line at 0.68 — a figure that contradicts the line under it.
        """
        gram = _uom(db_session, 'g')
        broth = _make_template(db_session, mk_org, name='Broth', uom_id=gram.id)
        salt = _make_template(db_session, mk_org, name='Salt', uom_id=gram.id)
        _ensure_recipe(db_session, mk_org, broth.id, batch_yield_qty='675')
        _make_bom_line(
            db_session,
            mk_org,
            parent_id=broth.id,
            child_id=salt.id,
            qty='67.5',
            unit='g',
        )
        _seed_valuation(
            db_session,
            org_id=mk_org.id,
            template_id=salt.id,
            qty='1000',
            unit_cost='0.007',
        )

        response = client.get(
            f'/api/v1/maker/breakdown/{broth.id}?qty=675',
            headers=mk_auth_headers,
        )

        assert response.status_code == 200, response.text
        body = response.json()
        entry = body['entries'][0]
        assert Decimal(entry['unit_cost']) == Decimal('0.007')
        assert Decimal(entry['cost']) == Decimal('0.47')
        # The output's rate is the rounded total over the batch: 0.47 / 675.
        assert Decimal(body['unit_cost']) == Decimal('0.000696')

    def test_the_preview_of_a_run_costs_what_the_breakdown_of_its_quantity_costs(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        mk_output_loc: StorageLocation,
        db_session: Session,
    ) -> None:
        """The run form's preview and the catalogue's breakdown read one costing.

        Same product, same quantity: the same total and, per ingredient, the
        same quantity taken.
        """
        soup = _make_template(db_session, mk_org, name='Soup')
        carrot = _make_template(db_session, mk_org, name='Carrots')
        potato = _make_template(db_session, mk_org, name='Potatoes')
        _seed_valuation(
            db_session,
            org_id=mk_org.id,
            template_id=carrot.id,
            qty='50.00',
            unit_cost='2.00',
        )
        _make_bom_line(
            db_session, mk_org, parent_id=soup.id, child_id=carrot.id, qty='2.0'
        )
        _make_bom_line(
            db_session, mk_org, parent_id=soup.id, child_id=potato.id, qty='0.5'
        )

        breakdown = client.get(
            f'/api/v1/maker/breakdown/{soup.id}?qty=5', headers=mk_auth_headers
        )
        preview = client.post(
            '/api/v1/maker/production/orders/preview',
            headers=mk_auth_headers,
            json={
                'output_template_id': str(soup.id),
                'planned_qty': '5.000',
                'output_location_id': str(mk_output_loc.id),
            },
        )

        assert breakdown.status_code == 200, breakdown.text
        assert preview.status_code == 200, preview.text

        def taken(body: dict[str, Any]) -> dict[str, Decimal]:
            return {
                entry['child_template_id']: Decimal(entry['consumed_qty'])
                for entry in body['entries']
            }

        assert taken(preview.json()) == taken(breakdown.json())
        assert taken(breakdown.json()) == {
            str(carrot.id): Decimal('10'),
            str(potato.id): Decimal('2.5'),
        }
        assert Decimal(preview.json()['total_cost']) == Decimal(
            breakdown.json()['total_cost']
        )

    def test_preview_endpoint_returns_no_state_change(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        mk_input_loc: StorageLocation,
        mk_output_loc: StorageLocation,
        db_session: Session,
    ) -> None:
        # Preview must NOT consume any stock — verify the shelf is unchanged.
        soup = _make_template(db_session, mk_org, name='Soup')
        carrot = _make_template(db_session, mk_org, name='Carrot')
        _make_bom_line(
            db_session,
            mk_org,
            parent_id=soup.id,
            child_id=carrot.id,
            qty='0.5',
        )
        post_on_shelf(
            client,
            mk_auth_headers,
            carrot,
            mk_input_loc.id,
            '5.000',
            purchase_price='2.00',
        )
        shelf = db_session.execute(
            select(ShelfRow).where(
                ShelfRow.organization_id == mk_org.id,
                ShelfRow.product_template_id == carrot.id,
                ShelfRow.storage_location_id == mk_input_loc.id,
            )
        ).scalar_one()
        original_qty = shelf.quantity

        response = client.post(
            '/api/v1/maker/production/orders/preview',
            headers=mk_auth_headers,
            json={
                'output_template_id': str(soup.id),
                'planned_qty': '2.000',
                'output_location_id': str(mk_output_loc.id),
            },
        )
        assert response.status_code == 200
        body = response.json()
        assert Decimal(body['total_cost']) == Decimal('2.00')

        # Stock unchanged — preview is read-only.
        updated = db_session.execute(
            select(ShelfRow).where(ShelfRow.id == shelf.id)
        ).scalar_one()
        assert updated.quantity == original_qty


class TestTheBreakdownAddsUp:
    def test_the_total_is_the_sum_of_the_rounded_lines(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        db_session: Session,
    ) -> None:
        """Two 1.005 lines print 1.01 each and add to 2.02, not 2.01."""
        soup = _make_template(db_session, mk_org, name='Two lines')
        for name in ('First', 'Second'):
            ingredient = _make_template(db_session, mk_org, name=name)
            _seed_valuation(
                db_session,
                org_id=mk_org.id,
                template_id=ingredient.id,
                qty='10',
                unit_cost='1.005',
            )
            _make_bom_line(
                db_session,
                mk_org,
                parent_id=soup.id,
                child_id=ingredient.id,
                qty='1.0',
            )

        response = client.get(
            f'/api/v1/maker/breakdown/{soup.id}?qty=1',
            headers=mk_auth_headers,
        )

        assert response.status_code == 200, response.text
        body = response.json()
        line_sum = sum(
            (Decimal(entry['cost']) for entry in body['entries']), Decimal('0')
        )
        assert line_sum == Decimal('2.02')
        assert Decimal(body['ingredients_cost']) == line_sum
        assert Decimal(body['total_cost']) == line_sum
        assert Decimal(body['unit_cost']) == Decimal('2.020000')
