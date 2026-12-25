"""Assistant accounts: an AI agent or an automation under its own name.

An assistant is added by an administrator, is reached only by its keys, and has
a ceiling every door keeps: no administration, no approving, nothing that is not
on the list of what an assistant may hold. These tests try the doors.
"""

from typing import Any
from uuid import UUID, uuid4

import pytest
from fastapi import status
from httpx import AsyncClient, Response
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.contracts import AuditAction
from app.core.public_api import core_api
from app.core.testing import auth_headers_for
from app.models.audit_log import AuditLog
from app.models.organization import Organization, OrganizationInvitation
from app.models.role import Role, UserRole
from app.models.user import User
from app.services.gdpr_service import anonymize_user_async
from app.services.token_service import (
    create_password_reset_token,
    create_refresh_token,
    get_password_hash,
)

pytestmark = pytest.mark.usefixtures('frozen_clock')

ASSISTANTS = '/api/v1/api-keys/assistants'
KEYS = '/api/v1/api-keys'
ME = '/api/v1/auth/me'
ROLES = '/api/v1/roles'
MEMBERS = '/api/v1/organizations/my/members'

#: Approving, administration, and a permission nobody has judged.
FORBIDDEN = [
    'approvals:approve',
    'approvals:configure',
    'admin:access',
    'system:config:write',
    'org:members:write',
    'org:settings:write',
    'stock_takes:approve',
    'newmodule:write',
]


@pytest.fixture
async def org(real_async_db_session: AsyncSession) -> Organization:
    row = Organization(name='Assistants Org', enabled_modules=['api_keys', 'approvals'])
    real_async_db_session.add(row)
    await real_async_db_session.commit()
    await real_async_db_session.refresh(row)
    return row


async def _member(
    db: AsyncSession, org: Organization, email: str, role: str, name: str
) -> User:
    user = User(
        email=email,
        hashed_password=get_password_hash('a-long-password'),
        full_name=name,
        organization_id=org.id,
        role=role,
        is_active=True,
    )
    db.add(user)
    await db.commit()
    await db.refresh(user)
    return user


@pytest.fixture
async def admin(real_async_db_session: AsyncSession, org: Organization) -> User:
    return await _member(
        real_async_db_session, org, 'boss@example.com', 'admin', 'Boss'
    )


@pytest.fixture
async def person(real_async_db_session: AsyncSession, org: Organization) -> User:
    return await _member(
        real_async_db_session, org, 'clerk@example.com', 'user', 'Clerk'
    )


@pytest.fixture
def boss(admin: User) -> dict[str, str]:
    return auth_headers_for(admin)


async def _role(db: AsyncSession, org: Organization, *permissions: str) -> Role:
    role = Role(
        organization_id=org.id,
        name=f'role-{uuid4().hex[:8]}',
        permissions=list(permissions),
    )
    db.add(role)
    await db.commit()
    await db.refresh(role)
    return role


async def _add(
    client: AsyncClient, headers: dict[str, str], **body: Any
) -> dict[str, Any]:
    payload = {'name': 'n8n', **body}
    if 'role_id' not in body:
        payload.setdefault('role', 'user')
    response = await client.post(ASSISTANTS, json=payload, headers=headers)
    assert response.status_code == status.HTTP_201_CREATED, response.text
    added: dict[str, Any] = response.json()
    return added


def _key(added: dict[str, Any]) -> dict[str, str]:
    return {'X-API-Key': added['key']['raw_key']}


async def _journal_names(db: AsyncSession, added: dict[str, Any]) -> list[str]:
    """The name each entry about this account was written under."""
    snapshots = await db.scalars(
        select(AuditLog.snapshot).where(
            AuditLog.target_id == UUID(added['assistant']['id'])
        )
    )
    return [snapshot['name'] for snapshot in snapshots if snapshot]


