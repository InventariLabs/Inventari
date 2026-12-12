"""A trade module says how its products are labelled; production applies it.

A cured-meat module lists the ingredients its own way, leaves the casing off
the list and adds the statement its trade requires. The label is still
composed by production — the recipe page, the printed label and
``maker_api.label_text_async`` all read the same composition.
"""

from __future__ import annotations

from collections.abc import Iterator
from decimal import Decimal
from uuid import UUID

import pytest
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession
from sqlalchemy.orm import Session

from app.core.contracts import (
    LabelRulesDTO,
    LabelStatementDTO,
    RecipeInputDTO,
    RecipeLineInputDTO,
    UserContextDTO,
)
from app.core.testing import ModuleTestHelper
from app.models.organization import Organization
from app.models.product_template import ProductTemplate
from app.models.user import User
from app.modules.maker.maker_api import maker_api
from tests.integration._shelf import run_in_async_session

from .test_a_trade_module_builds_on_the_production_door import _Curing

pytestmark = pytest.mark.integration

_MODULE = 'cured_meats'


@pytest.fixture
def mk_org(h: ModuleTestHelper) -> Organization:
    """An organization where the add-on is switched on, as an installed one is."""
    return h.create_org(
        'Butcher',
        ['core', 'items', 'locations', 'categories', 'stats', 'maker', _MODULE],
    )


@pytest.fixture
def rules() -> Iterator[list[LabelRulesDTO | None]]:
    """What the add-on answers; one entry, replaced by each test."""
    answer: list[LabelRulesDTO | None] = [None]

    async def provider(
        _db: AsyncSession, _org_id: UUID, _template_id: UUID
    ) -> LabelRulesDTO | None:
        return answer[0]

    maker_api.register_label_rules(_MODULE, provider)
    yield answer

    async def nothing(
        _db: AsyncSession, _org_id: UUID, _template_id: UUID
    ) -> LabelRulesDTO | None:
        return None

    maker_api.register_label_rules(_MODULE, nothing)


def _casing(curing: _Curing, db_session: Session) -> ProductTemplate:
    template = ProductTemplate(organization_id=curing.org.id, name='Casing')
    db_session.add(template)
    db_session.commit()
    db_session.refresh(template)
    return template


def _label(
    engine: AsyncEngine,
    curing: _Curing,
    context: UserContextDTO,
    lines: list[RecipeLineInputDTO],
    lang: str = 'en',
) -> str | None:
    async def _compose(db: AsyncSession) -> str | None:
        await maker_api.create_recipe_async(
            db,
            curing.org.id,
            context,
            RecipeInputDTO(
                output_template_id=curing.sausage.id,
                name='Sausage',
                batch_yield_qty=Decimal('9'),
                batch_yield_uom_id=curing.kg,
                lines=lines,
            ),
        )
        return await maker_api.label_text_async(
            db, curing.org.id, curing.sausage.id, lang
        )

    return run_in_async_session(engine, _compose)


def _lines(curing: _Curing, casing: ProductTemplate) -> list[RecipeLineInputDTO]:
    """Salt is written first; the meat outweighs it; the casing is counted."""
    return [
        RecipeLineInputDTO(
            child_template_id=curing.salt.id,
            qty_per_batch=Decimal('250'),
            unit='g',
            uom_id=curing.g,
        ),
        RecipeLineInputDTO(
            child_template_id=curing.meat.id,
            qty_per_batch=Decimal('10'),
            unit='kg',
            uom_id=curing.kg,
        ),
        RecipeLineInputDTO(
            child_template_id=casing.id, qty_per_batch=Decimal('4'), unit='pcs'
        ),
    ]


@pytest.fixture
def curing(db_session: Session, mk_org: Organization) -> _Curing:
    return _Curing(db_session, mk_org)


@pytest.fixture
def context(mk_user: User) -> UserContextDTO:
    return UserContextDTO(id=mk_user.id, organization_id=mk_user.organization_id)


class TestALabelComposedWithAModulesRules:
    def test_without_rules_the_list_is_by_weight_as_production_composes_it(
        self,
        async_engine_fixture: AsyncEngine,
        curing: _Curing,
        context: UserContextDTO,
        db_session: Session,
        rules: list[LabelRulesDTO | None],
    ) -> None:
        text = _label(
            async_engine_fixture,
            curing,
            context,
            _lines(curing, _casing(curing, db_session)),
        )

        assert text == 'Ingredients: Pork shoulder, Curing salt, Casing.'

    def test_the_module_orders_excludes_and_adds_its_statements(
        self,
        async_engine_fixture: AsyncEngine,
        curing: _Curing,
        context: UserContextDTO,
        db_session: Session,
        rules: list[LabelRulesDTO | None],
    ) -> None:
        casing = _casing(curing, db_session)
        rules[0] = LabelRulesDTO(
            order='name',
            exclude_template_ids=[casing.id],
            statements=[
                LabelStatementDTO(
                    en='Prepared with 120 g of meat per 100 g.',
                    pl='Przygotowano ze 120 g mięsa na 100 g.',
                )
            ],
        )

        text = _label(async_engine_fixture, curing, context, _lines(curing, casing))

        assert text == (
            'Ingredients: Curing salt, Pork shoulder. '
            'Prepared with 120 g of meat per 100 g.'
        )

    def test_the_recipes_own_order_is_kept_when_the_module_asks_for_it(
        self,
        async_engine_fixture: AsyncEngine,
        curing: _Curing,
        context: UserContextDTO,
        db_session: Session,
        rules: list[LabelRulesDTO | None],
    ) -> None:
        rules[0] = LabelRulesDTO(order='recipe')

        text = _label(
            async_engine_fixture,
            curing,
            context,
            _lines(curing, _casing(curing, db_session)),
        )

        assert text == 'Ingredients: Curing salt, Pork shoulder, Casing.'

    def test_a_statement_is_worded_in_the_language_of_the_label(
        self,
        async_engine_fixture: AsyncEngine,
        curing: _Curing,
        context: UserContextDTO,
        db_session: Session,
        rules: list[LabelRulesDTO | None],
    ) -> None:
        rules[0] = LabelRulesDTO(
            statements=[
                LabelStatementDTO(en='Cured.', pl='Peklowane.'),
                LabelStatementDTO(en='Keep cold.'),
            ]
        )

        text = _label(
            async_engine_fixture,
            curing,
            context,
            _lines(curing, _casing(curing, db_session)),
            lang='pl',
        )

        assert text is not None
        assert text.endswith('Peklowane. Keep cold.')

    def test_a_module_that_is_off_for_the_organization_is_not_asked(
        self,
        async_engine_fixture: AsyncEngine,
        curing: _Curing,
        context: UserContextDTO,
        db_session: Session,
        rules: list[LabelRulesDTO | None],
    ) -> None:
        rules[0] = LabelRulesDTO(order='name', statements=[LabelStatementDTO(en='X.')])
        curing.org.enabled_modules = [
            m for m in curing.org.enabled_modules if m != _MODULE
        ]
        db_session.commit()

        text = _label(
            async_engine_fixture,
            curing,
            context,
            _lines(curing, _casing(curing, db_session)),
        )

        assert text == 'Ingredients: Pork shoulder, Curing salt, Casing.'
