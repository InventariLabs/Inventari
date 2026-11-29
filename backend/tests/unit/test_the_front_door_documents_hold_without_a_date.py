"""The README and the documents it links to read true after the next release.

GitHub shows these documents from the development line, so a reader meets them
between releases. This keeps them true there:

* no sentence calls the platform or a release an alpha, sends the reader to
  wait for 1.0, or pins today's behaviour to a release ("in 0.11", "new in
  0.12", "currently v0.13"). Maturity is stated as what holds: the version is
  0.x, a minor release goes out every two weeks, a breaking change is marked.
  The date a promise began ("stable from 0.11.0") and a fact of history stay;
* every relative link resolves, and a link's ``#anchor`` is a heading of its
  target, so a renamed heading takes its links with it;
* a run of language codes that lists the maintained languages lists all of
  them;
* the unreleased CHANGELOG section holds one heading per group.

Released CHANGELOG sections are history and are not read here.
"""

from __future__ import annotations

import os
import re
from pathlib import Path

import pytest

from app.i18n._types import MAINTAINED_LANGUAGES

pytestmark = pytest.mark.unit

_REPO_ROOT = Path(
    os.environ.get('INVENTARI_REPO_ROOT') or Path(__file__).resolve().parents[3]
)

_LINK = re.compile(r'\]\(([^)\s]+)\)')

_DATED = (
    # "alpha-2" is the ISO country code, not a maturity label.
    re.compile(r'\balpha\b(?!-\d)', re.IGNORECASE),
    re.compile(r'\b(?:wait for|until|by) v?1\.0\b', re.IGNORECASE),
    re.compile(r'\b(?:new )?in 0\.\d+', re.IGNORECASE),
    re.compile(r'\bcurrently\b[^.\n]{0,30}\bv?\d+\.\d+', re.IGNORECASE),
    re.compile(r'\bgit checkout v\d+\.\d+'),
)

_CODE = r'`?\b(?:en|pl|de|fr|es|pt|EN|PL|DE|FR|ES|PT)\b`?'
#: Codes written as a list: separated by commas, dots, slashes, "or" and "and".
_CODE_RUN = re.compile(rf'{_CODE}(?:(?:\s*[,·/]\s*|\s+(?:or|and)\s+){_CODE}){{2,}}')


def _text(relative: str) -> str:
    path = _REPO_ROOT / relative
    if not path.is_file():
        pytest.skip(f'{relative} is not part of this checkout')
    text = path.read_text(encoding='utf-8')
    if relative == 'CHANGELOG.md':
        text = re.split(r'^## v\d', text, maxsplit=1, flags=re.M)[0]
    return text


def _front_door() -> list[str]:
    """README.md and every document of this repository it links to."""
    readme = _REPO_ROOT / 'README.md'
    if not readme.is_file():
        return ['README.md']
    linked = {
        target.split('#')[0]
        for target in _LINK.findall(readme.read_text(encoding='utf-8'))
        if '://' not in target and target.split('#')[0].endswith('.md')
    }
    return ['README.md', *sorted(linked)]


def _dated_phrases(markdown: str) -> list[str]:
    # A phrase may wrap over a line break; the line reported is where it starts.
    flat = markdown.replace('\n', ' ')
    return [
        f'line {markdown.count(chr(10), 0, match.start()) + 1}: {match.group(0)!r}'
        for pattern in _DATED
        for match in pattern.finditer(flat)
    ]


def _short_language_lists(markdown: str) -> list[str]:
    """Runs naming the maintained languages with some of them left out.

    A run that names ``pl``, ``de``, ``fr`` and ``es`` is a list of what the
    platform maintains; English may be its unwritten default.
    """
    short = []
    for run in _CODE_RUN.findall(markdown):
        named = {code.lower() for code in re.findall(r'[A-Za-z]{2}', run)}
        if {'pl', 'de', 'fr', 'es'} <= named and not set(MAINTAINED_LANGUAGES) - {
            'en'
        } <= named:
            short.append(' '.join(run.split()))
    return short


