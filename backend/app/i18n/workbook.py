"""The words of the exported item workbook, per language.

``workbook_words/<lang>.json`` holds what the sheet says: its names, column
headers and notes, and the name the screen gives each seeded category. A
seeded category is stored in English with a ``code``, and every screen shows
``categories:codes.<code>`` instead; the sheet writes that same word and the
import reads it back. The frontend's tests hold the category names to its own
catalogue and check that the import dialog maps every header.
"""

import functools
import json
from pathlib import Path
from typing import TypedDict

from app.i18n._types import MAINTAINED_LANGUAGES

_DIRECTORY = Path(__file__).parent / 'workbook_words'


class WorkbookWords(TypedDict):
    """One language's file, section by section."""

    sheets: dict[str, str]
    columns: dict[str, str]
    readMe: dict[str, str]
    categories: dict[str, str]


@functools.cache
def _catalogues() -> dict[str, WorkbookWords]:
    return {
        lang: json.loads((_DIRECTORY / f'{lang}.json').read_text(encoding='utf-8'))
        for lang in MAINTAINED_LANGUAGES
    }


def workbook_words(lang: str) -> WorkbookWords:
    """The workbook's words in *lang*, or in English where there are none."""
    catalogues = _catalogues()
    return catalogues.get(lang, catalogues['en'])


def category_label(code: str | None, name: str, lang: str) -> str:
    """A category as the screen names it: a seeded one by its code."""
    catalogue = _catalogues().get(lang)
    if not code or catalogue is None:
        return name
    return catalogue['categories'].get(code, name)


def category_labels(code: str | None) -> list[str]:
    """Every name a screen gives the seeded category *code*, in any language."""
    if not code:
        return []
    return [
        catalogue['categories'][code]
        for catalogue in _catalogues().values()
        if code in catalogue['categories']
    ]
