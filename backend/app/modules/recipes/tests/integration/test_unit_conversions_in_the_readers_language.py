"""The conversion list answers in the reader's language and keeps the own rows.

System conversions exist once per seeded language; a reader of a language
without any gets the English ones. An organization's own conversion is its
data, so every language lists it, and it stands for the system row of the
same ingredient and unit.
"""

from __future__ import annotations

import uuid
from decimal import Decimal

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.models.organization import Organization
from app.modules.recipes.models import UnitConversion
from app.modules.recipes.unit_conversion_service import (
    list_conversions,
    seed_system_conversions,
)

CONVERSIONS_URL = '/api/v1/recipes/unit-conversions'


def _row(
    name: str,
    lang: str,
    key: str = 'flour',
    organization_id: uuid.UUID | None = None,
) -> UnitConversion:
    return UnitConversion(
        organization_id=organization_id,
        lang=lang,
        ingredient_key=key,
        ingredient_name=name,
        source_unit='cup',
        metric_quantity=Decimal('125'),
        metric_unit='g',
        category='dry',
        is_system=organization_id is None,
    )


@pytest.fixture
def system_rows(db_session: Session) -> None:
    db_session.add_all(
        [
            _row('Flour', 'en'),
            _row('Sugar', 'en', key='sugar'),
            _row('Mąka', 'pl'),
            _row('Cukier', 'pl', key='sugar'),
        ]
    )
    db_session.commit()


def _listed(client: TestClient, headers: dict[str, str], lang: str) -> list[str]:
    response = client.get(f'{CONVERSIONS_URL}?lang={lang}', headers=headers)
    assert response.status_code == 200, response.text
    return sorted(row['ingredient_name'] for row in response.json()['items'])


def _create(
    client: TestClient,
    headers: dict[str, str],
    name: str,
    lang: str,
    key: str,
) -> None:
    response = client.post(
        CONVERSIONS_URL,
        json={
            'ingredient_key': key,
            'ingredient_name': name,
            'source_unit': 'cup',
            'metric_quantity': '130',
            'metric_unit': 'g',
            'lang': lang,
        },
        headers=headers,
    )
    assert response.status_code == 201, response.text


@pytest.mark.integration
@pytest.mark.usefixtures('system_rows')
class TestTheListFollowsTheReadersLanguage:
    def test_a_polish_reader_gets_the_polish_rows_and_the_own_one(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        _create(client, auth_headers, 'Kasza', 'pl', key='groats')

        assert _listed(client, auth_headers, 'pl') == ['Cukier', 'Kasza', 'Mąka']

    def test_a_language_without_system_rows_gets_the_english_ones(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        assert _listed(client, auth_headers, 'it') == ['Flour', 'Sugar']

    def test_an_own_row_of_another_language_stands_for_the_system_row(
        self, client: TestClient, auth_headers: dict[str, str]
    ) -> None:
        _create(client, auth_headers, 'Our flour', 'en', key='flour')

        assert _listed(client, auth_headers, 'pl') == ['Cukier', 'Our flour']

    @pytest.mark.parametrize(
        ('reader', 'expected'),
        [('pl', 'Nasza mąka'), ('en', 'Our flour'), ('it', 'Our flour')],
    )
    def test_among_own_rows_the_readers_language_wins_then_english(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
        reader: str,
        expected: str,
    ) -> None:
        """Rows held twice in the database: no write through the API makes them."""
        _create(client, auth_headers, 'Notre farine', 'fr', key='flour')
        organization_id = db_session.scalars(
            select(UnitConversion.organization_id).where(
                UnitConversion.ingredient_name == 'Notre farine'
            )
        ).one()
        db_session.add_all(
            [
                _row('Nasza mąka', 'pl', organization_id=organization_id),
                _row('Our flour', 'en', organization_id=organization_id),
            ]
        )
        db_session.commit()

        assert expected in _listed(client, auth_headers, reader)
        assert len(_listed(client, auth_headers, reader)) == 2

    def test_another_organizations_row_is_not_listed(
        self,
        client: TestClient,
        auth_headers: dict[str, str],
        db_session: Session,
    ) -> None:
        stranger = Organization(name='Stranger', enabled_modules=['core', 'recipes'])
        db_session.add(stranger)
        db_session.flush()
        db_session.add(_row('Their flour', 'pl', organization_id=stranger.id))
        db_session.commit()

        assert _listed(client, auth_headers, 'pl') == ['Cukier', 'Mąka']


@pytest.mark.integration
@pytest.mark.parametrize(
    ('lang', 'name'),
    [
        ('de', 'Knoblauch (1 Zehe)'),
        ('fr', 'Ail (1 gousse)'),
        ('es', 'Ajo (1 diente)'),
        ('pt', 'Alho (1 dente)'),
    ],
)
async def test_every_maintained_language_seeds_its_own_ingredient_names(
    real_async_db_session: AsyncSession, lang: str, name: str
) -> None:
    """A reader of a seeded language gets that language's names, not English."""
    db = real_async_db_session
    await seed_system_conversions(db)

    rows = await list_conversions(db, uuid.uuid4(), lang)
    english = await list_conversions(db, uuid.uuid4(), 'en')

    assert len(rows) == len(english)
    garlic = next(row for row in rows if row.ingredient_key == 'garlic')
    assert garlic.ingredient_name == name
