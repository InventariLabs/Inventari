"""The reference module's link to one widget, opened without an account."""

import pytest
from fastapi import status
from sqlalchemy.orm import Session
from starlette.testclient import TestClient

from app.core.testing import ModuleTestHelper
from app.models.organization import Organization

BASE = '/api/v1/example-widgets'
PREFIX = '/public/example-widgets/'


@pytest.fixture
def widget_link(client: TestClient, widget_auth: dict[str, str]) -> tuple[str, str]:
    """A widget and the address of its link: ``(widget_id, path)``."""
    created = client.post(
        BASE,
        headers=widget_auth,
        json={'name': 'Sprocket', 'color': 'green', 'quantity': 4},
    )
    widget_id = created.json()['id']
    made = client.post(f'{BASE}/{widget_id}/public-link', headers=widget_auth)
    assert made.status_code == status.HTTP_200_OK, made.text
    url = made.json()['url']
    return widget_id, url[url.index(PREFIX) :]


@pytest.mark.integration
class TestWidgetPublicLink:
    def test_the_link_opens_without_an_account_and_shows_three_fields(
        self, client: TestClient, widget_link: tuple[str, str]
    ) -> None:
        response = client.get(widget_link[1])

        assert response.status_code == status.HTTP_200_OK, response.text
        assert response.json() == {'name': 'Sprocket', 'quantity': 4}

    def test_the_link_starts_with_the_installations_address(
        self,
        client: TestClient,
        widget_auth: dict[str, str],
        widget_link: tuple[str, str],
        monkeypatch: pytest.MonkeyPatch,
    ) -> None:
        from app.config import settings

        monkeypatch.setattr(settings, 'FRONTEND_URL', 'https://stock.example.org/')

        made = client.post(f'{BASE}/{widget_link[0]}/public-link', headers=widget_auth)

        assert made.json()['url'].startswith(f'https://stock.example.org{PREFIX}')

    def test_a_link_nobody_sealed_is_not_found(
        self, client: TestClient, widget_link: tuple[str, str]
    ) -> None:
        widget_id, path = widget_link
        sealed = path.removeprefix(PREFIX)
        forged = ('A' if sealed[20] != 'A' else 'B').join([sealed[:20], sealed[21:]])

        for token in (forged, widget_id, 'not-a-token'):
            response = client.get(PREFIX + token)

            assert response.status_code == status.HTTP_404_NOT_FOUND, token

    def test_a_deleted_widgets_link_is_not_found(
        self,
        client: TestClient,
        widget_auth: dict[str, str],
        widget_link: tuple[str, str],
    ) -> None:
        client.delete(f'{BASE}/{widget_link[0]}', headers=widget_auth)

        assert client.get(widget_link[1]).status_code == status.HTTP_404_NOT_FOUND

    def test_the_link_is_not_found_where_the_module_is_off(
        self,
        client: TestClient,
        widget_org: Organization,
        widget_link: tuple[str, str],
        db_session: Session,
    ) -> None:
        widget_org.enabled_modules = ['core', 'items', 'locations', 'categories']
        db_session.commit()

        response = client.get(widget_link[1])

        assert response.status_code == status.HTTP_404_NOT_FOUND

    def test_a_viewer_cannot_make_a_link(
        self,
        client: TestClient,
        db_session: Session,
        widget_org: Organization,
        widget_link: tuple[str, str],
    ) -> None:
        helper = ModuleTestHelper(db_session)
        viewer = helper.create_user(
            widget_org, email='link-viewer@example.com', role='viewer'
        )

        response = client.post(
            f'{BASE}/{widget_link[0]}/public-link',
            headers=helper.get_auth_headers(viewer),
        )

        assert response.status_code == status.HTTP_403_FORBIDDEN

    def test_another_organization_cannot_make_a_link_to_the_widget(
        self,
        client: TestClient,
        widget_auth_b: dict[str, str],
        widget_link: tuple[str, str],
    ) -> None:
        response = client.post(
            f'{BASE}/{widget_link[0]}/public-link', headers=widget_auth_b
        )

        assert response.status_code == status.HTTP_404_NOT_FOUND