@pytest.mark.integration
@pytest.mark.asyncio
class TestAddingAnAssistant:
    async def test_it_works_under_its_own_marked_name(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        boss: dict[str, str],
        admin: User,
    ) -> None:
        added = await _add(real_async_client, boss)

        assert added['assistant']['display_name'] == 'n8n (assistant)'
        assert added['assistant']['name'] == 'n8n'
        assert 'email' not in added['assistant']
        assert added['key']['raw_key'].startswith('inv_live_')
        me = await real_async_client.get(ME, headers=_key(added))
        assert me.status_code == status.HTTP_200_OK, me.text
        assert me.json()['id'] == added['assistant']['id']
        assert me.json()['full_name'] == 'n8n (assistant)'
        assert me.json()['is_assistant'] is True
        assert 'items:write' in me.json()['permissions']

    async def test_the_journal_names_the_assistant_not_the_administrator(
        self, real_async_client: AsyncClient, boss: dict[str, str]
    ) -> None:
        added = await _add(real_async_client, boss)
        created = await real_async_client.post(
            '/api/v1/categories', json={'name': 'Bolts'}, headers=_key(added)
        )
        assert created.status_code == status.HTTP_201_CREATED, created.text

        journal = await real_async_client.get('/api/v1/audit-log', headers=boss)

        entry = next(
            e for e in journal.json()['items'] if e['target_type'] == 'category'
        )
        assert entry['user_id'] == added['assistant']['id']
        assert entry['user_email'] == 'n8n (assistant)'
        named = await real_async_client.get('/api/v1/audit-log/members', headers=boss)
        row = next(m for m in named.json() if m['id'] == added['assistant']['id'])
        assert row == {
            'id': added['assistant']['id'],
            'name': 'n8n (assistant)',
            'email': None,
        }

    @pytest.mark.parametrize('level', ['admin', 'manager', 'owner'])
    async def test_a_level_above_the_ceiling_is_refused(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        boss: dict[str, str],
        level: str,
    ) -> None:
        response = await real_async_client.post(
            ASSISTANTS, json={'name': 'n8n', 'role': level}, headers=boss
        )

        assert response.status_code == status.HTTP_400_BAD_REQUEST, response.text
        assert response.json()['detail']['code'] == 'ASSISTANT_LEVEL_REFUSED'
        assistants = await real_async_db_session.scalars(
            select(User.id).where(User.is_assistant.is_(True))
        )
        assert assistants.all() == []

    @pytest.mark.parametrize('permission', FORBIDDEN)
    async def test_a_custom_role_beyond_the_ceiling_is_refused(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        org: Organization,
        boss: dict[str, str],
        permission: str,
    ) -> None:
        role = await _role(real_async_db_session, org, 'items:read', permission)

        response = await real_async_client.post(
            ASSISTANTS, json={'name': 'n8n', 'role_id': str(role.id)}, headers=boss
        )

        assert response.status_code == status.HTTP_400_BAD_REQUEST, response.text
        assert response.json()['detail']['code'] == 'ASSISTANT_PERMISSIONS_REFUSED'
        assert permission in response.json()['detail']['message']

    async def test_only_what_it_may_hold_is_offered(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        org: Organization,
        boss: dict[str, str],
    ) -> None:
        within = await _role(real_async_db_session, org, 'items:read')
        await _role(real_async_db_session, org, 'items:read', 'approvals:approve')

        offered = await real_async_client.get(f'{ASSISTANTS}/choices', headers=boss)

        assert offered.status_code == status.HTTP_200_OK, offered.text
        assert offered.json()['levels'] == ['viewer', 'user']
        assert [role['id'] for role in offered.json()['roles']] == [str(within.id)]

    async def test_only_an_administrator_adds_one(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        org: Organization,
        person: User,
    ) -> None:
        # Opens the API key register, and is still no administrator.
        role = await _role(real_async_db_session, org, 'org:settings:write')
        real_async_db_session.add(UserRole(user_id=person.id, role_id=role.id))
        await real_async_db_session.commit()

        response = await real_async_client.post(
            ASSISTANTS,
            json={'name': 'n8n', 'role': 'user'},
            headers=auth_headers_for(person),
        )

        assert response.status_code == status.HTTP_403_FORBIDDEN, response.text


