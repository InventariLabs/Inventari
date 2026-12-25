"""A module whose manifest says ``not_released`` is off on a production instance.

The module ships in the code; what the instance does not offer is switching
it on. Every path that turns a module on refuses it, the module list leaves it
out, its routes answer as for a module that is off, and what an organization
stored about it stays as it was. A development or test stack, which sets
``ALLOW_UNRELEASED_MODULES``, uses the module as any other.

A real registered module stands in for the unfinished one: the tests mark its
metadata, so its routes are the real routes.
"""

from __future__ import annotations

import uuid

import pytest
from fastapi import status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.core import module_safety
from app.core._base_module import BaseModule
from app.core._module_declarations import ModuleMetadata
from app.core.exceptions import ServiceRejectionError
from app.core.module_manifest_schema import ModuleManifest
from app.core.module_registry import module_registry
from app.core.product_profiles import ProductProfile
from app.core.testing import auth_headers_for
from app.models.organization import Organization
from app.models.user import User
from app.services.focus_mode_service import FocusModeError, preview_focus_mode
from app.services.onboarding_service import apply_onboarding_profile_async
from app.services.profile_switch_service import apply_profile_switch

MARKED = 'rentals'
ITS_ROUTE = '/api/v1/rentals/today'
ITS_REQUIREMENT = 'equipment'


@pytest.fixture
def production(monkeypatch: pytest.MonkeyPatch) -> None:
    """A production instance with the module marked as not released."""
    monkeypatch.setattr(settings, 'ALLOW_UNRELEASED_MODULES', False)
    module = module_registry.get(MARKED)
    assert module is not None
    monkeypatch.setattr(module.metadata, 'not_released', True)


@pytest.fixture
def development(monkeypatch: pytest.MonkeyPatch) -> None:
    """A development stack with the same module marked as not released."""
    monkeypatch.setattr(settings, 'ALLOW_UNRELEASED_MODULES', True)
    module = module_registry.get(MARKED)
    assert module is not None
    monkeypatch.setattr(module.metadata, 'not_released', True)


async def _admin_of(
    session: AsyncSession, enabled_modules: list[str]
) -> tuple[Organization, User]:
    org = Organization(
        name=f'Unreleased Org {uuid.uuid4().hex[:8]}', enabled_modules=enabled_modules
    )
    session.add(org)
    await session.flush()
    user = User(
        email=f'unreleased_{uuid.uuid4().hex[:8]}@example.com',
        hashed_password='x',
        full_name='Admin',
        organization_id=org.id,
        role='admin',
        is_active=True,
    )
    session.add(user)
    await session.commit()
    return org, user


def _profile(*modules: str) -> ProductProfile:
    return ProductProfile(
        id='clean_core',
        name='Custom',
        description='Minimal.',
        default_modules=['core', 'items', 'locations', 'categories', *modules],
        suggested_modules=[],
        seed_profile='clean_core',
    )


@pytest.mark.unit
class TestTheManifestField:
    BASE = {
        'name': 'sales_probe',
        'version': '0.1.0',
        'module_type': 'official',
    }

    def test_a_manifest_may_mark_the_module(self):
        assert ModuleManifest(**self.BASE, not_released=True).not_released is True

    def test_a_manifest_that_says_nothing_is_released(self):
        assert ModuleManifest(**self.BASE).not_released is False

    def test_the_mark_reaches_the_module_metadata(self):
        from app.core.define_module import _manifest_to_metadata

        manifest = ModuleManifest(**self.BASE, not_released=True)
        assert _manifest_to_metadata(manifest).not_released is True


