"""The reference module's link to one widget, opened without an account."""

from __future__ import annotations

import base64
import io
from datetime import timedelta
from urllib.parse import parse_qs, urlencode, urlsplit

import pytest
import time_machine
from fastapi import status
from fastapi.testclient import TestClient
from httpx2 import Response
from PIL import Image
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


def _photo(colour: str = 'red') -> bytes:
    """A picture as a phone takes it: turned by its tag, and naming the phone."""
    exif = Image.Exif()
    exif[0x010F] = 'PhoneMaker'
    exif[0x0112] = 6  # shown a quarter turn from how it is stored
    buffer = io.BytesIO()
    Image.new('RGB', (40, 20), colour).save(buffer, format='JPEG', exif=exif)
    return buffer.getvalue()


def _put_picture(
    client: TestClient, headers: dict[str, str], widget_id: str, content: bytes
) -> None:
    saved = client.put(
        f'{BASE}/{widget_id}/picture',
        headers=headers,
        files={'picture': ('photo.jpg', content, 'image/jpeg')},
    )
    assert saved.status_code == status.HTTP_204_NO_CONTENT, saved.text


def _picture_address(client: TestClient, token: str) -> str:
    answer = client.get(PAGE, headers={'X-Public-Link': token})
    assert answer.status_code == status.HTTP_200_OK, answer.text
    return str(answer.json()['picture_url'])


def _changed(address: str, **values: str) -> str:
    parts = urlsplit(address)
    query = {name: found[0] for name, found in parse_qs(parts.query).items()}
    return f'{parts.path}?{urlencode({**query, **values})}'


@pytest.fixture
def widget_id(client: TestClient, widget_auth: dict[str, str]) -> str:
    return _widget(client, widget_auth, 'Sprocket')


@pytest.fixture
def pictured(client: TestClient, widget_auth: dict[str, str], widget_id: str) -> str:
    """A widget with a picture."""
    _put_picture(client, widget_auth, widget_id, _photo())
    return widget_id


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
                'picture_url': None,
                'owner': {
                    'name': 'Widget Test Org',
                    'theme': profile.theme or None,
                    'logo_url': None,
                    'address': None,
                },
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