@pytest.mark.integration
@pytest.mark.asyncio
class TestTheCeilingHoldsAfterwards:
    async def test_a_role_change_is_held_to_the_same_ceiling(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        org: Organization,
        boss: dict[str, str],
    ) -> None:
        added = await _add(real_async_client, boss)
        url = f'{MEMBERS}/{added["assistant"]["id"]}/role'
        approver = await _role(real_async_db_session, org, 'approvals:approve')

        for body in ({'role': 'admin'}, {'role': 'manager'}):
            refused = await real_async_client.patch(url, json=body, headers=boss)
            assert refused.json()['detail']['code'] == 'ASSISTANT_LEVEL_REFUSED', (
                refused.text
            )
        refused = await real_async_client.patch(
            url, json={'role_id': str(approver.id)}, headers=boss
        )
        assert refused.json()['detail']['code'] == 'ASSISTANT_PERMISSIONS_REFUSED', (
            refused.text
        )

        allowed = await real_async_client.patch(
            url, json={'role': 'viewer'}, headers=boss
        )
        assert allowed.status_code == status.HTTP_200_OK, allowed.text

    async def test_the_journal_names_it_when_its_level_or_role_changes(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        org: Organization,
        boss: dict[str, str],
    ) -> None:
        added = await _add(real_async_client, boss)
        url = f'{MEMBERS}/{added["assistant"]["id"]}/role'
        role = await _role(real_async_db_session, org, 'items:read')

        for body in ({'role': 'viewer'}, {'role_id': str(role.id)}):
            changed = await real_async_client.patch(url, json=body, headers=boss)
            assert changed.status_code == status.HTTP_200_OK, changed.text

        names = await _journal_names(real_async_db_session, added)
        assert names == ['n8n (assistant)'] * 3

    async def test_the_journal_names_it_when_it_is_blocked_or_deactivated(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        boss: dict[str, str],
        admin: User,
    ) -> None:
        added = await _add(real_async_client, boss)
        admin.is_superuser = True
        await real_async_db_session.commit()
        url = f'/api/v1/users/{added["assistant"]["id"]}'

        for action in ('block', 'unblock', 'activate'):
            done = await real_async_client.post(f'{url}/{action}', headers=boss)
            assert done.status_code == status.HTTP_200_OK, done.text

        names = await _journal_names(real_async_db_session, added)
        assert names == ['n8n (assistant)'] * 4

    async def test_a_key_may_do_what_the_assistant_may_do_now(
        self, real_async_client: AsyncClient, boss: dict[str, str]
    ) -> None:
        added = await _add(real_async_client, boss)
        await real_async_client.patch(
            f'{MEMBERS}/{added["assistant"]["id"]}/role',
            json={'role': 'viewer'},
            headers=boss,
        )

        refused = await real_async_client.post(
            '/api/v1/categories', json={'name': 'Nuts'}, headers=_key(added)
        )

        assert refused.status_code == status.HTTP_403_FORBIDDEN, refused.text
        listed = await real_async_client.get(KEYS, headers=boss)
        row = listed.json()['items'][0]
        assert row['assistant_name'] == 'n8n (assistant)'
        assert row['created_by_email'] is None
        assert 'items:read' in row['permissions']
        assert 'categories:write' not in row['permissions']

    async def test_a_role_it_holds_cannot_be_widened_past_the_ceiling(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        org: Organization,
        boss: dict[str, str],
    ) -> None:
        role = await _role(real_async_db_session, org, 'items:read')
        added = await _add(real_async_client, boss, role_id=str(role.id))
        url = f'{ROLES}/{role.id}/permissions'

        refused = await real_async_client.put(
            url,
            json={'permissions': ['items:read', 'approvals:approve']},
            headers=boss,
        )

        assert refused.status_code == status.HTTP_409_CONFLICT, refused.text
        assert refused.json()['detail']['code'] == 'ASSISTANT_HOLDS_ROLE'
        assert 'n8n (assistant)' in refused.json()['detail']['message']
        await real_async_db_session.refresh(role)
        assert role.permissions == ['items:read']
        widened = await real_async_client.put(
            url,
            json={'permissions': ['items:read', 'items:write']},
            headers=boss,
        )
        assert widened.status_code == status.HTTP_200_OK, widened.text
        me = await real_async_client.get(ME, headers=_key(added))
        assert 'items:write' in me.json()['permissions']

    async def test_an_excess_that_arrived_another_way_has_no_effect(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        org: Organization,
        boss: dict[str, str],
    ) -> None:
        role = await _role(real_async_db_session, org, 'items:read')
        added = await _add(real_async_client, boss, role_id=str(role.id))
        role.permissions = ['items:read', 'admin:access', 'newmodule:write']
        await real_async_db_session.commit()

        me = await real_async_client.get(ME, headers=_key(added))
        journal = await real_async_client.get('/api/v1/audit-log', headers=_key(added))
        listed = await real_async_client.get(ASSISTANTS, headers=boss)

        assert me.json()['permissions'] == ['items:read']
        assert journal.status_code == status.HTTP_403_FORBIDDEN, journal.text
        [assistant] = listed.json()['items']
        assert assistant['ignored_permissions'] == ['admin:access', 'newmodule:write']
        assert assistant['keys'][0]['permissions'] == ['items:read']

    async def test_the_database_refuses_an_administrator_assistant(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        boss: dict[str, str],
    ) -> None:
        added = await _add(real_async_client, boss)

        with pytest.raises(IntegrityError):
            await real_async_db_session.execute(
                update(User)
                .where(User.id == UUID(added['assistant']['id']))
                .values(role='admin')
            )
        await real_async_db_session.rollback()


