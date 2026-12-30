"""Freight split by weight compares weights, whatever units they are written in."""

from __future__ import annotations

from decimal import Decimal
from typing import NamedTuple

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.partner import Partner
from app.models.product_template import ProductTemplate
from app.models.stock_valuation_layer import StockValuationLayer
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from app.modules.warehouse.tests.integration._documents import create_document

pytestmark = pytest.mark.integration


class _Goods(NamedTuple):
    stock_unit: str
    #: What one stock unit weighs, and in which unit; ``None`` for no card weight.
    weighs: tuple[str, str] | None
    received: str
    received_in: str
    price: str
    #: What the line is worth on the shelf once the freight is in it.
    landed: str


def _carton(h: ModuleTestHelper, org: Organization) -> Uom:
    """Twelve pieces."""
    pieces = h.get_uom('pcs')
    carton = Uom(
        organization_id=org.id,
        category_id=pieces.category_id,
        name='Carton of 12',
        symbol='ctn',
        factor=Decimal('12'),
    )
    h.db.add(carton)
    h.db.commit()
    return carton


class TestFreightByWeightReadsTheUnits:
    @pytest.mark.parametrize(
        'goods',
        [
            pytest.param(
                [
                    _Goods('pcs', ('500', 'g'), '1', 'pcs', '10.00', '40.00'),
                    _Goods('pcs', ('1', 'kg'), '1', 'pcs', '10.00', '70.00'),
                ],
                id='card-weights-in-grams-and-kilograms',
            ),
            pytest.param(
                [
                    _Goods('pcs', ('500', 'g'), '1', 'ctn', '12.00', '72.00'),
                    _Goods('pcs', ('500', 'g'), '6', 'pcs', '1.00', '36.00'),
                ],
                id='a-line-counted-in-cartons',
            ),
            pytest.param(
                [
                    _Goods('kg', None, '2', 'kg', '5.00', '70.00'),
                    _Goods('pcs', ('1000', 'g'), '1', 'pcs', '10.00', '40.00'),
                ],
                id='goods-received-by-weight',
            ),
        ],
    )
    def test_each_line_carries_its_part_of_the_weight(
        self,
        h: ModuleTestHelper,
        client: TestClient,
        db_session: Session,
        doc_org: Organization,
        doc_auth_headers: dict[str, str],
        doc_target_location: StorageLocation,
        doc_partner: Partner,
        goods: list[_Goods],
    ) -> None:
        units = {symbol: h.get_uom(symbol) for symbol in ('pcs', 'g', 'kg')}
        units['ctn'] = _carton(h, doc_org)
        templates: list[ProductTemplate] = []
        for number, item in enumerate(goods):
            template = h.create_template(
                doc_org, name=f'Goods {number}', uom_id=units[item.stock_unit].id
            )
            if item.weighs is not None:
                value, unit = item.weighs
                template.weight_value = Decimal(value)
                template.weight_uom_id = units[unit].id
                db_session.commit()
            templates.append(template)

        receipt = create_document(
            client,
            doc_auth_headers,
            {
                'type': 'IN',
                'partner_id': str(doc_partner.id),
                'target_location_id': str(doc_target_location.id),
                'lines': [
                    {
                        'product_template_id': str(template.id),
                        'expected_quantity': item.received,
                        'uom_id': str(units[item.received_in].id),
                        'unit_price': item.price,
                    }
                    for template, item in zip(templates, goods, strict=True)
                ],
            },
        )
        document = f'/api/v1/warehouse/documents/{receipt["id"]}'
        added = client.post(
            f'{document}/extra-costs',
            headers=doc_auth_headers,
            json={'kind': 'freight', 'amount': '90.00', 'allocation_method': 'weight'},
        )
        assert added.status_code == 201, added.text
        assert added.json()['fell_back'] == []
        client.patch(f'{document}/confirm', headers=doc_auth_headers)
        done = client.patch(
            f'{document}/complete',
            headers=doc_auth_headers,
            json={'complete_as_planned': True},
        )
        assert done.status_code == 200, done.text

        landed = []
        for template in templates:
            layers = db_session.scalars(
                select(StockValuationLayer).where(
                    StockValuationLayer.product_template_id == template.id,
                    StockValuationLayer.direction == 'IN',
                )
            ).all()
            worth = sum(
                (layer.quantity * layer.unit_cost for layer in layers), Decimal('0')
            )
            landed.append(str(worth.quantize(Decimal('0.01'))))

        assert landed == [item.landed for item in goods]
