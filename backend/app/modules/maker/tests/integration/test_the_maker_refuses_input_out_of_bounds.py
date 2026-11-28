"""The maker's endpoints refuse input outside its bounds at the door.

Every bound here is a field of a request schema or a query parameter. A
refusal is a 422 naming the field, before any service code runs, so a value
the schema lets through is what the service would then have to survive: a
zero-quantity run, a formula line past the column's precision, a price for
nothing produced. An id that names nothing answers 404 on every route that
reads or moves one run, and an id that is not a UUID answers 422.
"""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models.organization import Organization
from app.models.storage_location import StorageLocation
from app.modules.maker.tests.integration.test_production_consume_create import (
    _template,
)

pytestmark = pytest.mark.integration

LINE_DEFAULTS: dict[str, Any] = {'qty_per_batch': '1.0000', 'unit': 'kg'}


def _recipe_id(
    client: TestClient, headers: dict[str, str], template_id: uuid.UUID
) -> str:
    resp = client.post(
        '/api/v1/maker/recipes',
        headers=headers,
        json={'output_template_id': str(template_id), 'name': 'Bounds'},
    )
    assert resp.status_code == 201, resp.text
    recipe_id: str = resp.json()['id']
    return recipe_id


def _refused_field(resp: Any) -> str:
    assert resp.status_code == 422, resp.text
    fields = {str(error['loc'][-1]) for error in resp.json()['detail']}
    assert len(fields) == 1, fields
    return fields.pop()


class TestAFormulaLineOutOfBounds:
    """POST /maker/recipes/{id}/bom-lines."""

    @pytest.mark.parametrize(
        ('field', 'value'),
        [
            ('qty_per_batch', '0'),
            ('qty_per_batch', '12345678901.000'),
            ('unit', ''),
            ('unit', 'x' * 9),
            ('yield_loss_pct', '-1'),
            ('yield_loss_pct', '100.01'),
            ('notes', 'n' * 501),
        ],
    )
    def test_the_line_is_refused_naming_the_field(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        db_session: Session,
        field: str,
        value: str,
    ) -> None:
        parent = _template(db_session, mk_org, name='Bounded')
        child = _template(db_session, mk_org, name='Part')
        recipe_id = _recipe_id(client, mk_auth_headers, parent.id)

        resp = client.post(
            f'/api/v1/maker/recipes/{recipe_id}/bom-lines',
            headers=mk_auth_headers,
            json={
                **LINE_DEFAULTS,
                'child_template_id': str(child.id),
                field: value,
            },
        )

        assert _refused_field(resp) == field

    def test_the_line_at_its_bounds_is_taken(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        db_session: Session,
    ) -> None:
        parent = _template(db_session, mk_org, name='Bounded')
        child = _template(db_session, mk_org, name='Part')
        recipe_id = _recipe_id(client, mk_auth_headers, parent.id)

        resp = client.post(
            f'/api/v1/maker/recipes/{recipe_id}/bom-lines',
            headers=mk_auth_headers,
            json={
                'child_template_id': str(child.id),
                'qty_per_batch': '12345678.0000',
                'unit': 'x' * 8,
                'yield_loss_pct': '100',
                'notes': 'n' * 500,
            },
        )

        assert resp.status_code == 201, resp.text


class TestARunOutOfBounds:
    """POST /maker/production/orders."""

    @pytest.mark.parametrize(
        ('field', 'value'),
        [('planned_qty', '0'), ('planned_qty', '-1'), ('notes', 'n' * 501)],
    )
    def test_the_run_is_refused_naming_the_field(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        mk_output_loc: StorageLocation,
        db_session: Session,
        field: str,
        value: str,
    ) -> None:
        output = _template(db_session, mk_org, name='Run')

        resp = client.post(
            '/api/v1/maker/production/orders',
            headers=mk_auth_headers,
            json={
                'output_template_id': str(output.id),
                'planned_qty': '1.000',
                'output_location_id': str(mk_output_loc.id),
                field: value,
            },
        )

        assert _refused_field(resp) == field


class TestAPriceOutOfBounds:
    """POST /maker/pricing/compute."""

    @pytest.mark.parametrize(
        ('field', 'value'),
        [
            ('produced_qty', '0'),
            ('produced_qty', '-5'),
            ('target_margin_pct', '-5'),
            ('target_margin_pct', '100'),
        ],
    )
    def test_the_price_is_refused_naming_the_field(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        db_session: Session,
        field: str,
        value: str,
    ) -> None:
        template = _template(db_session, mk_org, name='Priced')

        resp = client.post(
            '/api/v1/maker/pricing/compute',
            headers=mk_auth_headers,
            json={
                'template_id': str(template.id),
                'produced_qty': '10',
                'target_margin_pct': '25',
                field: value,
            },
        )

        assert _refused_field(resp) == field

    def test_a_kept_margin_of_100_is_refused(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        db_session: Session,
    ) -> None:
        template = _template(db_session, mk_org, name='Priced')

        resp = client.put(
            f'/api/v1/maker/pricing/margin/{template.id}',
            headers=mk_auth_headers,
            json={'target_margin_pct': '100'},
        )

        assert _refused_field(resp) == 'target_margin_pct'


class TestABreakdownOutOfBounds:
    """GET /maker/breakdown/{template_id}?qty=."""

    @pytest.mark.parametrize('qty', ['0', '-1'])
    def test_a_quantity_that_is_not_positive_is_refused(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        mk_org: Organization,
        db_session: Session,
        qty: str,
    ) -> None:
        template = _template(db_session, mk_org, name='Broken down')

        resp = client.get(
            f'/api/v1/maker/breakdown/{template.id}',
            headers=mk_auth_headers,
            params={'qty': qty},
        )

        assert _refused_field(resp) == 'qty'


class TestAnIdThatNamesNoRun:
    """The routes that read or move one run, given an id that names none."""

    @pytest.mark.parametrize(
        ('method', 'suffix'),
        [('get', ''), ('post', '/complete'), ('post', '/cancel')],
    )
    def test_a_run_nobody_has_answers_404(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
        method: str,
        suffix: str,
    ) -> None:
        resp = client.request(
            method.upper(),
            f'/api/v1/maker/production/orders/{uuid.uuid4()}{suffix}',
            headers=mk_auth_headers,
        )

        assert resp.status_code == 404, resp.text

    def test_an_id_that_is_not_a_uuid_answers_422(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
    ) -> None:
        resp = client.get(
            '/api/v1/maker/production/orders/not-a-uuid',
            headers=mk_auth_headers,
        )

        assert _refused_field(resp) == 'order_id'

    def test_the_formula_of_a_product_nobody_has_is_an_empty_page(
        self,
        client: TestClient,
        mk_auth_headers: dict[str, str],
    ) -> None:
        resp = client.get(
            f'/api/v1/maker/bom/{uuid.uuid4()}',
            headers=mk_auth_headers,
        )

        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body['items'] == []
        assert body['total'] == 0
        assert body['has_more'] is False