@pytest.mark.integration
@pytest.mark.asyncio
class TestWhatItsKeyCannotDo:
    @pytest.mark.parametrize(
        ('method', 'url', 'body'),
        [
            ('get', KEYS, None),
            ('post', KEYS, {'name': 'another'}),
            ('post', ASSISTANTS, {'name': 'second', 'role': 'user'}),
            ('get', ROLES, None),
            ('post', ROLES, {'name': 'mine', 'permissions': ['items:read']}),
            ('post', '/api/v1/organizations/my/invitation-code', {'role': 'admin'}),
            ('post', '/api/v1/organizations', {'name': 'Mine'}),
            ('post', '/api/v1/organizations/my/leave', None),
            ('patch', ME, {'full_name': 'Boss'}),
            ('post', f'{ME}/language', {'language': 'pl'}),
        ],
    )
    async def test_the_door_is_closed(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        boss: dict[str, str],
        method: str,
        url: str,
        body: dict[str, Any] | None,
    ) -> None:
        added = await _add(real_async_client, boss)

        response = await real_async_client.request(
            method, url, json=body, headers=_key(added)
        )

        assert response.status_code in (
            status.HTTP_403_FORBIDDEN,
            status.HTTP_409_CONFLICT,
        ), response.text
        account = await real_async_db_session.scalar(
            select(User).where(User.id == UUID(added['assistant']['id']))
        )
        assert account is not None
        assert account.full_name == 'n8n (assistant)'
        assert account.organization_id is not None
        assert account.role == 'user'

    async def test_there_is_no_way_to_sign_in_as_it(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        boss: dict[str, str],
    ) -> None:
        added = await _add(real_async_client, boss)
        assistant_id = UUID(added['assistant']['id'])
        email = await real_async_db_session.scalar(
            select(User.email).where(User.id == assistant_id)
        )

        login = await real_async_client.post(
            '/api/v1/auth/login', data={'username': email, 'password': '!'}
        )
        token = await real_async_client.get(ME, headers=auth_headers_for(assistant_id))
        # A session nobody could have been given, as if one had been.
        real_async_client.cookies.set(
            'refresh_token', create_refresh_token({'sub': str(assistant_id)})
        )
        refreshed = await real_async_client.post('/api/v1/auth/refresh')
        picture = await real_async_client.get('/uploads/any.png')
        reset = await real_async_client.post(
            '/api/v1/auth/password-reset/confirm',
            json={
                'token': create_password_reset_token(assistant_id),
                'new_password': 'Chosen-Passw0rd!',
            },
        )

        for refused in (login, token, refreshed, picture):
            assert refused.status_code == status.HTTP_401_UNAUTHORIZED, refused.text
        assert reset.status_code == status.HTTP_400_BAD_REQUEST, reset.text

    async def test_an_invitation_does_not_move_it_elsewhere(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        boss: dict[str, str],
    ) -> None:
        other = Organization(name='Elsewhere', enabled_modules=['api_keys'])
        real_async_db_session.add(other)
        await real_async_db_session.commit()
        their_admin = await _member(
            real_async_db_session, other, 'other@example.com', 'admin', 'Other'
        )
        invited = await real_async_client.post(
            '/api/v1/organizations/my/invitation-code',
            json={'role': 'admin', 'email': 'somebody@example.com'},
            headers=auth_headers_for(their_admin),
        )
        assert invited.status_code == status.HTTP_200_OK, invited.text
        added = await _add(real_async_client, boss)
        # A code with no address on it admits whoever presents it.
        await real_async_db_session.execute(
            update(OrganizationInvitation)
            .where(OrganizationInvitation.organization_id == other.id)
            .values(invited_email=None)
        )
        await real_async_db_session.commit()

        joined = await real_async_client.post(
            '/api/v1/organizations/join',
            json={'code': invited.json()['code']},
            headers=_key(added),
        )

        assert joined.status_code == status.HTTP_403_FORBIDDEN, joined.text
        assert joined.json()['detail']['code'] == 'ASSISTANT_NOT_A_PERSON'

    async def test_it_is_not_removed_and_a_person_is_not_issued_a_key(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        boss: dict[str, str],
        person: User,
    ) -> None:
        added = await _add(real_async_client, boss)

        removed = await real_async_client.post(
            f'/api/v1/organizations/my/remove-member/{added["assistant"]["id"]}',
            headers=boss,
        )
        issued = await real_async_client.post(
            f'{ASSISTANTS}/{person.id}/keys', json={}, headers=boss
        )
        renamed = await real_async_client.patch(
            f'{ASSISTANTS}/{person.id}', json={'is_active': False}, headers=boss
        )

        assert removed.status_code == status.HTTP_409_CONFLICT, removed.text
        assert removed.json()['detail']['code'] == 'ASSISTANT_CANNOT_BE_REMOVED'
        assert issued.status_code == status.HTTP_404_NOT_FOUND, issued.text
        assert renamed.status_code == status.HTTP_404_NOT_FOUND, renamed.text
        await real_async_db_session.refresh(person)
        assert person.is_active is True

    async def test_another_organization_cannot_reach_it(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        boss: dict[str, str],
    ) -> None:
        added = await _add(real_async_client, boss)
        elsewhere = Organization(name='Elsewhere', enabled_modules=['api_keys'])
        real_async_db_session.add(elsewhere)
        await real_async_db_session.commit()
        stranger = await _member(
            real_async_db_session, elsewhere, 'other@example.com', 'admin', 'Other'
        )
        theirs = auth_headers_for(stranger)
        url = f'{ASSISTANTS}/{added["assistant"]["id"]}'

        listed = await real_async_client.get(ASSISTANTS, headers=theirs)
        changed = await real_async_client.patch(
            url, json={'is_active': False}, headers=theirs
        )
        issued = await real_async_client.post(f'{url}/keys', json={}, headers=theirs)

        assert listed.json()['items'] == []
        assert changed.status_code == status.HTTP_404_NOT_FOUND
        assert issued.status_code == status.HTTP_404_NOT_FOUND