@pytest.mark.integration
class TestWidgetPublicPictures:
    def test_the_listed_picture_opens_without_an_account(
        self,
        client: TestClient,
        widget_auth: dict[str, str],
        pictured: str,
    ) -> None:
        address = _picture_address(client, _token(_link(client, widget_auth, pictured)))

        shown = client.get(address)

        assert shown.status_code == status.HTTP_200_OK, shown.text
        assert shown.headers['content-type'] == 'image/jpeg'
        with Image.open(io.BytesIO(shown.content)) as picture:
            assert picture.size == (20, 40)
        assert b'PhoneMaker' not in shown.content

    def test_the_stored_file_stays_closed_to_a_stranger(
        self, client: TestClient, widget_auth: dict[str, str], pictured: str
    ) -> None:
        address = _picture_address(client, _token(_link(client, widget_auth, pictured)))
        stored = parse_qs(urlsplit(address).query)['file'][0]

        refused = client.get(f'/uploads/{stored}')

        assert refused.status_code == status.HTTP_401_UNAUTHORIZED

    def test_an_address_that_was_touched_gets_nothing(
        self,
        client: TestClient,
        widget_auth: dict[str, str],
        widget_auth_b: dict[str, str],
        widget_id: str,
        pictured: str,
    ) -> None:
        address = _picture_address(client, _token(_link(client, widget_auth, pictured)))
        cog = _widget(client, widget_auth, 'Cog')
        theirs = _widget(client, widget_auth_b, 'Their widget')
        _put_picture(client, widget_auth, cog, _photo('blue'))
        _put_picture(client, widget_auth_b, theirs, _photo('green'))
        query = {
            name: found[0] for name, found in parse_qs(urlsplit(address).query).items()
        }
        another = parse_qs(
            urlsplit(
                _picture_address(client, _token(_link(client, widget_auth, cog)))
            ).query
        )
        foreign = parse_qs(
            urlsplit(
                _picture_address(client, _token(_link(client, widget_auth_b, theirs)))
            ).query
        )
        assert client.get(address).status_code == status.HTTP_200_OK
        attempts = {
            'another picture of ours': _changed(address, file=another['file'][0]),
            'another organization': _changed(address, file=foreign['file'][0]),
            'another link': _changed(address, link=foreign['link'][0]),
            'later expiry': _changed(address, expires=str(int(query['expires']) + 1)),
            'signature': _changed(address, signature='0' * 64),
            'not ascii': _changed(address, signature='ż'),
            'nothing at all': urlsplit(address).path,
        }

        for why, attempt in attempts.items():
            refused = client.get(attempt)
            assert refused.status_code == status.HTTP_404_NOT_FOUND, why
            assert refused.json()['detail']['code'] == 'PUBLIC_LINK_UNKNOWN', why

    def test_an_address_expires(
        self,
        client: TestClient,
        widget_auth: dict[str, str],
        pictured: str,
        frozen_clock: time_machine.Traveller,
    ) -> None:
        address = _picture_address(client, _token(_link(client, widget_auth, pictured)))

        frozen_clock.shift(timedelta(minutes=14))
        assert client.get(address).status_code == status.HTTP_200_OK
        frozen_clock.shift(timedelta(minutes=2))
        assert client.get(address).status_code == status.HTTP_404_NOT_FOUND

    @pytest.mark.parametrize('ending', ['replaced', 'switched off', 'module off'])
    def test_the_picture_stops_with_its_page(
        self,
        client: TestClient,
        db_session: Session,
        widget_org: Organization,
        widget_auth: dict[str, str],
        pictured: str,
        ending: str,
    ) -> None:
        address = _picture_address(client, _token(_link(client, widget_auth, pictured)))
        assert client.get(address).status_code == status.HTTP_200_OK
        path = f'{BASE}/{pictured}/public-link'

        if ending == 'replaced':
            client.post(f'{path}/replace', headers=widget_auth)
        elif ending == 'switched off':
            client.delete(path, headers=widget_auth)
        else:
            widget_org.enabled_modules = ['core', 'items', 'locations', 'categories']
            db_session.commit()

        assert client.get(address).status_code == status.HTTP_404_NOT_FOUND

    def test_the_frame_carries_the_logo_and_the_address(
        self,
        client: TestClient,
        db_session: Session,
        widget_org: Organization,
        widget_auth: dict[str, str],
        widget_id: str,
    ) -> None:
        saved = client.post(
            '/api/v1/organizations/logo',
            headers=widget_auth,
            files={'image': ('logo.jpg', _photo(), 'image/jpeg')},
        )
        assert saved.status_code == status.HTTP_200_OK, saved.text
        db_session.refresh(widget_org)
        widget_org.address = {
            'street': '12 Harbour Street',
            'city': 'Bristol',
            'postal_code': 'BS1 4QA',
        }
        db_session.commit()

        answer = client.get(
            PAGE,
            headers={
                'X-Public-Link': _token(_link(client, widget_auth, widget_id)),
                'Accept-Language': 'en',
            },
        ).json()

        assert answer['owner']['address'] == '12 Harbour Street, Bristol, BS1 4QA'
        logo = client.get(answer['owner']['logo_url'])
        assert logo.status_code == status.HTTP_200_OK
        assert logo.headers['content-type'] == 'image/jpeg'

    def test_only_who_may_change_a_widget_gives_it_a_picture(
        self,
        client: TestClient,
        db_session: Session,
        widget_org: Organization,
        widget_auth_b: dict[str, str],
        widget_id: str,
    ) -> None:
        helper = ModuleTestHelper(db_session)
        viewer = helper.get_auth_headers(
            helper.create_user(
                widget_org, email='picture-viewer@example.com', role='viewer'
            )
        )
        path = f'{BASE}/{widget_id}/picture'
        files = {'picture': ('photo.jpg', _photo(), 'image/jpeg')}

        assert client.put(path, headers=viewer, files=files).status_code == (
            status.HTTP_403_FORBIDDEN
        )
        assert client.put(path, headers=widget_auth_b, files=files).status_code == (
            status.HTTP_404_NOT_FOUND
        )

    def test_a_file_that_is_no_picture_is_not_kept(
        self, client: TestClient, widget_auth: dict[str, str], widget_id: str
    ) -> None:
        refused = client.put(
            f'{BASE}/{widget_id}/picture',
            headers=widget_auth,
            files={'picture': ('page.html', b'<script></script>', 'text/html')},
        )

        assert refused.status_code == status.HTTP_415_UNSUPPORTED_MEDIA_TYPE


def _send(client: TestClient, token: str, name: str, quantity: int) -> Response:
    return client.post(
        f'{PAGE}/requests',
        headers={'X-Public-Link': token},
        json={'name': name, 'quantity': quantity, 'secret': name.ljust(32, '-')},
    )


