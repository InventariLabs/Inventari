"""The reference module's link to one widget, opened without an account."""

from __future__ import annotations

import base64

import pytest
from fastapi import status
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncEngine
from sqlalchemy.orm import Session

from app.core.product_profiles import get_profile
from app.core.public_links import PublicLinks
from app.core.testing import ModuleTestHelper
from app.models.audit_log import AuditLog
from app.models.organization import Organization

BASE = '/api/v1/example-widgets'
PAGE = '/public/example-widgets/widget'


def _widget(client: TestClient, headers: dict[str, str], name: str) -> str:
    created = client.post(
        BASE, headers=headers, json={'name': name, 'color': 'green', 'quantity': 4}
    )
    assert created.status_code == status.HTTP_201_CREATED, created.text
    return str(created.json()['id'])


def _link(client: TestClient, headers: dict[str, str], widget_id: str) -> str:
    """The address of the widget's link."""
    made = client.post(f'{BASE}/{widget_id}/public-link', headers=headers)
    assert made.status_code == status.HTTP_200_OK, made.text
    return str(made.json()['url'])


def _token(url: str) -> str:
    return url.split('#')[1]


def _open(client: TestClient, token: str | None) -> tuple[int, object]:
    answer = client.get(PAGE, headers={} if token is None else {'X-Public-Link': token})
    return answer.status_code, answer.json()


@pytest.fixture
def widget_id(client: TestClient, widget_auth: dict[str, str]) -> str:
    return _widget(client, widget_auth, 'Sprocket')