@pytest.mark.integration
@pytest.mark.asyncio
class TestKeysAndSwitchingOff:
    async def test_a_key_is_replaced_and_revoked(
        self, real_async_client: AsyncClient, boss: dict[str, str]
    ) -> None:
        added = await _add(real_async_client, boss)
        url = f'{ASSISTANTS}/{added["assistant"]["id"]}/keys'

        replaced = await real_async_client.post(
            url, json={'replaces': added['key']['id']}, headers=boss
        )
        assert replaced.status_code == status.HTTP_201_CREATED, replaced.text
        old = await real_async_client.get(ME, headers=_key(added))
        new = {'X-API-Key': replaced.json()['raw_key']}
        assert old.status_code == status.HTTP_401_UNAUTHORIZED, old.text
        assert (await real_async_client.get(ME, headers=new)).status_code == 200

        revoked = await real_async_client.delete(
            f'{KEYS}/{replaced.json()["id"]}', headers=boss
        )
        assert revoked.status_code == status.HTTP_204_NO_CONTENT, revoked.text
        assert (await real_async_client.get(ME, headers=new)).status_code == 401
        listed = await real_async_client.get(ASSISTANTS, headers=boss)
        assert listed.json()['items'][0]['keys'] == []

    async def test_a_key_that_is_not_its_own_cannot_be_replaced(
        self, real_async_client: AsyncClient, boss: dict[str, str]
    ) -> None:
        first = await _add(real_async_client, boss)
        second = await _add(real_async_client, boss, name='Home Assistant')

        response = await real_async_client.post(
            f'{ASSISTANTS}/{first["assistant"]["id"]}/keys',
            json={'replaces': second['key']['id']},
            headers=boss,
        )

        assert response.status_code == status.HTTP_404_NOT_FOUND, response.text
        assert (
            await real_async_client.get(ME, headers=_key(second))
        ).status_code == 200

    async def test_switched_off_it_stops_at_once_and_keeps_its_history(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        boss: dict[str, str],
    ) -> None:
        added = await _add(real_async_client, boss)
        own = await real_async_client.post(KEYS, json={'name': 'mine'}, headers=boss)
        url = f'{ASSISTANTS}/{added["assistant"]["id"]}'

        off = await real_async_client.patch(
            url, json={'is_active': False}, headers=boss
        )

        assert off.json()['is_active'] is False, off.text
        refused = await real_async_client.get(ME, headers=_key(added))
        assert refused.status_code == status.HTTP_401_UNAUTHORIZED, refused.text
        mine = {'X-API-Key': own.json()['raw_key']}
        assert (await real_async_client.get(ME, headers=mine)).status_code == 200
        assert (await real_async_client.get(ME, headers=boss)).status_code == 200
        names = await real_async_db_session.scalars(
            select(AuditLog.user_id).where(
                AuditLog.target_id == UUID(added['assistant']['id'])
            )
        )
        assert names.all()

        await real_async_client.patch(url, json={'is_active': True}, headers=boss)
        assert (await real_async_client.get(ME, headers=_key(added))).status_code == 200