def _mine(client: TestClient, token: str, name: str) -> list[tuple[str, str]]:
    """What the browser that sent *name*'s request reads of it."""
    answer = client.post(
        f'{PAGE}/requests/mine',
        headers={'X-Public-Link': token},
        json={'secrets': [name.ljust(32, '-')]},
    )
    assert answer.status_code == status.HTTP_200_OK, answer.text
    return [(one['asked'], one['quantity']) for one in answer.json()['items']]


def _counting(
    client: TestClient, headers: dict[str, str], widget_id: str
) -> tuple[str, list[str]]:
    answer = client.get(f'{BASE}/{widget_id}/requests', headers=headers)
    assert answer.status_code == status.HTTP_200_OK, answer.text
    return answer.json()['total'], [one['name'] for one in answer.json()['requests']]


@pytest.mark.integration
class TestWidgetPublicRequests:
    def test_a_stranger_asks_reads_it_back_and_withdraws_it(
        self,
        client: TestClient,
        db_session: Session,
        widget_org: Organization,
        widget_auth: dict[str, str],
        widget_id: str,
    ) -> None:
        token = _token(_link(client, widget_auth, widget_id))

        assert _send(client, token, 'Ann', 2).status_code == status.HTTP_200_OK
        _send(client, token, 'Ben', 3)

        assert _mine(client, token, 'Ann') == [('2.000', '2.000')]
        assert _counting(client, widget_auth, widget_id) == ('5.000', ['Ann', 'Ben'])
        withdrawn = client.post(
            f'{PAGE}/requests/withdraw',
            headers={'X-Public-Link': token},
            json={'secret': 'Ann'.ljust(32, '-')},
        )
        assert withdrawn.status_code == status.HTTP_204_NO_CONTENT, withdrawn.text
        assert _counting(client, widget_auth, widget_id) == ('3.000', ['Ben'])
        db_session.expire_all()
        journal = str(
            [
                entry.snapshot
                for entry in db_session.query(AuditLog).filter(
                    AuditLog.organization_id == widget_org.id
                )
            ]
        )
        assert 'Ann' not in journal
        assert 'Ben' not in journal

    def test_the_organization_lowers_removes_and_drops_them(
        self, client: TestClient, widget_auth: dict[str, str], widget_id: str
    ) -> None:
        token = _token(_link(client, widget_auth, widget_id))
        path = f'{BASE}/{widget_id}/requests'
        _send(client, token, 'Ann', 2)
        ben = _send(client, token, 'Ben', 3).json()['id']

        client.post(f'{path}/arrived', headers=widget_auth, json={'quantity': 3})

        assert _mine(client, token, 'Ann') == [('2.000', '0.000')]
        assert _counting(client, widget_auth, widget_id) == ('2.000', ['Ben'])
        assert client.delete(f'{path}/{ben}', headers=widget_auth).status_code == 204
        assert _counting(client, widget_auth, widget_id) == ('0', [])
        kept = client.put(f'{path}/kept', headers=widget_auth, json={'days': 0})
        assert kept.status_code == status.HTTP_204_NO_CONTENT, kept.text
        assert client.delete(path, headers=widget_auth).status_code == 204
        assert _mine(client, token, 'Ann') == []

    def test_no_link_and_no_widget_take_nothing(
        self, client: TestClient, widget_auth: dict[str, str], widget_id: str
    ) -> None:
        token = _token(_link(client, widget_auth, widget_id))
        assert _send(client, 'not-a-token', 'Ann', 1).status_code == 404

        client.delete(f'{BASE}/{widget_id}', headers=widget_auth)

        assert _send(client, token, 'Ann', 1).status_code == 404

    def test_another_organization_reaches_none_of_them(
        self,
        client: TestClient,
        widget_auth: dict[str, str],
        widget_auth_b: dict[str, str],
        widget_id: str,
    ) -> None:
        token = _token(_link(client, widget_auth, widget_id))
        sent = _send(client, token, 'Ann', 2).json()['id']
        path = f'{BASE}/{widget_id}/requests'

        for method, address, body in (
            ('GET', path, None),
            ('DELETE', path, None),
            ('DELETE', f'{path}/{sent}', None),
            ('POST', f'{path}/arrived', {'quantity': 1}),
            ('PUT', f'{path}/kept', {'days': 0}),
        ):
            refused = client.request(method, address, headers=widget_auth_b, json=body)
            assert refused.status_code == status.HTTP_404_NOT_FOUND, method
        assert _counting(client, widget_auth, widget_id) == ('2.000', ['Ann'])
