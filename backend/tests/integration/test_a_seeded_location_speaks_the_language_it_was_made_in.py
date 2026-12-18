"""A location a module seeds is named in the language it was enabled in.

A seeded name is written in the language the seeding runs in, and the stored
name is what every surface reads: the path under the picker, the search box,
the printed label on the door and every exported document.

A location's name is data. It is editable, it is printed, it is exported: the
place to choose its language is the moment it is written, once, and every
reader agrees from then on.
"""

from uuid import uuid4

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.i18n.service import set_current_lang
from app.models.organization import Organization
from app.models.storage_location import StorageLocation
from app.models.user import User
from app.modules.equipment.module import EquipmentModule
from app.services.token_service import get_password_hash


@pytest.fixture
async def seed_org(real_async_db_session: AsyncSession) -> Organization:
    org = Organization(name='Seed Language Org', enabled_modules=['core'])
    real_async_db_session.add(org)
    await real_async_db_session.commit()
    await real_async_db_session.refresh(org)
    return org


@pytest.fixture
async def seed_user(
    real_async_db_session: AsyncSession, seed_org: Organization
) -> User:
    user = User(
        email=f'seed_{uuid4().hex[:8]}@test.com',
        hashed_password=get_password_hash('pass'),
        full_name='Seed User',
        organization_id=seed_org.id,
        role='admin',
        is_active=True,
    )
    real_async_db_session.add(user)
    await real_async_db_session.commit()
    await real_async_db_session.refresh(user)
    return user


async def _names(db: AsyncSession, organization_id) -> dict[str, StorageLocation]:
    rows = (
        (
            await db.execute(
                select(StorageLocation).where(
                    StorageLocation.organization_id == organization_id
                )
            )
        )
        .scalars()
        .all()
    )
    return {
        (row.settings or {}).get('seed', {}).get('code', row.name): row for row in rows
    }


async def _row_count(db: AsyncSession, organization_id) -> int:
    return (
        await db.execute(
            select(func.count())
            .select_from(StorageLocation)
            .where(StorageLocation.organization_id == organization_id)
        )
    ).scalar_one()


class TestTheSeedIsWrittenInTheReadersLanguage:
    async def test_polish_session_seeds_polish_names(
        self,
        real_async_db_session: AsyncSession,
        seed_org: Organization,
        seed_user: User,
    ) -> None:
        set_current_lang('pl')
        try:
            await EquipmentModule()._seed_default_storage_locations(
                seed_org.id, real_async_db_session, seed_user
            )
            await real_async_db_session.flush()
        finally:
            set_current_lang('en')

        rows = await _names(real_async_db_session, seed_org.id)
        assert rows['MAIN_WAREHOUSE'].name == 'Magazyn główny'
        # The handle records what was written, not the English it came from --
        # otherwise every later pass reads the row as still untouched.
        assert rows['MAIN_WAREHOUSE'].settings['seed']['name'] == 'Magazyn główny'

    async def test_a_language_without_a_translation_keeps_the_declaration(
        self,
        real_async_db_session: AsyncSession,
        seed_org: Organization,
        seed_user: User,
    ) -> None:
        set_current_lang('it')
        try:
            await EquipmentModule()._seed_default_storage_locations(
                seed_org.id, real_async_db_session, seed_user
            )
            await real_async_db_session.flush()
        finally:
            set_current_lang('en')

        rows = await _names(real_async_db_session, seed_org.id)
        assert rows['MAIN_WAREHOUSE'].name == 'Main Warehouse'


class TestARowStillCarryingTheInstallDayEnglish:
    """Organizations seeded before the language was chosen at write time.

    Their rows hold the English literal and a handle recording that same
    literal, which is exactly what says nobody has touched them. Enabling the
    module again brings those into the language of the session doing it, once:
    the handle then records the new name, so a later enable in a third
    language leaves the row alone. A row the user renamed is never touched,
    whichever language anyone enables in.
    """

    async def _seed_english_row(
        self, db: AsyncSession, organization_id, user, name: str
    ) -> StorageLocation:
        row = StorageLocation(
            name=name,
            behavior_mode='STOCK',
            context_tag=None,
            usage='internal',
            organization_id=organization_id,
            created_by=user.id,
            settings={'seed': {'code': 'MAIN_WAREHOUSE', 'name': 'Main Warehouse'}},
        )
        db.add(row)
        await db.commit()
        await db.refresh(row)
        return row

    async def test_an_untouched_row_joins_the_language(
        self,
        real_async_db_session: AsyncSession,
        seed_org: Organization,
        seed_user: User,
    ) -> None:
        await self._seed_english_row(
            real_async_db_session, seed_org.id, seed_user, 'Main Warehouse'
        )

        set_current_lang('pl')
        try:
            await EquipmentModule()._seed_default_storage_locations(
                seed_org.id, real_async_db_session, seed_user
            )
            await real_async_db_session.flush()
        finally:
            set_current_lang('en')

        rows = await _names(real_async_db_session, seed_org.id)
        assert rows['MAIN_WAREHOUSE'].name == 'Magazyn główny'
        assert rows['MAIN_WAREHOUSE'].settings['seed']['name'] == 'Magazyn główny'
        # The seed did not add a second warehouse beside the row that was
        # already there; the equipment store is the only other place.
        assert await _row_count(real_async_db_session, seed_org.id) == 2

    async def test_a_renamed_row_keeps_the_name_its_owner_gave_it(
        self,
        real_async_db_session: AsyncSession,
        seed_org: Organization,
        seed_user: User,
    ) -> None:
        await self._seed_english_row(
            real_async_db_session, seed_org.id, seed_user, 'Basement rack'
        )

        set_current_lang('pl')
        try:
            await EquipmentModule()._seed_default_storage_locations(
                seed_org.id, real_async_db_session, seed_user
            )
            await real_async_db_session.flush()
        finally:
            set_current_lang('en')

        rows = await _names(real_async_db_session, seed_org.id)
        assert rows['MAIN_WAREHOUSE'].name == 'Basement rack'
