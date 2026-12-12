"""A trade module creates recipes and batches through ``maker_api`` and keeps
its own fields on them.

The module is a calculator for a trade (curing salt per kilogram of meat): it
writes a recipe with its lines, sizes a batch from the one ingredient the
cook weighed, and keeps its working on the recipe, a line and the batch under
its own name — without production gaining a table for it.
"""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession
from sqlalchemy.orm import Session

from app.core.contracts import (
    BatchBaseDTO,
    BatchInputDTO,
    RecipeInputDTO,
    RecipeLineInputDTO,
    UserContextDTO,
)
from app.core.exceptions import ServiceRejectionError
from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.storage_location import StorageLocation
from app.models.uom import Uom
from app.models.user import User
from app.modules.maker.maker_api import maker_api
from tests.integration._shelf import run_in_async_session

pytestmark = [pytest.mark.integration, pytest.mark.usefixtures('frozen_clock')]

_MODULE = 'curing_calculator'
_API = '/api/v1/maker'


def _cure_until() -> str:
    return (date.today() + timedelta(days=30)).isoformat()


class _Curing:
    """Sausage made of 10 kg of meat and 250 g of curing salt, 9 kg a batch."""

    def __init__(self, db: Session, org: Organization) -> None:
        self.org = org
        kg = db.scalars(select(Uom).where(Uom.symbol == 'kg')).first()
        g = db.scalars(select(Uom).where(Uom.symbol == 'g')).first()
        assert kg is not None and g is not None
        self.kg, self.g = kg.id, g.id
        self.meat = self._template(db, 'Pork shoulder', self.kg)
        self.salt = self._template(db, 'Curing salt', self.g)
        self.sausage = self._template(db, 'Sausage', self.kg)

    def _template(self, db: Session, name: str, uom_id: UUID) -> ProductTemplate:
        template = ProductTemplate(
            organization_id=self.org.id, name=name, uom_id=uom_id
        )
        db.add(template)
        db.commit()
        db.refresh(template)
        return template

    def recipe(self) -> RecipeInputDTO:
        return RecipeInputDTO(
            output_template_id=self.sausage.id,
            name='Sausage',
            batch_yield_qty=Decimal('9'),
            batch_yield_uom_id=self.kg,
            meta_data={_MODULE: {'nitrite_ppm': 120}},
            lines=[
                RecipeLineInputDTO(
                    child_template_id=self.meat.id,
                    qty_per_batch=Decimal('10'),
                    unit='kg',
                    uom_id=self.kg,
                    meta_data={_MODULE: {'base': True}},
                ),
                RecipeLineInputDTO(
                    child_template_id=self.salt.id,
                    qty_per_batch=Decimal('250'),
                    unit='g',
                    uom_id=self.g,
                ),
            ],
        )


@pytest.fixture
def curing(db_session: Session, mk_org: Organization) -> _Curing:
    return _Curing(db_session, mk_org)


@pytest.fixture
def context(mk_user: User) -> UserContextDTO:
    return UserContextDTO(id=mk_user.id, organization_id=mk_user.organization_id)


def _recipe_id(engine: AsyncEngine, curing: _Curing, context: UserContextDTO) -> UUID:
    async def _create(db: AsyncSession) -> UUID:
        return await maker_api.create_recipe_async(
            db, curing.org.id, context, curing.recipe()
        )

    return run_in_async_session(engine, _create)


class TestARecipeCreatedThroughTheApi:
    def test_the_recipe_is_written_with_its_lines_as_the_screen_writes_it(
        self,
        client: TestClient,
        async_engine_fixture: AsyncEngine,
        mk_auth_headers: dict[str, str],
        curing: _Curing,
        context: UserContextDTO,
    ) -> None:
        recipe_id = _recipe_id(async_engine_fixture, curing, context)

        read = client.get(f'{_API}/recipes/{recipe_id}', headers=mk_auth_headers)

        assert read.status_code == 200, read.text
        body = read.json()
        assert body['name'] == 'Sausage'
        assert body['is_default'] is True
        assert Decimal(str(body['batch_yield_qty'])) == Decimal('9')
        assert {
            line['child_template_id']: Decimal(str(line['qty_per_batch']))
            for line in body['lines']
        } == {str(curing.meat.id): Decimal('10'), str(curing.salt.id): Decimal('250')}

    def test_the_modules_fields_come_back_on_the_recipe_and_its_line(
        self,
        client: TestClient,
        async_engine_fixture: AsyncEngine,
        mk_auth_headers: dict[str, str],
        curing: _Curing,
        context: UserContextDTO,
    ) -> None:
        recipe_id = _recipe_id(async_engine_fixture, curing, context)

        body = client.get(f'{_API}/recipes/{recipe_id}', headers=mk_auth_headers).json()

        assert body['meta_data'] == {_MODULE: {'nitrite_ppm': 120}}
        by_product = {line['child_template_id']: line for line in body['lines']}
        assert by_product[str(curing.meat.id)]['meta_data'] == {_MODULE: {'base': True}}
        assert by_product[str(curing.salt.id)]['meta_data'] == {}

    def test_a_line_the_screen_would_refuse_leaves_no_recipe_behind(
        self,
        client: TestClient,
        async_engine_fixture: AsyncEngine,
        mk_auth_headers: dict[str, str],
        curing: _Curing,
        context: UserContextDTO,
    ) -> None:
        recipe = curing.recipe()
        recipe.lines[1].child_template_id = curing.sausage.id  # its own product

        async def _create(db: AsyncSession) -> UUID:
            return await maker_api.create_recipe_async(
                db, curing.org.id, context, recipe
            )

        with pytest.raises(ServiceRejectionError):
            run_in_async_session(async_engine_fixture, _create)

        listed = client.get(f'{_API}/recipes', headers=mk_auth_headers)
        assert listed.status_code == 200, listed.text
        assert listed.json()['items'] == []