@pytest.mark.integration
@pytest.mark.asyncio
class TestItIsNotOneOfThePeople:
    async def test_the_lists_of_people_leave_it_out(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        org: Organization,
        boss: dict[str, str],
        admin: User,
        person: User,
    ) -> None:
        added = await _add(real_async_client, boss)
        assistant_id = added['assistant']['id']
        people = {str(admin.id), str(person.id)}

        for url in ('/api/v1/users/org-members', MEMBERS):
            listed = await real_async_client.get(url, headers=boss)
            assert listed.status_code == status.HTTP_200_OK, listed.text
            assert {m['id'] for m in listed.json()['items']} == people, url
            assert listed.json()['total'] == len(people), url
        both = await real_async_client.get(
            '/api/v1/users/org-members?include_assistants=true', headers=boss
        )
        assert {m['id'] for m in both.json()['items']} == people | {assistant_id}
        assert await core_api.users.count_async(real_async_db_session, org.id) == 2

        holders = await core_api.roles.holders_of_permission_async(
            real_async_db_session, organization_id=org.id, permission='items:write'
        )
        assert holders == {admin.id, person.id}

    async def test_nobody_is_counted_as_holding_what_only_it_holds(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        org: Organization,
        boss: dict[str, str],
    ) -> None:
        role = await _role(real_async_db_session, org, 'sales:invoicing')
        await _add(real_async_client, boss, role_id=str(role.id))
        # The administrator holds everything, so take them out of the question.
        await real_async_db_session.execute(
            update(User).where(User.role == 'admin').values(is_active=False)
        )
        await real_async_db_session.commit()

        assert not await core_api.roles.has_holder_async(
            real_async_db_session,
            organization_id=org.id,
            permission='sales:invoicing',
        )


async def _move_elsewhere(
    client: AsyncClient, db: AsyncSession, mover: User
) -> Response:
    """*mover* follows an invitation into an organization of somebody else."""
    other = Organization(name='Elsewhere', enabled_modules=['api_keys'])
    db.add(other)
    await db.commit()
    their_admin = await _member(db, other, 'other@example.com', 'admin', 'Other')
    invited = await client.post(
        '/api/v1/organizations/my/invitation-code',
        json={'role': 'user', 'email': mover.email},
        headers=auth_headers_for(their_admin),
    )
    assert invited.status_code == status.HTTP_200_OK, invited.text
    return await client.post(
        '/api/v1/organizations/join',
        json={'code': invited.json()['code']},
        headers=auth_headers_for(mover),
    )


