"""Canonical ASCII folding for ingredient names, in two shapes.

``normalize_name`` is persisted in ``IngredientNutritionDefault.name_normalized`` and
searched with ``LIKE``, so it keeps the token order. ``match_key`` decides whether two
ingredients are the same one when lists are merged, so "mąka pszenna" and "pszenna
mąka" share a key.

Both share one transliteration, with no fallback that keeps diacritics: that would
store ``bakłażan`` next to ``baklazan``.
"""

from __future__ import annotations

import unicodedata

from anyascii import anyascii

__all__ = ['match_key', 'normalize_name', 'shows_a_character']

#: Letters and symbols that print as empty space although Unicode files them
#: with the visible ones: the Braille blank and the Hangul fillers.
_BLANK_GLYPHS = frozenset('\u2800\u115f\u1160\u3164\uffa0')


def normalize_name(name: str) -> str:
    """Return *name* transliterated to ASCII, lowercased and stripped.

    Stripped again after the fold: a zero-width or no-break space around a name
    becomes a plain space only once transliterated.
    """
    return anyascii(name.strip()).strip().lower()


def match_key(name: str) -> str:
    """Return an order-insensitive key: :func:`normalize_name`, tokens sorted."""
    return ' '.join(sorted(normalize_name(name).split()))


def shows_a_character(name: str) -> bool:
    """True when *name* holds a letter, digit, mark, punctuation or symbol.

    A name whose key folds to nothing is either invisible (spaces, zero-width
    characters, a BOM) or written in characters the ASCII fold has no spelling for,
    such as Arabic. The caller refuses the two with different sentences.
    """
    return any(
        unicodedata.category(char)[0] in 'LMNPS' and char not in _BLANK_GLYPHS
        for char in name
    )