class TestABatchSizedFromABaseIngredient:
    def _batch(
        self,
        curing: _Curing,
        recipe_id: UUID,
        output: StorageLocation,
        *,
        base: BatchBaseDTO,
        cure_until: str,
    ) -> BatchInputDTO:
        return BatchInputDTO(
            output_template_id=curing.sausage.id,
            recipe_id=recipe_id,
            output_location_id=output.id,
            base=base,
            confirm_shortage=True,
            meta_data={_MODULE: {'cure_until': cure_until}},
        )

    def test_the_other_lines_follow_the_ingredient_the_cook_weighed(
        self,
        client: TestClient,
        async_engine_fixture: AsyncEngine,
        mk_auth_headers: dict[str, str],
        mk_output_loc: StorageLocation,
        curing: _Curing,
        context: UserContextDTO,
    ) -> None:
        recipe_id = _recipe_id(async_engine_fixture, curing, context)
        cure_until = _cure_until()
        batch = self._batch(
            curing,
            recipe_id,
            mk_output_loc,
            base=BatchBaseDTO(
                template_id=curing.meat.id, qty=Decimal('25000'), uom_id=curing.g
            ),
            cure_until=cure_until,
        )

        async def _create(db: AsyncSession) -> UUID:
            return await maker_api.create_batch_async(db, curing.org.id, context, batch)

        batch_id = run_in_async_session(async_engine_fixture, _create)

        read = client.get(
            f'{_API}/production/orders/{batch_id}', headers=mk_auth_headers
        )
        assert read.status_code == 200, read.text
        body = read.json()
        # 25 kg of meat is 2.5 batches: 2.5 x 9 kg out, 2.5 x 250 g of salt in.
        assert body['status'] == 'DRAFT'
        assert Decimal(str(body['planned_qty'])) == Decimal('22.5')
        put_in = {
            each['template_id']: Decimal(str(each['qty']))
            for each in body['from_ingredients']['ingredients']
        }
        assert put_in == {
            str(curing.meat.id): Decimal('25'),
            str(curing.salt.id): Decimal('625'),
        }
        assert body['meta_data'] == {_MODULE: {'cure_until': cure_until}}

    def test_a_base_the_recipe_does_not_use_is_refused(
        self,
        async_engine_fixture: AsyncEngine,
        mk_output_loc: StorageLocation,
        curing: _Curing,
        context: UserContextDTO,
    ) -> None:
        recipe_id = _recipe_id(async_engine_fixture, curing, context)
        cure_until = _cure_until()
        batch = self._batch(
            curing,
            recipe_id,
            mk_output_loc,
            base=BatchBaseDTO(template_id=curing.sausage.id, qty=Decimal('1')),
            cure_until=cure_until,
        )

        async def _create(db: AsyncSession) -> UUID:
            return await maker_api.create_batch_async(db, curing.org.id, context, batch)

        with pytest.raises(ServiceRejectionError):
            run_in_async_session(async_engine_fixture, _create)


class TestAModulesOwnFields:
    def test_a_module_replaces_clears_and_leaves_the_others_alone(
        self,
        client: TestClient,
        async_engine_fixture: AsyncEngine,
        mk_auth_headers: dict[str, str],
        mk_output_loc: StorageLocation,
        curing: _Curing,
        context: UserContextDTO,
    ) -> None:
        recipe_id = _recipe_id(async_engine_fixture, curing, context)

        async def _write(db: AsyncSession) -> dict[str, object]:
            org = curing.org.id
            await maker_api.set_module_data_async(
                db, org, 'recipe', recipe_id, 'other_trade', {'kept': 1}
            )
            await maker_api.set_module_data_async(
                db, org, 'recipe', recipe_id, _MODULE, {'nitrite_ppm': 100}
            )
            replaced = await maker_api.get_module_data_async(
                db, org, 'recipe', recipe_id, _MODULE
            )
            await maker_api.set_module_data_async(
                db, org, 'recipe', recipe_id, _MODULE, {}
            )
            cleared = await maker_api.get_module_data_async(
                db, org, 'recipe', recipe_id, _MODULE
            )
            return {'replaced': replaced, 'cleared': cleared}

        seen = run_in_async_session(async_engine_fixture, _write)

        assert seen == {'replaced': {'nitrite_ppm': 100}, 'cleared': {}}
        body = client.get(f'{_API}/recipes/{recipe_id}', headers=mk_auth_headers).json()
        assert body['meta_data'] == {'other_trade': {'kept': 1}}

    def test_a_record_of_another_organization_is_not_found(
        self,
        async_engine_fixture: AsyncEngine,
        h: ModuleTestHelper,
        curing: _Curing,
        context: UserContextDTO,
    ) -> None:
        recipe_id = _recipe_id(async_engine_fixture, curing, context)
        other = h.create_org('Other Org', ['core', 'maker'])

        async def _write(db: AsyncSession) -> None:
            await maker_api.set_module_data_async(
                db, other.id, 'recipe', recipe_id, _MODULE, {'x': 1}
            )

        with pytest.raises(LookupError):
            run_in_async_session(async_engine_fixture, _write)