@pytest.mark.integration
class TestWidgetPublicLink:
    def test_the_link_opens_without_an_account(
        self,
        client: TestClient,
        db_session: Session,
        widget_org: Organization,
        widget_auth: dict[str, str],
        widget_id: str,
    ) -> None:
        widget_org.active_profile_id = 'food_home'
        db_session.commit()
        profile = get_profile('food_home')
        assert profile is not None

        answer = _open(client, _token(_link(client, widget_auth, widget_id)))

        assert answer == (
            200,
            {
                'name': 'Sprocket',
                'quantity': 4,
                'owner': {'name': 'Widget Test Org', 'theme': profile.theme or None},
            },
        )

    def test_the_address_is_the_installations_with_the_token_after_the_hash(
        self,
        client: TestClient,
        widget_auth: dict[str, str],
        widget_id: str,
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        from app.config import settings

        path = f'{BASE}/{widget_id}/public-link'
        assert client.get(path, headers=widget_auth).json()['state'] == 'none'
        monkeypatch.setattr(settings, 'FRONTEND_URL', 'https://stock.example.org/')

        made = client.post(path, headers=widget_auth).json()

        assert made['url'].startswith(
            'https://stock.example.org/public/example-widgets#'
        )
        assert made['private_address'] is False
        assert base64.b64decode(made['qr'].split(',')[1]).startswith(b'\x89PNG')
        assert client.get(path, headers=widget_auth).json() == made
        monkeypatch.setattr(settings, 'FRONTEND_URL', 'http://192.168.1.20:8080')
        assert client.get(path, headers=widget_auth).json()['private_address'] is True

    def test_issuing_again_shows_the_same_address(
        self, client: TestClient, widget_auth: dict[str, str], widget_id: str
    ) -> None:
        first = _link(client, widget_auth, widget_id)

        assert _link(client, widget_auth, widget_id) == first

    def test_a_replaced_link_stops_and_the_new_one_opens(
        self, client: TestClient, widget_auth: dict[str, str], widget_id: str
    ) -> None:
        old = _token(_link(client, widget_auth, widget_id))

        made = client.post(
            f'{BASE}/{widget_id}/public-link/replace', headers=widget_auth
        )

        new = _token(made.json()['url'])
        assert new != old
        assert _open(client, old)[0] == status.HTTP_404_NOT_FOUND
        assert _open(client, new)[0] == status.HTTP_200_OK

    def test_every_link_that_opens_nothing_answers_alike(
        self,
        client: TestClient,
        db_session: Session,
        widget_org: Organization,
        widget_auth: dict[str, str],
        widget_id: str,
    ) -> None:
        replaced = _token(_link(client, widget_auth, widget_id))
        path = f'{BASE}/{widget_id}/public-link'
        off = _token(client.post(f'{path}/replace', headers=widget_auth).json()['url'])
        switched = client.delete(path, headers=widget_auth)
        assert switched.json() == {
            'state': 'off',
            'url': None,
            'qr': None,
            'private_address': False,
        }
        deleted_widget = _widget(client, widget_auth, 'Cog')
        deleted = _token(_link(client, widget_auth, deleted_widget))
        client.delete(f'{BASE}/{deleted_widget}', headers=widget_auth)
        module_off = _token(
            _link(client, widget_auth, _widget(client, widget_auth, 'Gear'))
        )
        answers = {
            'no token': _open(client, None),
            'empty': _open(client, ''),
            'unknown': _open(client, 'not-a-token'),
            'replaced': _open(client, replaced),
            'switched off': _open(client, off),
            'record gone': _open(client, deleted),
        }
        assert _open(client, module_off)[0] == status.HTTP_200_OK
        widget_org.enabled_modules = ['core', 'items', 'locations', 'categories']
        db_session.commit()
        answers['module off'] = _open(client, module_off)

        for why, answer in answers.items():
            assert answer == answers['unknown'], why
        assert answers['unknown'][0] == status.HTTP_404_NOT_FOUND
        assert 'PUBLIC_LINK_UNKNOWN' in str(answers['unknown'][1])

    def test_another_modules_link_does_not_open_a_widget(
        self,
        client: TestClient,
        widget_org: Organization,
        widget_id: str,
        widget_auth: dict[str, str],
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        """The token of a link that works, issued by a module that is on, for a
        record whose id is a widget's."""
        from app.modules.example_widgets import router_public

        monkeypatch.setattr(router_public.LINKS, 'module', 'items')
        foreign = _token(_link(client, widget_auth, widget_id))
        monkeypatch.undo()

        assert _open(client, foreign) == _open(client, 'not-a-token')

    def test_each_organizations_link_reads_its_own_widget_only(
        self,
        client: TestClient,
        db_session: Session,
        widget_auth: dict[str, str],
        widget_auth_b: dict[str, str],
        widget_org_b: Organization,
        widget_id: str,
    ) -> None:
        other_id = _widget(client, widget_auth_b, 'Their secret')
        own = _token(_link(client, widget_auth, widget_id))
        theirs = _token(_link(client, widget_auth_b, other_id))

        assert 'Their secret' not in str(_open(client, own))
        assert 'Sprocket' not in str(_open(client, theirs))
        path = f'{BASE}/{widget_id}/public-link'
        for method, address in (
            ('GET', path),
            ('POST', path),
            ('POST', f'{path}/replace'),
            ('DELETE', path),
        ):
            refused = client.request(method, address, headers=widget_auth_b)
            assert refused.status_code == status.HTTP_404_NOT_FOUND, method
        assert _open(client, own)[0] == status.HTTP_200_OK

    def test_a_link_naming_another_organizations_record_opens_nothing(
        self,
        client: TestClient,
        widget_id: str,
        widget_org_b: Organization,
        async_engine_fixture: AsyncEngine,
    ) -> None:
        """Core keeps any id it is given; the module reads by both ids."""
        from uuid import UUID

        from tests.integration._shelf import run_in_async_session

        links = PublicLinks('example_widgets', page='/public/example-widgets')
        organization_id = widget_org_b.id
        state = run_in_async_session(
            async_engine_fixture,
            lambda db: links.issue_async(
                db, organization_id, UUID(widget_id), user_id=None, name='x'
            ),
        )
        assert state.url is not None

        assert _open(client, _token(state.url)) == _open(client, 'not-a-token')

    def test_a_viewer_reads_the_address_and_changes_nothing(
        self,
        client: TestClient,
        db_session: Session,
        widget_org: Organization,
        widget_auth: dict[str, str],
        widget_id: str,
    ) -> None:
        url = _link(client, widget_auth, widget_id)
        helper = ModuleTestHelper(db_session)
        viewer = helper.get_auth_headers(
            helper.create_user(
                widget_org, email='link-viewer@example.com', role='viewer'
            )
        )
        path = f'{BASE}/{widget_id}/public-link'

        assert client.get(path, headers=viewer).json()['url'] == url
        for method, address in (
            ('POST', path),
            ('POST', f'{path}/replace'),
            ('DELETE', path),
        ):
            refused = client.request(method, address, headers=viewer)
            assert refused.status_code == status.HTTP_403_FORBIDDEN, method

    def test_the_journal_says_what_was_done_and_never_the_address(
        self,
        client: TestClient,
        db_session: Session,
        widget_org: Organization,
        widget_auth: dict[str, str],
        widget_id: str,
    ) -> None:
        path = f'{BASE}/{widget_id}/public-link'
        first = _token(_link(client, widget_auth, widget_id))
        _link(client, widget_auth, widget_id)
        replace = client.post(f'{path}/replace', headers=widget_auth)
        second = _token(replace.json()['url'])
        client.delete(path, headers=widget_auth)
        client.delete(path, headers=widget_auth)

        db_session.expire_all()
        entries = (
            db_session.query(AuditLog)
            .filter(
                AuditLog.organization_id == widget_org.id,
                AuditLog.target_type == 'example_widgets',
            )
            .order_by(AuditLog.created_at)
            .all()
        )
        snapshots = [entry.snapshot or {} for entry in entries]

        assert [s['act'] for s in snapshots if 'act' in s] == [
            'issued',
            'replaced',
            'switched_off',
        ]
        assert all(s['name'] == 'Sprocket' for s in snapshots)
        assert first not in str(snapshots)
        assert second not in str(snapshots)