def _anchors(markdown: str) -> set[str]:
    """GitHub's heading slugs: lower case, punctuation dropped, spaces to dashes."""
    prose = re.sub(r'^```.*?^```', '', markdown, flags=re.M | re.S)
    slugs: set[str] = set()
    for heading in re.findall(r'^#{1,6}\s+(.+?)\s*#*$', prose, flags=re.M):
        plain = re.sub(r'\[([^\]]*)\]\([^)]*\)', r'\1', heading)
        plain = re.sub(r'[`*]', '', plain).strip().lower()
        slug = re.sub(r'\s', '-', re.sub(r'[^\w\s-]', '', plain))
        # A repeated heading takes a numbered slug.
        candidate, number = slug, 0
        while candidate in slugs:
            number += 1
            candidate = f'{slug}-{number}'
        slugs.add(candidate)
    return slugs


def _broken_links(document: Path, markdown: str) -> list[str]:
    prose = re.sub(r'^```.*?^```', '', markdown, flags=re.M | re.S)
    broken = []
    for link in _LINK.findall(prose):
        if '://' in link or link.startswith('mailto:'):
            continue
        path, _, anchor = link.partition('#')
        target = (document.parent / path).resolve() if path else document
        if not target.exists():
            broken.append(link)
        elif anchor and target.suffix == '.md':
            if anchor not in _anchors(target.read_text(encoding='utf-8')):
                broken.append(link)
    return broken


@pytest.mark.parametrize('doc', _front_door())
def test_a_front_door_document_pins_nothing_to_a_release(doc: str) -> None:
    found = _dated_phrases(_text(doc))
    assert not found, (
        f'{doc} says something that stops being true at a release; say what '
        f'holds without the date: {found}'
    )


@pytest.mark.parametrize('doc', _front_door())
def test_a_front_door_document_links_to_what_exists(doc: str) -> None:
    broken = _broken_links(_REPO_ROOT / doc, _text(doc))
    assert not broken, f'{doc} links to a file or a heading that is not there: {broken}'


@pytest.mark.parametrize('doc', _front_door())
def test_a_list_of_languages_lists_every_maintained_one(doc: str) -> None:
    short = _short_language_lists(_text(doc))
    assert not short, f'{doc} lists the maintained languages short: {short}'


def test_the_unreleased_changelog_holds_one_heading_per_group() -> None:
    """A merge that keeps both sides leaves a group twice in the notes."""
    unreleased = _text('CHANGELOG.md')
    headings = re.findall(r'^### (.+)$', unreleased, flags=re.M)
    assert len(headings) == len(set(headings)), headings


@pytest.mark.parametrize(
    'markdown',
    [
        '`pl`, `de`, `fr` or `es`',
        'six maintained languages (EN · PL · DE · FR · ES)',
        '(en, pl,\nde, fr, es)',
    ],
)
def test_a_planted_short_language_list_is_found(markdown: str) -> None:
    assert _short_language_lists(markdown), markdown


@pytest.mark.parametrize(
    'markdown',
    ['`pl`, `de`, `fr`, `es` or `pt`', 'en, pl, de, fr, es, pt', 'DE, FR and ES'],
)
def test_a_whole_or_partial_language_list_passes(markdown: str) -> None:
    assert not _short_language_lists(markdown), markdown


@pytest.mark.parametrize(
    'sentence',
    [
        '**Alpha release:** best for small teams.',
        'For enterprise use, wait for v1.0.',
        'Namespaces graduate to stable by 1.0.',
        'which interfaces are experimental in 0.11.',
        'shelf capacity is new in 0.11',
        'the platform version (currently **v0.13.0**)',
        'experimental\nin\n0.11',
        'git checkout v0.13.0   # the one you install',
    ],
)
def test_a_planted_dated_sentence_is_found(sentence: str) -> None:
    assert _dated_phrases(sentence), sentence


@pytest.mark.parametrize(
    'sentence',
    [
        'The error shape is stable from 0.11.0.',
        'A database created before v0.11.0 is stamped once.',
        'Country must be an ISO 3166-1 alpha-2 code.',
        'A patch release (`0.12.1`) is cut for a security fix.',
        'Version 0.13.0 on a 4-core server.',
    ],
)
def test_a_date_of_a_promise_or_of_history_passes(sentence: str) -> None:
    assert not _dated_phrases(sentence), sentence


def test_a_planted_broken_anchor_is_found(tmp_path: Path) -> None:
    (tmp_path / 'guide.md').write_text('## Releases\n', encoding='utf-8')
    page = tmp_path / 'README.md'
    markdown = '[kept](guide.md#releases) [renamed](guide.md#alpha) [gone](lost.md)'
    page.write_text(markdown, encoding='utf-8')
    assert _broken_links(page, markdown) == ['guide.md#alpha', 'lost.md']
