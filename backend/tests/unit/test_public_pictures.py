"""Which stored references get an address a stranger can load."""

from __future__ import annotations

from uuid import UUID, uuid4

import pytest

from app.core.public_links import PublicLinkVisit

# Fixed, because they appear in test IDs and every test worker must collect the same ones.
ORGANIZATION = UUID('11111111-1111-4111-8111-111111111111')
ANOTHER_ORGANIZATION = UUID('22222222-2222-4222-8222-222222222222')


def _visit() -> PublicLinkVisit:
    return PublicLinkVisit(
        organization_id=ORGANIZATION, record_id=uuid4(), link_id=uuid4()
    )


@pytest.mark.parametrize(
    'reference',
    [
        f'{ORGANIZATION}/items/1/cover.0123456789ab.jpg',
        f'/uploads/{ORGANIZATION}/items/1/cover.PNG',
        f'{ORGANIZATION}/shelf_cards/front.webp',
    ],
)
def test_the_organizations_own_picture_gets_an_address(reference: str) -> None:
    address = _visit().picture_url(reference)

    assert address is not None
    assert address.startswith('/public/pictures?')


@pytest.mark.parametrize(
    'reference',
    [
        None,
        '',
        f'{ANOTHER_ORGANIZATION}/items/1/cover.jpg',
        f'{ORGANIZATION}/../{ANOTHER_ORGANIZATION}/items/1/cover.jpg',
        f'{ORGANIZATION}/items/1/invoice.pdf',
        f'{ORGANIZATION}/items/1/drawing.svg',
        'https://covers.example.org/1.jpg',
        '/favicon.png',
    ],
)
def test_nothing_else_does(reference: str | None) -> None:
    assert _visit().picture_url(reference) is None


def test_a_visit_that_names_no_link_signs_nothing() -> None:
    visit = PublicLinkVisit(organization_id=ORGANIZATION, record_id=uuid4())

    assert visit.picture_url(f'{ORGANIZATION}/items/1/cover.jpg') is None
