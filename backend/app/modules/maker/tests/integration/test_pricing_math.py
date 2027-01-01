"""Integration + math tests for the pricing service and router."""

from __future__ import annotations

from decimal import Decimal
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.stock_valuation_layer import StockValuationLayer
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from app.modules.maker import pricing
from app.modules.maker.models import BoMLine, MakerRecipe, MakerRecipeCostLine

pytestmark = pytest.mark.integration


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def _uom(db_session: Session, symbol: str) -> Uom:
    uom = db_session.scalars(select(Uom).where(Uom.symbol == symbol)).first()
    assert uom is not None, f'the seed has no {symbol!r} unit'
    return uom


def _make_template(
    db_session: Session,
    org: Organization,
    *,
    name: str,
    uom_id: UUID | None = None,
) -> ProductTemplate:
    template = ProductTemplate(
        organization_id=org.id,
        name=name,
        removal_strategy='FIFO',
        uom_id=uom_id,
    )
    db_session.add(template)
    db_session.commit()
    db_session.refresh(template)
    return template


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


def _ensure_recipe(
    db_session: Session, org: Organization, *, template_id: UUID
) -> MakerRecipe:
    """Get or create a default recipe for ``template_id``."""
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
        batch_yield_qty=Decimal('1'),
        is_default=True,
    )
    db_session.add(recipe)
    db_session.commit()
    db_session.refresh(recipe)
    return recipe


# ---------------------------------------------------------------------------
# Pure math (no DB) — catches regressions in the pricing formula.
# ---------------------------------------------------------------------------


class TestPricingMath:
    def test_zero_margin_returns_unit_cost(self) -> None:
        assert pricing.compute_sale_price(Decimal('10'), Decimal('0')) == Decimal(
            '10.00'
        )

    def test_fifty_percent_gross_margin_doubles_unit_cost(self) -> None:
        # Gross margin model: 50% margin ⇒ price = cost / 0.5 = 2x
        assert pricing.compute_sale_price(Decimal('10'), Decimal('50')) == Decimal(
            '20.00'
        )

    def test_twenty_five_percent_margin(self) -> None:
        # price = 8 / 0.75 = 10.6666… → 10.67 (HALF_UP)
        assert pricing.compute_sale_price(Decimal('8'), Decimal('25')) == Decimal(
            '10.67'
        )

    def test_sub_percent_margin(self) -> None:
        # price = 5 / 0.95 = 5.2631… → 5.26
        assert pricing.compute_sale_price(Decimal('5'), Decimal('5')) == Decimal('5.26')

    def test_a_sub_grosz_cost_keeps_its_places_in_the_sale_price(self) -> None:
        # 0.0018 a gram at 30% is 0.0026; the currency's two places read it
        # as 0.00 — free to sell. At 40% the same cost is 0.003.
        assert pricing.compute_sale_price(Decimal('0.0018'), Decimal('30')) == Decimal(
            '0.0026'
        )
        assert pricing.compute_sale_price(Decimal('0.0018'), Decimal('40')) == Decimal(
            '0.003'
        )

    def test_negative_margin_raises(self) -> None:
        with pytest.raises(ValueError, match='0% or more'):
            pricing.compute_sale_price(Decimal('10'), Decimal('-1'))

    def test_margin_100_raises_to_avoid_division_by_zero(self) -> None:
        with pytest.raises(ValueError, match='below 100%'):
            pricing.compute_sale_price(Decimal('10'), Decimal('100'))

    def test_coerce_margin_defaults_when_missing(self) -> None:
        assert pricing._coerce_margin(None, Decimal('30')) == Decimal('30')

    def test_coerce_margin_defaults_when_invalid(self) -> None:
        for bad in [-1, 100, 1000, 'not-a-number']:
            assert pricing._coerce_margin(bad, Decimal('30')) == Decimal('30')

    def test_coerce_margin_defaults_for_nan_and_infinity(self) -> None:
        # ``Decimal('nan') < 0`` raises InvalidOperation, so the range check
        # alone would let a stored NaN take the computation down.
        for bad in [
            'nan',
            'NaN',
            'sNaN',
            float('nan'),
            'inf',
            '-Infinity',
            float('inf'),
        ]:
            assert pricing._coerce_margin(bad, Decimal('30')) == Decimal('30')


