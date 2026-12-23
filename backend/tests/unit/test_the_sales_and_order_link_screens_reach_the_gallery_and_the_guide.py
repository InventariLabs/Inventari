"""The Sales and Order link screens are real files the documents show, with words.

The Gallery shows every screen of the two modules, the user guide the telling
ones, and the README at least one of them, because a reader decides there
whether to go on. A picture that is not there leaves a reader without the
frame; one with an empty alt leaves a screen reader without a description. An
Order link is a key to a customer's page, so no description may carry one.
"""

from __future__ import annotations

import os
import re
from pathlib import Path

import pytest
from PIL import Image

pytestmark = pytest.mark.unit

_REPO_ROOT = Path(
    os.environ.get('INVENTARI_REPO_ROOT') or Path(__file__).resolve().parents[3]
)
_DOCS = _REPO_ROOT / 'docs'
_IMAGES = _DOCS / 'images'

_DOCUMENTS = {
    'Gallery': _DOCS / 'GALLERY.md',
    'user guide': _DOCS / 'USER_GUIDE.md',
    'README': _REPO_ROOT / 'README.md',
}

_IMAGE = re.compile(
    r'!\[([^\]]*)\]\((?:docs/)?images/((?:sales|order-link)-[^)\s]+\.webp)\)'
)

#: What the modules' entry has to show, as the file name says it: what waits
#: for a person, an order with its lines, prices, the customer's page and the
#: order that came from it.
_SUBJECTS = (
    'sales-start.webp',
    'sales-order.webp',
    'sales-prices.webp',
    'order-link-page.webp',
    'sales-incoming-order.webp',
)


def _shown(markdown: str) -> dict[str, str]:
    """Every picture of the two modules in the text, by file name, with its alt."""
    return {
        match.group(2): match.group(1).strip() for match in _IMAGE.finditer(markdown)
    }


def _pictures(document: str) -> dict[str, str]:
    return _shown(_DOCUMENTS[document].read_text(encoding='utf-8'))


def _files() -> set[str]:
    return {
        path.name
        for pattern in ('sales-*.webp', 'order-link-*.webp')
        for path in _IMAGES.glob(pattern)
    }


def test_the_modules_have_at_least_five_screens() -> None:
    assert len(_files()) >= 5, (
        'Sales and Order link show fewer than five screens: '
        + ', '.join(sorted(_files()))
    )


def test_the_gallery_shows_every_screen() -> None:
    missing = sorted(_files() - set(_pictures('Gallery')))
    assert not missing, f'screens the Gallery does not show: {missing}'


@pytest.mark.parametrize('document', sorted(_DOCUMENTS))
def test_every_picture_shown_is_a_file_with_an_alt(document: str) -> None:
    shown = _pictures(document)
    assert shown, f'the {document} shows no Sales or Order link screen'
    broken = sorted(set(shown) - _files())
    assert not broken, f'the {document} shows files not in docs/images: {broken}'
    blank = sorted(name for name, alt in shown.items() if not alt)
    assert not blank, f'the {document} shows pictures with an empty alt: {blank}'


@pytest.mark.parametrize('document', ['Gallery', 'user guide'])
def test_the_promised_subjects_are_among_the_screens(document: str) -> None:
    missing = [name for name in _SUBJECTS if name not in _pictures(document)]
    assert not missing, f'the {document} does not show: {", ".join(missing)}'


def test_the_readme_shows_one_where_it_shows_the_application() -> None:
    readme = _DOCUMENTS['README'].read_text(encoding='utf-8')
    start = readme.index('## What it looks like')
    section = readme[start : readme.index('\n## ', start + 1)]
    assert _shown(section), '"What it looks like" shows no Sales or Order link screen'


def test_the_customers_page_is_shown_at_a_phones_width() -> None:
    with Image.open(_IMAGES / 'order-link-page.webp') as page:
        width, height = page.size
    assert height > 1.5 * width, f'{width}x{height} is not the shape of a phone'
    assert width >= 2 * 390, f'{width} px is less than a phone at twice the density'


def test_no_description_carries_an_order_link() -> None:
    carried = {
        f'{document}: {name}'
        for document in _DOCUMENTS
        for name, alt in _pictures(document).items()
        if re.search(r'https?://|/o/|localhost', alt)
    }
    assert not carried, f'alt texts that carry an address: {sorted(carried)}'