@pytest.mark.integration
@pytest.mark.asyncio
class TestOnAProductionInstance:
    async def test_the_module_list_leaves_it_out(
        self, production, real_async_client, real_async_db_session
    ):
        _, user = await _admin_of(real_async_db_session, ['core'])

        response = await real_async_client.get(
            '/api/v1/modules/available', headers=auth_headers_for(user)
        )

        names = {m['name'] for m in response.json()['items']}
        assert response.status_code == status.HTTP_200_OK, response.text
        assert MARKED not in names
        assert ITS_REQUIREMENT in names

    async def test_the_toggle_refuses_it(
        self, production, real_async_client, real_async_db_session
    ):
        org, user = await _admin_of(real_async_db_session, ['core', ITS_REQUIREMENT])

        response = await real_async_client.post(
            '/api/v1/modules/toggle',
            json={'module_name': MARKED, 'enabled': True},
            headers=auth_headers_for(user),
        )

        assert response.status_code == status.HTTP_404_NOT_FOUND, response.text
        await real_async_db_session.refresh(org)
        assert MARKED not in org.enabled_modules

    async def test_the_enable_preview_does_not_know_it(
        self, production, real_async_client, real_async_db_session
    ):
        _, user = await _admin_of(real_async_db_session, ['core'])

        response = await real_async_client.get(
            f'/api/v1/modules/{MARKED}/enable-preview', headers=auth_headers_for(user)
        )

        assert response.status_code == status.HTTP_404_NOT_FOUND, response.text

    async def test_a_profile_switch_leaves_it_out(
        self, production, real_async_db_session, async_test_user, async_test_household
    ):
        async_test_household.enabled_modules = ['core']
        async_test_household.active_profile_id = 'clean_core'
        await real_async_db_session.flush()
        profile = _profile(ITS_REQUIREMENT, MARKED)

        plan = await apply_profile_switch(
            db=real_async_db_session,
            organization=async_test_household,
            profile=profile,
            modules=list(module_registry.get_all()),
            user=async_test_user,
        )

        assert MARKED not in plan.final_enabled_modules
        assert MARKED not in async_test_household.enabled_modules
        assert ITS_REQUIREMENT in async_test_household.enabled_modules

    async def test_a_profile_switch_keeps_what_an_organization_already_holds(
        self, production, real_async_db_session, async_test_user, async_test_household
    ):
        async_test_household.enabled_modules = ['core', ITS_REQUIREMENT, MARKED]
        async_test_household.active_profile_id = 'clean_core'
        await real_async_db_session.flush()

        await apply_profile_switch(
            db=real_async_db_session,
            organization=async_test_household,
            profile=_profile(ITS_REQUIREMENT),
            modules=list(module_registry.get_all()),
            user=async_test_user,
        )

        assert MARKED in async_test_household.enabled_modules

    async def test_onboarding_leaves_it_out(
        self, production, real_async_db_session, async_test_user, async_test_household
    ):
        async_test_household.onboarding_completed = False
        await real_async_db_session.flush()

        org = await apply_onboarding_profile_async(
            real_async_db_session,
            async_test_household,
            'clean_core',
            profile=_profile(ITS_REQUIREMENT, MARKED),
            user=async_test_user,
        )

        assert MARKED not in org.enabled_modules
        assert ITS_REQUIREMENT in org.enabled_modules

    async def test_onboarding_does_not_offer_it_to_a_ticked_selection(
        self, production, real_async_db_session, async_test_user, async_test_household
    ):
        async_test_household.onboarding_completed = False
        await real_async_db_session.flush()

        with pytest.raises(ServiceRejectionError):
            await apply_onboarding_profile_async(
                real_async_db_session,
                async_test_household,
                'clean_core',
                profile=_profile(ITS_REQUIREMENT, MARKED),
                modules=[MARKED],
                user=async_test_user,
            )

    async def test_onboarding_does_not_take_it_from_the_suggested_list(
        self, production, real_async_db_session, async_test_user, async_test_household
    ):
        async_test_household.onboarding_completed = False
        await real_async_db_session.flush()
        profile = _profile(ITS_REQUIREMENT).model_copy(
            update={'suggested_modules': [MARKED]}
        )

        with pytest.raises(ServiceRejectionError):
            await apply_onboarding_profile_async(
                real_async_db_session,
                async_test_household,
                'clean_core',
                profile=profile,
                modules=[MARKED],
                user=async_test_user,
            )

    async def test_focus_mode_does_not_know_it(
        self, production, real_async_db_session, async_test_household
    ):
        with pytest.raises(FocusModeError):
            preview_focus_mode(organization=async_test_household, focus_module=MARKED)

    async def test_an_always_on_grant_does_not_carry_it(
        self, production, monkeypatch, real_async_db_session
    ):
        monkeypatch.setattr(
            module_safety,
            'ALWAYS_ON_MODULES',
            module_safety.ALWAYS_ON_MODULES | {MARKED},
        )
        monkeypatch.setattr(
            module_safety,
            'ALWAYS_ON_SHIPPED_MODULES',
            module_safety.ALWAYS_ON_SHIPPED_MODULES | {MARKED},
        )
        _, user = await _admin_of(real_async_db_session, ['core'])

        assert module_safety.is_always_on(MARKED) is False
        assert Organization.is_module_enabled_value(['core'], MARKED) is False

    async def test_the_premium_default_of_an_empty_set_does_not_switch_it_on(
        self, production, real_async_client, real_async_db_session
    ):
        """An organization that stored no opinion gets every released,
        non-premium module; the marked one is not among them."""
        assert Organization.is_module_enabled_value([], MARKED) is False
        assert Organization.is_module_enabled_value(None, ITS_REQUIREMENT) is True

        _, user = await _admin_of(real_async_db_session, [])
        response = await real_async_client.get(
            '/api/v1/modules/my', headers=auth_headers_for(user)
        )
        assert MARKED not in response.json()
        assert ITS_REQUIREMENT in response.json()

    async def test_the_signed_out_default_list_leaves_it_out(
        self, production, real_async_client, real_async_db_session
    ):
        org = Organization(name=f'No Opinion {uuid.uuid4().hex[:8]}')
        real_async_db_session.add(org)
        await real_async_db_session.flush()
        user = User(
            email=f'noop_{uuid.uuid4().hex[:8]}@example.com',
            hashed_password='x',
            full_name='Admin',
            organization_id=None,
            role='admin',
            is_active=True,
        )
        real_async_db_session.add(user)
        await real_async_db_session.commit()

        response = await real_async_client.get(
            '/api/v1/modules/my', headers=auth_headers_for(user)
        )

        assert MARKED not in response.json()

    async def test_an_organization_that_had_it_enabled_finds_it_off_and_hidden(
        self, production, real_async_client, real_async_db_session
    ):
        org, user = await _admin_of(
            real_async_db_session, ['core', ITS_REQUIREMENT, MARKED]
        )

        mine = await real_async_client.get(
            '/api/v1/modules/my', headers=auth_headers_for(user)
        )
        route = await real_async_client.get(ITS_ROUTE, headers=auth_headers_for(user))

        assert MARKED not in mine.json()
        assert ITS_REQUIREMENT in mine.json()
        # Its routes answer as for a module that is off.
        assert route.status_code == status.HTTP_403_FORBIDDEN, route.text
        assert route.json()['detail']['code'] == 'MODULES_NOT_ENABLED'
        # Nothing the organization stored is removed.
        stored = await real_async_db_session.scalar(
            select(Organization.enabled_modules).where(Organization.id == org.id)
        )
        assert MARKED in stored


