"""The anchors GitHub gives the headings of a Markdown document.

One rule for every document test that checks a ``file.md#anchor`` link, so
the tests cannot disagree about what a heading's anchor is. GitHub renders the
heading's inline markup first and slugs the text a reader sees:

* the text is lower-cased;
* every character that is not a letter, a digit, ``_``, ``-`` or a space is
  dropped — so ``FILE_STORAGE_BACKEND`` keeps its underscores, while the
  underscores of ``_emphasis_`` are markup and go;
* each space becomes ``-``, one for one (``Update & restore`` is
  ``update--restore``);
* a heading whose slug is already taken gets ``-1``, ``-2``… in order.

A ``#`` line inside a fenced block is code, not a heading.
"""

from __future__ import annotations

import re
from collections import Counter

_FENCED = re.compile(r'^ {0,3}(`{3,}|~{3,}).*?^ {0,3}\1', re.M | re.S)
_HEADING = re.compile(r'^ {0,3}#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$', re.M)
_LINK = re.compile(r'!?\[([^\]]*)\]\([^)]*\)')
_CODE_SPAN = re.compile(r'(`+)(.+?)\1')
#: An underscore run that opens or closes emphasis: one with no word character
#: on one side. ``snake_case`` keeps its underscore; ``_word_`` loses both.
_EMPHASIS_UNDERSCORES = re.compile(r'(?<!\w)_+|_+(?!\w)')


def _visible_text(heading: str) -> str:
    """The heading as GitHub shows it: links as their text, markup gone."""
    heading = _LINK.sub(r'\1', heading)
    parts = []
    last = 0
    for span in _CODE_SPAN.finditer(heading):
        parts.append(_EMPHASIS_UNDERSCORES.sub('', heading[last : span.start()]))
        parts.append(span.group(2))
        last = span.end()
    parts.append(_EMPHASIS_UNDERSCORES.sub('', heading[last:]))
    return ''.join(parts)


def slug(heading: str) -> str:
    """The anchor of one heading, before a repeat is numbered."""
    text = _visible_text(heading).strip().lower()
    return re.sub(r'[^\w\- ]', '', text).replace(' ', '-')


def anchors(markdown: str) -> set[str]:
    """Every anchor the headings of *markdown* get, repeats numbered."""
    prose = _FENCED.sub('', markdown)
    seen: Counter[str] = Counter()
    taken: set[str] = set()
    for heading in _HEADING.findall(prose):
        base = slug(heading)
        candidate = base
        while candidate in taken:
            seen[base] += 1
            candidate = f'{base}-{seen[base]}'
        taken.add(candidate)
    return taken
