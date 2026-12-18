"""The failed startup step is named only to the reader who can act on it.

The step belongs on the card for an administrator, who can read the server log
and fix it; an ordinary member gets the general sentence instead of a
technical name they cannot use.
"""

from __future__ import annotations

import pytest

from app.core.module_registry import module_registry
from app.core.testing import auth_headers_for


@pytest.mark.integration
@pytest.mark.asyncio
class TestTheStoreNamesTheFailedPartOnlyToAdmins:
    async def test_an_admin_reads_the_step_and_a_member_does_not(
        self,
        real_async_client,
        real_async_db_session,
        async_test_user,
        async_test_user2,
    ):
        # The client signs in through its own session, so the rows the
        # fixtures built have to be committed before the request.
        await real_async_db_session.commit()
        target = next(
            m.metadata.name
            for m in module_registry.get_all()
            if not m.metadata.is_reference
        )
        was_degraded = module_registry.is_degraded(target)
        parts_before = set(module_registry.get_degraded_parts(target))
        module_registry.mark_degraded(target, 'startup')
        try:
            admin = await real_async_client.get(
                '/api/v1/modules/available',
                headers=auth_headers_for(async_test_user),
            )
            member = await real_async_client.get(
                '/api/v1/modules/available',
                headers=auth_headers_for(async_test_user2),
            )
        finally:
            if not was_degraded:
                module_registry._degraded_modules.discard(target)
            if parts_before:
                module_registry._degraded_parts[target] = parts_before
            else:
                module_registry._degraded_parts.pop(target, None)

        assert admin.status_code == 200
        assert member.status_code == 200
        admin_module = next(m for m in admin.json()['items'] if m['name'] == target)
        member_module = next(m for m in member.json()['items'] if m['name'] == target)
        assert admin_module['degraded'] is True
        assert admin_module['degraded_parts'] == ['startup']
        assert member_module['degraded'] is True
        assert member_module['degraded_parts'] == []
