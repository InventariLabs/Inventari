"""The Rentals screens are real files, named by both documents, with words.

The Gallery and the user guide show the module's screens as the demo seed
leaves them. A reference to a picture that is not there, or a picture whose
alt is empty, leaves a reader without the frame and a screen reader without a
description. The five subjects the module's documentation promises have to be
among them, and the two frames that show the new-booking sheet and the
hand-out after their recent fixes have to say what those frames carry.
"""

from __future__ import annotations

import os
import re
from pathlib import Path

import pytest

pytestmark = pytest.mark.unit

_REPO_ROOT = Path(
    os.environ.get('INVENTARI_REPO_ROOT') or Path(__file__).resolve().parents[3]
)
_DOCS = _REPO_ROOT / 'docs'
_IMAGES = _DOCS / 'images'

#: The documents that carry the module's pictures, and the path the reader
#: follows from each of them.
_DOCUMENTS = {
    'Gallery': _DOCS / 'GALLERY.md',
    'user guide': _DOCS / 'USER_GUIDE.md',
}

_IMAGE = re.compile(r'!\[([^\]]*)\]\((images/rentals-[^)\s]+\.webp)\)')

#: What the module's entry has to show, as the file name says it.
_SUBJECTS = (
    'rentals-today.webp',
    'rentals-calendar.webp',
    'rentals-booking.webp',
    'rentals-hand-out.webp',
    'rentals-kits.webp',
)


def _pictures(document: Path) -> dict[str, str]:
    """Every Rentals picture the document shows, by file name, with its alt."""
    return {
        match.group(2).removeprefix('images/'): match.group(1).strip()
        for match in _IMAGE.finditer(document.read_text(encoding='utf-8'))
    }


def _files() -> set[str]:
    return {path.name for path in _IMAGES.glob('rentals-*.webp')}


def test_the_module_has_at_least_five_screens() -> None:
    assert len(_files()) >= 5, (
        'the Rentals entry shows fewer than five screens: '
        + ', '.join(sorted(_files()))
    )


def test_every_screen_is_referenced_from_both_documents_with_an_alt() -> None:
    pictures = {name: _pictures(path) for name, path in _DOCUMENTS.items()}
    files = _files()
    missing = {
        name: sorted(files - set(shown))
        for name, shown in pictures.items()
        if files - set(shown)
    }
    assert not missing, f'Rentals screens no document shows: {missing}'
    broken = {
        document: sorted(set(shown) - files)
        for document, shown in pictures.items()
        if set(shown) - files
    }
    assert not broken, f'Rentals screens that are not in docs/images: {broken}'
    blank = {
        document: sorted(name for name, alt in shown.items() if not alt)
        for document, shown in pictures.items()
    }
    assert not any(blank.values()), f'Rentals screens with an empty alt: {blank}'


def test_the_promised_subjects_are_among_the_screens() -> None:
    gallery = _pictures(_DOCUMENTS['Gallery'])
    missing = [name for name in _SUBJECTS if name not in gallery]
    assert not missing, f'the Gallery does not show: {", ".join(missing)}'


def test_the_new_booking_and_hand_out_frames_say_what_they_carry() -> None:
    gallery = _pictures(_DOCUMENTS['Gallery'])
    guide = _pictures(_DOCUMENTS['user guide'])

    assert 'quantity stepper' in gallery['rentals-new-booking.webp']
    assert 'Create a new partner' in gallery['rentals-new-partner.webp']
    assert 'scanned' in guide['rentals-hand-out.webp']
    assert 'specific unit · ready' in guide['rentals-hand-out.webp']