@pytest.mark.integration
@pytest.mark.asyncio
class TestAModuleThatRequiresIt:
    """Order link cannot run without Sales, so it is kept off with it."""

    @pytest.fixture(autouse=True)
    def _sales_is_not_released(self, monkeypatch: pytest.MonkeyPatch) -> None:
        monkeypatch.setattr(settings, 'ALLOW_UNRELEASED_MODULES', False)
        sales = module_registry.get('sales')
        assert sales is not None
        monkeypatch.setattr(sales.metadata, 'not_released', True)

    async def test_the_module_list_leaves_both_out(
        self, real_async_client, real_async_db_session
    ):
        _, user = await _admin_of(real_async_db_session, ['core'])

        response = await real_async_client.get(
            '/api/v1/modules/available', headers=auth_headers_for(user)
        )

        assert response.status_code == status.HTTP_200_OK, response.text
        names = {m['name'] for m in response.json()['items']}
        assert not {'sales', 'order_link'} & names
        assert 'warehouse' in names

    async def test_onboarding_refuses_a_ticked_one(
        self, real_async_db_session, async_test_user, async_test_household
    ):
        async_test_household.onboarding_completed = False
        await real_async_db_session.flush()

        with pytest.raises(ServiceRejectionError):
            await apply_onboarding_profile_async(
                real_async_db_session,
                async_test_household,
                'equipment_wms',
                modules=['order_link'],
                user=async_test_user,
            )

    async def test_a_profile_switch_leaves_both_out(
        self, real_async_db_session, async_test_user, async_test_household
    ):
        async_test_household.enabled_modules = ['core']
        async_test_household.active_profile_id = 'clean_core'
        await real_async_db_session.flush()

        plan = await apply_profile_switch(
            db=real_async_db_session,
            organization=async_test_household,
            profile=_profile('warehouse', 'partners', 'order_link'),
            modules=list(module_registry.get_all()),
            user=async_test_user,
        )

        assert not {'sales', 'order_link'} & set(plan.final_enabled_modules)
        assert 'warehouse' in plan.final_enabled_modules


def test_modules_that_require_each_other_are_not_withheld(monkeypatch):
    monkeypatch.setattr(settings, 'ALLOW_UNRELEASED_MODULES', False)
    sales = module_registry.get('sales')
    assert sales is not None
    monkeypatch.setattr(sales.metadata, 'requires', ['order_link'])
    assert module_safety.is_withheld('order_link') is False


