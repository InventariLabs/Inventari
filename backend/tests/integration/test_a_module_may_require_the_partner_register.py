"""The partner register has no module package, and a module may still require it."""

import pytest
from fastapi import status

from app.cli._module_meta import _unmet_requirements
from app.core.module_registry import module_registry
from app.core.product_profiles import ProductProfile
from app.core.testing import auth_headers_for
from app.models.organization import Organization
from app.models.user import User
from app.services.auth_service import get_password_hash
from app.services.profile_switch_planner import build_profile_switch_plan


@pytest.mark.integration
def test_sales_loads_and_requires_the_partner_register():
    sales = module_registry.get('sales')

    assert sales is not None
    assert 'partners' in sales.metadata.requires


@pytest.mark.integration
async def test_sales_is_switched_on_after_the_partner_register(
    real_async_client, real_async_db_session
):
    org = Organization(name='Selling', enabled_modules=['warehouse'])
    real_async_db_session.add(org)
    await real_async_db_session.flush()
    admin = User(
        email='selling-admin@example.com',
        hashed_password=get_password_hash('pass'),
        full_name='Admin',
        organization_id=org.id,
        role='admin',
        is_active=True,
    )
    real_async_db_session.add(admin)
    await real_async_db_session.commit()
    headers = auth_headers_for(admin)

    async def switch(name: str, enabled: bool):
        return await real_async_client.post(
            '/api/v1/modules/toggle',
            json={'module_name': name, 'enabled': enabled},
            headers=headers,
        )

    refused = await switch('sales', True)
    assert refused.status_code == status.HTTP_403_FORBIDDEN
    assert 'Partners' in refused.text

    assert (await switch('partners', True)).status_code == status.HTTP_200_OK
    assert (await switch('sales', True)).status_code == status.HTTP_200_OK

    # The register cannot be taken from under the module that needs it.
    held = await switch('partners', False)
    assert held.status_code == status.HTTP_403_FORBIDDEN
    assert 'Partners' in held.text


@pytest.mark.integration
def test_a_profile_naming_sales_brings_the_partner_register():
    plan = build_profile_switch_plan(
        current_modules=['core'],
        profile=ProductProfile(
            id='selling',
            name='Selling',
            description='Sells.',
            default_modules=['core', 'sales'],
            seed_profile='clean_core',
        ),
        modules=module_registry.get_all(),
        always_on=['core', 'items', 'locations', 'categories'],
    )

    assert 'partners' in plan.enable
    assert plan.enable.index('partners') < plan.enable.index('sales')


@pytest.mark.integration
def test_installing_a_package_that_requires_it_finds_nothing_missing(tmp_path):
    assert _unmet_requirements(['partners', 'ghost'], {}, tmp_path) == ['ghost']
