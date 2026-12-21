"""A new organization starts in the currency its builder's language or country names.

A Polish founder's organization starts in złoty, a German one in euro; an
explicit currency stays as chosen. The create API and registration share that
default, so an organization provisioned without walking onboarding still opens
its first price in the right currency.
"""

from __future__ import annotations

import uuid

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.testing import auth_headers_for
from app.models.organization import Organization
from app.models.user import User
from app.schemas.organization import OrganizationCreate
from app.schemas.user import UserCreate
from app.services._org_writes import create_organization
from app.services.auth_service import AuthService
from app.services.token_service import get_password_hash

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


async def _founder(db: AsyncSession, language: str) -> User:
    user = User(
        email=f'founder_{uuid.uuid4().hex[:8]}@example.com',
        hashed_password=get_password_hash('testpassword123'),
        full_name='Founder',
        preferred_language=language,
        role='user',
        is_active=True,
    )
    db.add(user)
    await db.flush()
    return user


async def _currency_of(db: AsyncSession, organization_id: uuid.UUID) -> str | None:
    return await db.scalar(
        select(Organization.currency).where(Organization.id == organization_id)
    )


class TestRegistration:
    async def test_a_polish_registrant_starts_in_zloty(
        self, real_async_db_session: AsyncSession
    ) -> None:
        db = real_async_db_session
        user = await AuthService.register_user_async(
            db,
            UserCreate(
                email=f'zosia_{uuid.uuid4().hex[:8]}@example.com',
                full_name='Zosia',
                password='Str0ng!passphrase',
                preferred_language='pl',
            ),
        )
        assert user.organization_id is not None
        assert await _currency_of(db, user.organization_id) == 'PLN'

    async def test_a_german_registrant_starts_in_euro(
        self, real_async_db_session: AsyncSession
    ) -> None:
        db = real_async_db_session
        user = await AuthService.register_user_async(
            db,
            UserCreate(
                email=f'anna_{uuid.uuid4().hex[:8]}@example.com',
                full_name='Anna',
                password='Str0ng!passphrase',
                preferred_language='de',
            ),
        )
        assert user.organization_id is not None
        assert await _currency_of(db, user.organization_id) == 'EUR'


class TestCreateService:
    @pytest.mark.parametrize(
        ('language', 'country', 'expected'),
        [
            ('pl', None, 'PLN'),
            ('de', None, 'EUR'),
            ('pl', 'DE', 'EUR'),
            ('pl', 'GB', 'GBP'),
        ],
    )
    async def test_default_comes_from_language_or_country(
        self,
        real_async_db_session: AsyncSession,
        language: str,
        country: str | None,
        expected: str,
    ) -> None:
        db = real_async_db_session
        founder = await _founder(db, language)

        organization = await create_organization(
            db,
            OrganizationCreate(name='Founded', country=country),
            founder,
        )

        assert organization.currency == expected

    async def test_an_explicit_currency_wins(
        self, real_async_db_session: AsyncSession
    ) -> None:
        db = real_async_db_session
        founder = await _founder(db, 'pl')

        organization = await create_organization(
            db,
            OrganizationCreate(name='Founded', currency='CHF', country='PL'),
            founder,
        )

        assert organization.currency == 'CHF'


class TestCreateApi:
    async def test_omitted_currency_follows_the_callers_language(
        self, real_async_client, real_async_db_session: AsyncSession
    ) -> None:
        db = real_async_db_session
        founder = await _founder(db, 'pl')
        await db.commit()

        response = await real_async_client.post(
            '/api/v1/organizations',
            json={'name': 'Fundacja'},
            headers=auth_headers_for(founder),
        )

        assert response.status_code == 201, response.text
        assert response.json()['currency'] == 'PLN'


class TestQaFixture:
    async def test_the_fixture_admin_language_sets_the_new_org_currency(
        self,
        real_async_db_session: AsyncSession,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        from app.cli import commands_qa
        from app.i18n import service as i18n_service
        from app.models import user as user_model

        monkeypatch.setenv('DEFAULT_LANGUAGE', 'pl')
        user_model.get_default_language.cache_clear()
        i18n_service.get_default_language.cache_clear()
        try:
            org, admin = await commands_qa._ensure_org(
                real_async_db_session, 'empty', 'QaFixture123'
            )
        finally:
            user_model.get_default_language.cache_clear()
            i18n_service.get_default_language.cache_clear()

        assert admin.preferred_language == 'pl'
        assert org.currency == 'PLN'