async def _switch_offs(db: AsyncSession, added: dict[str, Any]) -> list[AuditLog]:
    entries = await db.scalars(
        select(AuditLog).where(
            AuditLog.target_id == UUID(added['assistant']['id']),
            AuditLog.action == AuditAction.UPDATE,
        )
    )
    return list(entries.all())


async def _is_on(db: AsyncSession, added: dict[str, Any]) -> bool:
    return bool(
        await db.scalar(
            select(User.is_active).where(User.id == UUID(added['assistant']['id']))
        )
    )


@pytest.mark.integration
@pytest.mark.asyncio
class TestTheLastPersonGoes:
    """No organization keeps a working assistant and nobody who can reach it."""

    async def test_moving_away_switches_the_assistant_off(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        boss: dict[str, str],
        admin: User,
    ) -> None:
        added = await _add(real_async_client, boss)

        moved = await _move_elsewhere(real_async_client, real_async_db_session, admin)

        assert moved.status_code == status.HTTP_200_OK, moved.text
        assert await _is_on(real_async_db_session, added) is False
        refused = await real_async_client.get(ME, headers=_key(added))
        assert refused.status_code == status.HTTP_401_UNAUTHORIZED, refused.text
        entry = (await _switch_offs(real_async_db_session, added))[0]
        assert entry.user_id == admin.id
        assert entry.snapshot == {
            'name': 'n8n (assistant)',
            'before': {'is_active': True},
            'after': {'is_active': False},
        }

    async def test_one_already_off_is_not_journalled_again(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        boss: dict[str, str],
        admin: User,
    ) -> None:
        added = await _add(real_async_client, boss)
        off = await real_async_client.patch(
            f'{ASSISTANTS}/{added["assistant"]["id"]}',
            json={'is_active': False},
            headers=boss,
        )
        assert off.status_code == status.HTTP_200_OK, off.text

        moved = await _move_elsewhere(real_async_client, real_async_db_session, admin)

        assert moved.status_code == status.HTTP_200_OK, moved.text
        assert len(await _switch_offs(real_async_db_session, added)) == 1

    async def test_a_move_refused_for_the_people_left_changes_nothing(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        boss: dict[str, str],
        admin: User,
        person: User,
    ) -> None:
        added = await _add(real_async_client, boss)

        moved = await _move_elsewhere(real_async_client, real_async_db_session, admin)

        assert moved.status_code == status.HTTP_409_CONFLICT, moved.text
        assert moved.json()['detail']['code'] == 'SOLE_ADMINISTRATOR'
        assert await _is_on(real_async_db_session, added) is True

    async def test_a_second_administrator_keeps_the_assistant(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        org: Organization,
        boss: dict[str, str],
        admin: User,
    ) -> None:
        await _member(
            real_async_db_session, org, 'second@example.com', 'admin', 'Second'
        )
        added = await _add(real_async_client, boss)

        moved = await _move_elsewhere(real_async_client, real_async_db_session, admin)

        assert moved.status_code == status.HTTP_200_OK, moved.text
        assert await _is_on(real_async_db_session, added) is True

    async def test_erasing_the_only_person_switches_the_assistant_off(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        boss: dict[str, str],
        admin: User,
    ) -> None:
        added = await _add(real_async_client, boss)

        await anonymize_user_async(real_async_db_session, admin.id)
        await real_async_db_session.commit()

        refused = await real_async_client.get(ME, headers=_key(added))
        assert refused.status_code == status.HTTP_401_UNAUTHORIZED, refused.text
        entry = (await _switch_offs(real_async_db_session, added))[0]
        assert entry.user_id is None

    async def test_the_last_member_leaving_switches_the_assistant_off(
        self,
        real_async_client: AsyncClient,
        real_async_db_session: AsyncSession,
        boss: dict[str, str],
        admin: User,
        person: User,
    ) -> None:
        """An organization without an administrator still has a last person."""
        added = await _add(real_async_client, boss)
        await anonymize_user_async(real_async_db_session, admin.id)
        await real_async_db_session.commit()
        assert await _is_on(real_async_db_session, added) is True

        left = await real_async_client.post(
            '/api/v1/organizations/my/leave', headers=auth_headers_for(person)
        )

        assert left.status_code == status.HTTP_200_OK, left.text
        assert await _is_on(real_async_db_session, added) is False