# ---------------------------------------------------------------------------
# HTTP integration tests against the real router.
# ---------------------------------------------------------------------------


class TestPricingEndpoint:
    URL_COMPUTE = '/api/v1/maker/pricing/compute'
    URL_MARGIN = '/api/v1/maker/pricing/margin/{template_id}'

    def test_compute_with_rated_ingredients(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        db_session: Session,
    ) -> None:
        """Two ingredients with AVCO rates → total_cost computed correctly."""
        parent = _make_template(db_session, mk_org, name='Powidła')
        plum = _make_template(db_session, mk_org, name='Śliwki')
        sugar = _make_template(db_session, mk_org, name='Cukier')

        # 2 kg plums @ 5 + 0.5 kg sugar @ 4 = 10 + 2 = 12 per 1 kg powidła.
        recipe = _ensure_recipe(db_session, mk_org, template_id=parent.id)
        line_plum = BoMLine(
            organization_id=mk_org.id,
            recipe_id=recipe.id,
            parent_template_id=parent.id,
            child_template_id=plum.id,
            qty_per_batch=Decimal('2.0'),
            unit='kg',
        )
        db_session.add(line_plum)
        line_sugar = BoMLine(
            organization_id=mk_org.id,
            recipe_id=recipe.id,
            parent_template_id=parent.id,
            child_template_id=sugar.id,
            qty_per_batch=Decimal('0.5'),
            unit='kg',
        )
        db_session.add(line_sugar)
        db_session.commit()

        _seed_valuation(
            db_session,
            org_id=mk_org.id,
            template_id=plum.id,
            qty='100',
            unit_cost='5',
        )
        _seed_valuation(
            db_session,
            org_id=mk_org.id,
            template_id=sugar.id,
            qty='50',
            unit_cost='4',
        )

        response = client.post(
            self.URL_COMPUTE,
            headers=mk_auth_headers,
            json={
                'template_id': str(parent.id),
                'produced_qty': '1',
                'target_margin_pct': '50',
            },
        )

        assert response.status_code == 200, response.text
        body = response.json()
        assert Decimal(body['total_cost']) == Decimal('12.00')
        assert Decimal(body['unit_cost']) == Decimal('12.00')
        assert Decimal(body['target_margin_pct']) == Decimal('50')
        # 50% gross margin → 12 / 0.5 = 24
        assert Decimal(body['unit_sale_price']) == Decimal('24.00')

    def test_a_gram_products_price_keeps_its_places(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        db_session: Session,
    ) -> None:
        """A batch costing 0.4725 over 675 g prices the gram at 0.0007.

        The calculator rounded the rate to the currency's two places and
        answered 0.00 — free to make — beside a preview that now says 0.007
        a gram.
        """
        gram = _uom(db_session, 'g')
        salt = _make_template(db_session, mk_org, name='Salt', uom_id=gram.id)
        blend = _make_template(db_session, mk_org, name='Blend', uom_id=gram.id)
        recipe = _ensure_recipe(db_session, mk_org, template_id=blend.id)
        recipe.batch_yield_qty = Decimal('675')
        line = BoMLine(
            organization_id=mk_org.id,
            recipe_id=recipe.id,
            parent_template_id=blend.id,
            child_template_id=salt.id,
            qty_per_batch=Decimal('67.5'),
            unit='g',
        )
        db_session.add(line)
        db_session.commit()
        _seed_valuation(
            db_session,
            org_id=mk_org.id,
            template_id=salt.id,
            qty='1000',
            unit_cost='0.007',
        )

        response = client.post(
            self.URL_COMPUTE,
            headers=mk_auth_headers,
            json={
                'template_id': str(blend.id),
                'produced_qty': '675',
                'target_margin_pct': '0',
            },
        )

        assert response.status_code == 200, response.text
        body = response.json()
        assert Decimal(body['unit_cost']) == Decimal('0.0007')
        assert Decimal(body['unit_cost']) != 0

    def test_a_gram_products_suggested_price_keeps_its_places(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        db_session: Session,
    ) -> None:
        """675 g costing 1.215 makes a gram 0.0018 and a 30% price 0.0026.

        The calculator rounded the suggested price to the currency's two
        places and answered 0.00 — free to sell — beside the cost per unit
        it was computed from.
        """
        gram = _uom(db_session, 'g')
        salt = _make_template(db_session, mk_org, name='Fine salt', uom_id=gram.id)
        blend = _make_template(db_session, mk_org, name='Fine blend', uom_id=gram.id)
        recipe = _ensure_recipe(db_session, mk_org, template_id=blend.id)
        recipe.batch_yield_qty = Decimal('675')
        line = BoMLine(
            organization_id=mk_org.id,
            recipe_id=recipe.id,
            parent_template_id=blend.id,
            child_template_id=salt.id,
            qty_per_batch=Decimal('67.5'),
            unit='g',
        )
        db_session.add(line)
        db_session.commit()
        _seed_valuation(
            db_session,
            org_id=mk_org.id,
            template_id=salt.id,
            qty='1000',
            unit_cost='0.018',
        )

        response = client.post(
            self.URL_COMPUTE,
            headers=mk_auth_headers,
            json={
                'template_id': str(blend.id),
                'produced_qty': '675',
                'target_margin_pct': '30',
            },
        )

        assert response.status_code == 200, response.text
        body = response.json()
        assert Decimal(body['unit_cost']) == Decimal('0.0018')
        assert Decimal(body['unit_sale_price']) == Decimal('0.0026')
        assert Decimal(body['unit_sale_price']) != 0

    def test_compute_missing_rates_returns_zero_cost(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        db_session: Session,
    ) -> None:
        """Ingredient without AVCO rate ⇒ zero contribution, no crash."""
        parent = _make_template(db_session, mk_org, name='Mystery')
        mystery = _make_template(db_session, mk_org, name='NoRate')

        recipe = _ensure_recipe(db_session, mk_org, template_id=parent.id)
        line = BoMLine(
            organization_id=mk_org.id,
            recipe_id=recipe.id,
            parent_template_id=parent.id,
            child_template_id=mystery.id,
            qty_per_batch=Decimal('1.0'),
            unit='kg',
        )
        db_session.add(line)
        db_session.commit()

        response = client.post(
            self.URL_COMPUTE,
            headers=mk_auth_headers,
            json={
                'template_id': str(parent.id),
                'produced_qty': '1',
                'target_margin_pct': '25',
            },
        )

        assert response.status_code == 200, response.text
        body = response.json()
        assert Decimal(body['total_cost']) == Decimal('0')
        assert Decimal(body['unit_cost']) == Decimal('0')
        # 0 / (1 - 0.25) = 0
        assert Decimal(body['unit_sale_price']) == Decimal('0.00')
        # The zero came from a formula nobody has priced, not from an empty
        # one — the two read identically without these counts.
        assert body['ingredient_count'] == 1
        assert body['unrated_ingredient_count'] == 1

    def test_compute_on_empty_formula_reports_no_ingredients(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        db_session: Session,
    ) -> None:
        """Nothing to compute from is not the same answer as "it costs 0"."""
        parent = _make_template(db_session, mk_org, name='Nothing')
        _ensure_recipe(db_session, mk_org, template_id=parent.id)

        response = client.post(
            self.URL_COMPUTE,
            headers=mk_auth_headers,
            json={
                'template_id': str(parent.id),
                'produced_qty': '1',
                'target_margin_pct': '25',
            },
        )

        assert response.status_code == 200, response.text
        body = response.json()
        assert body['ingredient_count'] == 0
        assert body['unrated_ingredient_count'] == 0
        assert Decimal(body['unit_sale_price']) == Decimal('0.00')

    def test_compute_prices_the_ingredients_a_run_states(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        mk_output_loc: StorageLocation,
        db_session: Session,
    ) -> None:
        """A run sized by what goes in is priced on those quantities.

        The recipe's own lines scaled to the estimated output cost a
        different batch: they shrink the 1.7 kg of pork put in to that
        output, while the salt stays at what the recipe expects.
        """
        kg = db_session.scalars(select(Uom).where(Uom.symbol == 'kg')).first()
        assert kg is not None
        output = _make_template(db_session, mk_org, name='Bacon', uom_id=kg.id)
        pork = _make_template(db_session, mk_org, name='Pork belly', uom_id=kg.id)
        salt = _make_template(db_session, mk_org, name='Curing salt', uom_id=kg.id)
        recipe = _ensure_recipe(db_session, mk_org, template_id=output.id)
        for child, qty in ((pork, '1'), (salt, '0.02')):
            db_session.add(
                BoMLine(
                    organization_id=mk_org.id,
                    recipe_id=recipe.id,
                    parent_template_id=output.id,
                    child_template_id=child.id,
                    qty_per_batch=Decimal(qty),
                    uom_id=kg.id,
                    unit='kg',
                )
            )
        # A packaging line follows the batches put in, the way the run's
        # preview scales it.
        db_session.add(
            MakerRecipeCostLine(
                organization_id=mk_org.id,
                recipe_id=recipe.id,
                kind='PACKAGING',
                label='Wrap',
                amount=Decimal('6.00'),
            )
        )
        db_session.commit()
        _seed_valuation(
            db_session,
            org_id=mk_org.id,
            template_id=pork.id,
            qty='100',
            unit_cost='23',
        )
        _seed_valuation(
            db_session,
            org_id=mk_org.id,
            template_id=salt.id,
            qty='100',
            unit_cost='50',
        )

        stated = {
            'method': 'WEIGHT',
            'ingredients': [
                {'template_id': str(pork.id), 'qty': '1.7'},
                {'template_id': str(salt.id), 'qty': '0.05'},
            ],
        }
        estimate = client.post(
            '/api/v1/maker/production/orders/estimate',
            headers=mk_auth_headers,
            json={
                'output_template_id': str(output.id),
                'recipe_id': str(recipe.id),
                'ingredients': stated['ingredients'],
            },
        )
        assert estimate.status_code == 200, estimate.text
        planned = estimate.json()['planned_qty']

        response = client.post(
            self.URL_COMPUTE,
            headers=mk_auth_headers,
            json={
                'template_id': str(output.id),
                'produced_qty': planned,
                'target_margin_pct': '30',
                'recipe_id': str(recipe.id),
                'output_location_id': str(mk_output_loc.id),
                'from_ingredients': stated,
            },
        )

        assert response.status_code == 200, response.text
        body = response.json()
        # 1.7 kg of pork at 23.00 and 50 g of salt at 50.00: what went in.
        assert Decimal(body['ingredients_cost']) == Decimal('41.60')
        # The packaging line follows the batches put in: 6.00 x 1.715686.
        assert Decimal(body['fixed_cost']) == Decimal('10.29')
        assert Decimal(body['total_cost']) == Decimal('51.89')
        assert body['ingredient_count'] == 2

        preview = client.post(
            '/api/v1/maker/production/orders/preview',
            headers=mk_auth_headers,
            json={
                'output_template_id': str(output.id),
                'recipe_id': str(recipe.id),
                'output_location_id': str(mk_output_loc.id),
                'from_ingredients': stated,
            },
        )
        assert preview.status_code == 200, preview.text
        assert Decimal(body['total_cost']) == Decimal(preview.json()['total_cost'])
        assert Decimal(body['unit_cost']) == Decimal('30.2389')

    def test_another_quantity_scales_the_ingredients_put_in(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        db_session: Session,
        mk_output_loc: StorageLocation,
    ) -> None:
        """Twenty times the output costs twenty times the run, and as much a kilogram."""
        kg = db_session.scalars(select(Uom).where(Uom.symbol == 'kg')).first()
        assert kg is not None
        output = _make_template(db_session, mk_org, name='Plum butter', uom_id=kg.id)
        plums = _make_template(db_session, mk_org, name='Plums', uom_id=kg.id)
        recipe = _ensure_recipe(db_session, mk_org, template_id=output.id)
        db_session.add_all(
            [
                BoMLine(
                    organization_id=mk_org.id,
                    recipe_id=recipe.id,
                    parent_template_id=output.id,
                    child_template_id=plums.id,
                    qty_per_batch=Decimal('2.5'),
                    uom_id=kg.id,
                    unit='kg',
                ),
                MakerRecipeCostLine(
                    organization_id=mk_org.id,
                    recipe_id=recipe.id,
                    kind='PACKAGING',
                    label='Jar',
                    amount=Decimal('0.95'),
                ),
            ]
        )
        db_session.commit()
        _seed_valuation(
            db_session,
            org_id=mk_org.id,
            template_id=plums.id,
            qty='100',
            unit_cost='2.8',
        )

        def priced(qty: str) -> dict[str, Decimal]:
            response = client.post(
                self.URL_COMPUTE,
                headers=mk_auth_headers,
                json={
                    'template_id': str(output.id),
                    'produced_qty': qty,
                    'target_margin_pct': '30',
                    'recipe_id': str(recipe.id),
                    'output_location_id': str(mk_output_loc.id),
                    'from_ingredients': {
                        'method': 'WEIGHT',
                        'ingredients': [{'template_id': str(plums.id), 'qty': '2.5'}],
                    },
                },
            )
            assert response.status_code == 200, response.text
            return {
                key: Decimal(response.json()[key])
                for key in ('total_cost', 'fixed_cost', 'unit_cost', 'unit_sale_price')
            }

        assert priced('1') == {
            'total_cost': Decimal('7.95'),
            'fixed_cost': Decimal('0.95'),
            'unit_cost': Decimal('7.95'),
            'unit_sale_price': Decimal('11.36'),
        }
        assert priced('20') == {
            'total_cost': Decimal('159.00'),
            'fixed_cost': Decimal('19.00'),
            'unit_cost': Decimal('7.95'),
            'unit_sale_price': Decimal('11.36'),
        }

    def test_margin_at_100_rejected_as_400(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        db_session: Session,
    ) -> None:
        parent = _make_template(db_session, mk_org, name='Edge')
        response = client.post(
            self.URL_COMPUTE,
            headers=mk_auth_headers,
            json={
                'template_id': str(parent.id),
                'produced_qty': '1',
                'target_margin_pct': '100',
            },
        )
        assert response.status_code in (400, 422)

    def test_default_margin_when_unset(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        db_session: Session,
    ) -> None:
        parent = _make_template(db_session, mk_org, name='DefaultTest')
        response = client.get(
            self.URL_MARGIN.format(template_id=parent.id),
            headers=mk_auth_headers,
        )
        assert response.status_code == 200, response.text
        body = response.json()
        assert Decimal(body['target_margin_pct']) == Decimal('30')
        assert body['is_default'] is True

    def test_set_and_get_margin_persists(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        db_session: Session,
    ) -> None:
        parent = _make_template(db_session, mk_org, name='SetTest')

        put_response = client.put(
            self.URL_MARGIN.format(template_id=parent.id),
            headers=mk_auth_headers,
            json={'target_margin_pct': '42'},
        )
        assert put_response.status_code == 200, put_response.text
        saved = put_response.json()
        assert Decimal(saved['target_margin_pct']) == Decimal('42')
        assert saved['is_default'] is False

        get_response = client.get(
            self.URL_MARGIN.format(template_id=parent.id),
            headers=mk_auth_headers,
        )
        body = get_response.json()
        assert Decimal(body['target_margin_pct']) == Decimal('42')
        assert body['is_default'] is False

    def test_a_margin_of_zero_is_kept(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        db_session: Session,
    ) -> None:
        """Zero is a price at cost, not an absent margin: it is kept as set."""
        parent = _make_template(db_session, mk_org, name='AtCost')

        put_response = client.put(
            self.URL_MARGIN.format(template_id=parent.id),
            headers=mk_auth_headers,
            json={'target_margin_pct': '0'},
        )
        assert put_response.status_code == 200, put_response.text
        assert Decimal(put_response.json()['target_margin_pct']) == 0

        body = client.get(
            self.URL_MARGIN.format(template_id=parent.id),
            headers=mk_auth_headers,
        ).json()
        assert Decimal(body['target_margin_pct']) == 0
        assert body['is_default'] is False

    def test_set_margin_at_100_rejected(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        db_session: Session,
    ) -> None:
        parent = _make_template(db_session, mk_org, name='EdgePut')
        response = client.put(
            self.URL_MARGIN.format(template_id=parent.id),
            headers=mk_auth_headers,
            json={'target_margin_pct': '100'},
        )
        # Pydantic Field(lt=100) rejects 100 at the schema layer (422),
        # the service-level guard catches anything that slips through (400).
        assert response.status_code in (400, 422)

    def test_pricing_requires_maker_module(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        mk_auth_headers: dict[str, str],
        db_session: Session,
    ) -> None:
        """Pricing must enforce the maker module gate."""
        org_without_maker = h.create_org('No Maker Org', ['core'])
        user = h.create_user(org_without_maker, email='no-maker@example.com')
        headers = h.get_auth_headers(user)

        template = _make_template(db_session, org_without_maker, name='X')
        response = client.post(
            self.URL_COMPUTE,
            headers=headers,
            json={
                'template_id': str(template.id),
                'produced_qty': '1',
                'target_margin_pct': '10',
            },
        )
        assert response.status_code in (403, 404)

    def test_margin_other_org_isolated(
        self,
        client: TestClient,
        h: ModuleTestHelper,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        db_session: Session,
    ) -> None:
        """Org A's margin must not be visible to org B."""
        parent_a = _make_template(db_session, mk_org, name='A')

        # Persist margin in org A
        client.put(
            self.URL_MARGIN.format(template_id=parent_a.id),
            headers=mk_auth_headers,
            json={'target_margin_pct': '77'},
        )

        # Try to read it from a second org
        org_b = h.create_org('Org B', ['core', 'items', 'locations', 'maker'])
        user_b = h.create_user(org_b, email='b@example.com')
        headers_b = h.get_auth_headers(user_b)

        response = client.get(
            self.URL_MARGIN.format(template_id=parent_a.id),
            headers=headers_b,
        )
        assert response.status_code == 404

    def test_compute_missing_template_returns_404(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        db_session: Session,
    ) -> None:
        """A non-existent template must yield 404, not 400 (RESTful)."""
        import uuid

        phantom = uuid.uuid4()
        response = client.post(
            self.URL_COMPUTE,
            headers=mk_auth_headers,
            json={
                'template_id': str(phantom),
                'produced_qty': '1',
                'target_margin_pct': '25',
            },
        )
        assert response.status_code == 404, response.text

    def test_get_margin_missing_template_returns_404(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        db_session: Session,
    ) -> None:
        """GET /margin/{id} for a non-existent template already returns 404."""
        import uuid

        phantom = uuid.uuid4()
        response = client.get(
            self.URL_MARGIN.format(template_id=phantom),
            headers=mk_auth_headers,
        )
        assert response.status_code == 404, response.text

    def test_the_suggested_price_divides_the_cost_before_its_grosze_are_rounded(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        db_session: Session,
    ) -> None:
        """79.4886 for 3 kg at 30% is 37.85, not 26.50 / 0.7 = 37.86."""
        parent = _make_template(db_session, mk_org, name='Sausage')
        meat = _make_template(db_session, mk_org, name='Pork')
        recipe = _ensure_recipe(db_session, mk_org, template_id=parent.id)
        db_session.add(
            BoMLine(
                organization_id=mk_org.id,
                recipe_id=recipe.id,
                parent_template_id=parent.id,
                child_template_id=meat.id,
                qty_per_batch=Decimal('1'),
                unit='kg',
            )
        )
        db_session.commit()
        _seed_valuation(
            db_session,
            org_id=mk_org.id,
            template_id=meat.id,
            qty='100',
            unit_cost='26.4962',
        )

        response = client.post(
            self.URL_COMPUTE,
            headers=mk_auth_headers,
            json={
                'template_id': str(parent.id),
                'produced_qty': '3',
                'target_margin_pct': '30',
            },
        )

        assert response.status_code == 200, response.text
        body = response.json()
        # The line is 79.49 in grosze; over three kilograms the shown rate
        # is 26.4967 and the suggestion still 37.85.
        assert Decimal(body['unit_cost']) == Decimal('26.4967')
        assert Decimal(body['unit_sale_price']) == Decimal('37.85')