@pytest.mark.integration
@pytest.mark.asyncio
class TestOnADevelopmentStack:
    async def test_the_module_is_listed_and_can_be_switched_on(
        self, development, real_async_client, real_async_db_session
    ):
        org, user = await _admin_of(real_async_db_session, ['core', ITS_REQUIREMENT])
        headers = auth_headers_for(user)

        listed = await real_async_client.get(
            '/api/v1/modules/available', headers=headers
        )
        toggled = await real_async_client.post(
            '/api/v1/modules/toggle',
            json={'module_name': MARKED, 'enabled': True},
            headers=headers,
        )

        assert MARKED in {m['name'] for m in listed.json()['items']}
        assert toggled.status_code == status.HTTP_200_OK, toggled.text
        route = await real_async_client.get(ITS_ROUTE, headers=headers)
        assert route.status_code == status.HTTP_200_OK, route.text

    async def test_onboarding_and_the_empty_set_keep_it(
        self, development, real_async_db_session, async_test_user, async_test_household
    ):
        async_test_household.onboarding_completed = False
        await real_async_db_session.flush()

        org = await apply_onboarding_profile_async(
            real_async_db_session,
            async_test_household,
            'clean_core',
            profile=_profile(ITS_REQUIREMENT, MARKED),
            user=async_test_user,
        )

        assert MARKED in org.enabled_modules
        assert Organization.is_module_enabled_value([], MARKED) is True


@pytest.mark.integration
@pytest.mark.asyncio
async def test_the_released_sales_module_is_offered_and_can_be_switched_on(
    monkeypatch, real_async_client, real_async_db_session
):
    """The released Sales manifest carries no mark, so a production stack
    offers it and lets it be switched on."""
    monkeypatch.setattr(settings, 'ALLOW_UNRELEASED_MODULES', False)
    org, user = await _admin_of(
        real_async_db_session,
        ['core', 'items', 'locations', 'warehouse', 'partners'],
    )
    headers = auth_headers_for(user)

    listed = await real_async_client.get('/api/v1/modules/available', headers=headers)
    toggled = await real_async_client.post(
        '/api/v1/modules/toggle',
        json={'module_name': 'sales', 'enabled': True},
        headers=headers,
    )

    assert 'sales' in {m['name'] for m in listed.json()['items']}
    assert toggled.status_code == status.HTTP_200_OK, toggled.text
    await real_async_db_session.refresh(org)
    assert 'sales' in org.enabled_modules
    route = await real_async_client.get('/api/v1/sales/orders', headers=headers)
    assert route.status_code == status.HTTP_200_OK, route.text


@pytest.mark.integration
@pytest.mark.asyncio
async def test_the_released_order_link_module_is_offered_and_can_be_switched_on(
    monkeypatch, real_async_client, real_async_db_session
):
    """The released Order link manifest carries no mark, so a production
    stack offers it and lets it be switched on."""
    monkeypatch.setattr(settings, 'ALLOW_UNRELEASED_MODULES', False)
    org, user = await _admin_of(
        real_async_db_session,
        ['core', 'items', 'locations', 'warehouse', 'partners', 'sales'],
    )
    headers = auth_headers_for(user)

    listed = await real_async_client.get('/api/v1/modules/available', headers=headers)
    toggled = await real_async_client.post(
        '/api/v1/modules/toggle',
        json={'module_name': 'order_link', 'enabled': True},
        headers=headers,
    )

    assert 'order_link' in {m['name'] for m in listed.json()['items']}
    assert toggled.status_code == status.HTTP_200_OK, toggled.text
    await real_async_db_session.refresh(org)
    assert 'order_link' in org.enabled_modules
    route = await real_async_client.get('/api/v1/order-link/links', headers=headers)
    assert route.status_code == status.HTTP_200_OK, route.text


def test_the_setting_is_off_unless_an_instance_turns_it_on():
    """The production behaviour is the default of the one setting."""
    from app.config import Settings

    assert Settings.model_fields['ALLOW_UNRELEASED_MODULES'].default is False


def test_a_module_that_is_not_registered_is_not_withheld():
    assert module_safety.is_withheld('no_such_module') is False


class _Unfinished(BaseModule):
    @property
    def metadata(self) -> ModuleMetadata:
        return ModuleMetadata(
            name='unfinished_probe',
            display_name='Unfinished',
            description='Not released yet.',
            icon='box',
            not_released=True,
        )

    def register_routes(self):
        raise NotImplementedError


def test_a_registered_module_marked_not_released_is_withheld_by_default(monkeypatch):
    module_registry.register(_Unfinished())
    try:
        monkeypatch.setattr(settings, 'ALLOW_UNRELEASED_MODULES', False)
        assert module_safety.is_withheld('unfinished_probe') is True
        monkeypatch.setattr(settings, 'ALLOW_UNRELEASED_MODULES', True)
        assert module_safety.is_withheld('unfinished_probe') is False
    finally:
        module_registry._modules.pop('unfinished_probe', None)
