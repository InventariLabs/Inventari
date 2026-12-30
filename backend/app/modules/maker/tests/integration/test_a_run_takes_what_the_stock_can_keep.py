"""A run takes its ingredients at the precision their stock is kept in.

Stock kept in kilograms holds three decimal places, and a recipe written in
grams converts to more. The records, the journal, the cost layers and the
order's lines all carry one rounded number, and a quantity that would round to
nothing is refused in words.

The figures are exact halves of the last place on purpose: only there do two
roundings of the same draw part company.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession
from sqlalchemy.orm import Session

from app.models.item import Item
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.stock_lot import StockLot
from app.models.stock_move import StockMove
from app.models.stock_valuation_layer import StockValuationLayer
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from app.models.user import User
from app.modules.maker.models import BoMLine, MakerRecipe, ProductionOrder
from tests.integration._shelf import post_on_shelf, put_on_shelf, run_in_async_session

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

MADE = '/api/v1/maker/production/orders/made'
PLAN = '/api/v1/maker/production/ingredient-batches'


@dataclass
class _Pantry:
    db: Session
    client: TestClient
    headers: dict[str, str]
    shelf: StorageLocation
    flour: ProductTemplate
    loaf: ProductTemplate

    def run(self, **more: Any) -> dict[str, Any]:
        return {
            'output_template_id': str(self.loaf.id),
            'planned_qty': '1',
            'output_location_id': str(self.shelf.id),
            **more,
        }

    def books(self) -> tuple[Decimal, Decimal, Decimal]:
        """The flour by its records, its journal and its cost layers."""
        self.db.expire_all()
        records = self._sum(
            func.sum(Item.quantity),
            Item.template_id == self.flour.id,
            Item.deleted_at.is_(None),
        )
        arrived, left = (
            self._sum(
                func.sum(StockMove.quantity),
                StockMove.product_template_id == self.flour.id,
                end.is_not(None),
            )
            for end in (StockMove.to_location_id, StockMove.from_location_id)
        )
        layers = self._sum(
            func.sum(StockValuationLayer.remaining_qty),
            StockValuationLayer.product_template_id == self.flour.id,
        )
        return records, arrived - left, layers

    def _sum(self, total: Any, *where: Any) -> Decimal:
        return Decimal(str(self.db.scalar(select(total).where(*where)) or 0))


def _recipe(
    db: Session, org: Organization, grams: str
) -> tuple[ProductTemplate, ProductTemplate]:
    """A loaf of *grams* of a flour kept in kilograms."""
    kg = db.scalars(select(Uom).where(Uom.symbol == 'kg')).one()
    flour, loaf = (
        ProductTemplate(
            organization_id=org.id,
            name=f'{name} {uuid.uuid4().hex[:6]}',
            sku=f'SKU-{uuid.uuid4().hex[:8]}',
            uom_id=uom_id,
        )
        for name, uom_id in (('Flour', kg.id), ('Loaf', None))
    )
    db.add_all([flour, loaf])
    db.flush()
    recipe = MakerRecipe(
        organization_id=org.id,
        output_template_id=loaf.id,
        name='Loaf',
        batch_yield_qty=Decimal('1'),
        is_default=True,
    )
    db.add(recipe)
    db.flush()
    db.add(
        BoMLine(
            organization_id=org.id,
            recipe_id=recipe.id,
            parent_template_id=loaf.id,
            child_template_id=flour.id,
            qty_per_batch=Decimal(grams),
            unit='g',
        )
    )
    db.commit()
    return flour, loaf


@pytest.fixture
def pantry_of(
    db_session: Session,
    client: TestClient,
    mk_org: Organization,
    mk_auth_headers: dict[str, str],
    mk_input_loc: StorageLocation,
) -> Any:
    def build(grams: str) -> _Pantry:
        flour, loaf = _recipe(db_session, mk_org, grams)
        post_on_shelf(
            client,
            mk_auth_headers,
            flour,
            mk_input_loc.id,
            '1',
            purchase_price='2.00',
        )
        return _Pantry(db_session, client, mk_auth_headers, mk_input_loc, flour, loaf)

    return build


@pytest.mark.parametrize(
    ('grams', 'taken'),
    [('62.5', '0.063'), ('125.5', '0.126'), ('0.5', '0.001'), ('62.4', '0.062')],
)
def test_records_journal_layers_and_lines_carry_one_number(
    pantry_of: Any, grams: str, taken: str
) -> None:
    pantry = pantry_of(grams)

    made = pantry.client.post(MADE, headers=pantry.headers, json=pantry.run())

    assert made.status_code == 201, made.text
    [line] = made.json()['lines']
    assert Decimal(line['consumed_qty']) == Decimal(taken)
    left = 1 - Decimal(taken)
    assert pantry.books() == (left, left, left)


def test_a_quantity_the_stock_cannot_keep_is_refused_in_words(
    pantry_of: Any,
) -> None:
    pantry = pantry_of('0.4')

    refused = pantry.client.post(MADE, headers=pantry.headers, json=pantry.run())

    assert refused.status_code == 400, refused.text
    assert 'too small to record' in refused.json()['detail']['message']
    assert pantry.flour.name in refused.json()['detail']['message']
    assert pantry.books() == (1, 1, 1)
    assert pantry.db.scalar(select(func.count(ProductionOrder.id))) == 0


def test_an_amount_said_to_be_used_that_cannot_be_kept_is_refused(
    pantry_of: Any,
) -> None:
    """Rounded to nothing it would read as "none used" and give the flour back."""
    pantry = pantry_of('62.5')

    refused = pantry.client.post(
        MADE,
        headers=pantry.headers,
        json=pantry.run(
            used=[{'template_id': str(pantry.flour.id), 'qty': '0.0004'}],
            confirm_difference=True,
        ),
    )

    assert refused.status_code == 400, refused.text
    assert 'too small to record' in refused.json()['detail']['message']
    assert pantry.books() == (1, 1, 1)


def test_saying_what_the_recipe_says_is_no_difference(pantry_of: Any) -> None:
    pantry = pantry_of('62.5')

    made = pantry.client.post(
        MADE,
        headers=pantry.headers,
        json=pantry.run(used=[{'template_id': str(pantry.flour.id), 'qty': '0.0625'}]),
    )

    assert made.status_code == 201, made.text
    [line] = made.json()['lines']
    assert Decimal(line['consumed_qty']) == Decimal('0.063')
    assert pantry.books() == (Decimal('0.937'),) * 3


def test_halves_chosen_of_two_batches_take_no_more_than_the_run_needs(
    db_session: Session,
    client: TestClient,
    mk_org: Organization,
    mk_user: User,
    mk_auth_headers: dict[str, str],
    mk_input_loc: StorageLocation,
    async_engine_fixture: AsyncEngine,
) -> None:
    flour, loaf = _recipe(db_session, mk_org, '62.5')
    lots = [
        StockLot(organization_id=mk_org.id, product_template_id=flour.id, name=name)
        for name in ('F-1', 'F-2')
    ]
    db_session.add_all(lots)
    db_session.commit()
    lot_ids: list[UUID] = [lot.id for lot in lots]

    async def _put(session: AsyncSession) -> None:
        for lot_id in lot_ids:
            await put_on_shelf(
                session, mk_user, flour, mk_input_loc.id, 1, lot_id=lot_id
            )

    run_in_async_session(async_engine_fixture, _put)
    pantry = _Pantry(db_session, client, mk_auth_headers, mk_input_loc, flour, loaf)

    plan = client.get(PLAN, headers=mk_auth_headers, params=pantry.run())
    made = client.post(
        MADE,
        headers=mk_auth_headers,
        json=pantry.run(
            ingredient_lots=[
                {
                    'template_id': str(flour.id),
                    'lot_id': str(lot_id),
                    'quantity': '0.0315',
                }
                for lot_id in lot_ids
            ]
        ),
    )

    assert plan.status_code == 200, plan.text
    assert Decimal(plan.json()['ingredients'][0]['needed']) == Decimal('0.063')
    assert made.status_code == 201, made.text
    records, journal, _layers = pantry.books()
    assert records == journal == Decimal('1.937')


def test_a_record_entered_in_grams_is_refused_too(pantry_of: Any) -> None:
    """The item door converts to the product's unit and must not store nothing."""
    pantry = pantry_of('1')
    gram = pantry.db.scalars(select(Uom).where(Uom.symbol == 'g')).one()

    refused = pantry.client.post(
        '/api/v1/items',
        headers=pantry.headers,
        json={
            'name': pantry.flour.name,
            'location_id': str(pantry.shelf.id),
            'quantity': '0.4',
            'uom_id': str(gram.id),
            'unit_confirmed_over_template': True,
        },
    )

    assert refused.status_code == 400, refused.text
    assert 'too small to record' in refused.json()['detail']['message']
    assert pantry.books() == (1, 1, 1)
